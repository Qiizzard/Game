"""Pipeline orchestrator: scrape FB -> eBay comps -> score -> export JSON.

Designed to fail soft: a bad keyword or a failed comp lookup is logged and
skipped; a Facebook block aborts scraping cleanly (exit code 2) but still
scores and exports whatever was collected.
"""

from __future__ import annotations

import json
import logging
import sys
from pathlib import Path

import deal_engine
import fb_scraper
from comp_finder import CompFinder
from export import export_json

HERE = Path(__file__).parent


def setup_logging(log_dir: str) -> None:
    logs = HERE / log_dir
    logs.mkdir(parents=True, exist_ok=True)
    logfile = logs / "pipeline.log"
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(name)s %(levelname)s %(message)s",
        handlers=[logging.FileHandler(logfile), logging.StreamHandler(sys.stdout)],
    )


def load_config() -> dict:
    cfg_path = HERE / "config.json"
    if not cfg_path.exists():
        print("config.json not found — copy config.example.json to config.json and edit it.")
        sys.exit(1)
    return json.loads(cfg_path.read_text())


def recheck_stale(conn, cfg: dict, log: logging.Logger) -> None:
    """Re-visit a capped number of stale active listings to catch price drops."""
    rc = cfg.get("recheck", {})
    if not rc.get("enabled", True):
        return
    stale = deal_engine.stale_active_listings(
        conn, int(rc.get("min_age_hours", 24)), int(rc.get("max_per_run", 10))
    )
    if not stale:
        return
    log.info("Rechecking %d stale listings for price drops", len(stale))
    pw, ctx = fb_scraper.launch_browser(cfg["scrape"])
    try:
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        for row in stale:
            try:
                price, available = fb_scraper.fetch_listing_price(page, cfg["scrape"], row["url"])
            except fb_scraper.FacebookBlockedError:
                raise
            except Exception as e:  # noqa: BLE001 — one bad page shouldn't stop the batch
                log.warning("Recheck failed for %s: %s", row["fb_listing_id"], e)
                continue
            if not available:
                deal_engine.set_status(conn, row["fb_listing_id"], "gone")
                log.info("  %s is gone", row["fb_listing_id"])
            elif price is not None:
                deal_engine.update_price(conn, row["fb_listing_id"], price)
    finally:
        ctx.close()
        pw.stop()


def main() -> int:
    cfg = load_config()
    setup_logging(cfg.get("log_dir", "logs"))
    log = logging.getLogger("pipeline")

    stats = {
        "started_at": deal_engine.utcnow(),
        "listings_scraped": 0, "new_listings": 0,
        "comps_fetched": 0, "deals_flagged": 0, "errors": [],
    }
    exit_code = 0

    conn = deal_engine.connect(str(HERE / cfg.get("db_path", "deals.db")))
    log.info("=== Pipeline run started ===")

    # 1. Scrape Facebook Marketplace
    try:
        listings = fb_scraper.scrape_all(cfg)
        stats["listings_scraped"] = len(listings)
        for listing in listings:
            if deal_engine.upsert_listing(conn, listing):
                stats["new_listings"] += 1
        log.info("Scraped %d listings (%d new)", len(listings), stats["new_listings"])
    except fb_scraper.FacebookBlockedError as e:
        msg = f"FACEBOOK BLOCKED THE SESSION: {e}. Not retrying. Run 'python3 fb_scraper.py --login' to re-authenticate."
        log.error(msg)
        stats["errors"].append(msg)
        exit_code = 2
    except Exception as e:  # noqa: BLE001
        log.exception("Scrape failed")
        stats["errors"].append(f"scrape: {e}")
        exit_code = 1

    # 2. Recheck stale listings for price drops (skip if FB just blocked us)
    if exit_code != 2:
        try:
            recheck_stale(conn, cfg, log)
        except fb_scraper.FacebookBlockedError as e:
            msg = f"FACEBOOK BLOCKED THE SESSION during recheck: {e}. Not retrying."
            log.error(msg)
            stats["errors"].append(msg)
            exit_code = 2
        except Exception as e:  # noqa: BLE001
            log.exception("Recheck failed")
            stats["errors"].append(f"recheck: {e}")

    # 3. eBay comps + scoring for anything new, re-priced, or stale-comped
    finder = CompFinder(conn, cfg.get("ebay", {}))
    todo = deal_engine.listings_needing_comps(conn, int(cfg.get("comp_refresh_days", 7)))
    log.info("%d listings need comp lookups", len(todo))
    for row in todo:
        try:
            comp = finder.get_comps(row["title"])
        except Exception as e:  # noqa: BLE001
            log.warning("Comp lookup crashed for %r: %s", row["title"], e)
            stats["errors"].append(f"comp:{row['fb_listing_id']}")
            continue
        if comp is None:
            log.info("  no comps for %r", row["title"])
            continue
        stats["comps_fetched"] += 1
        if deal_engine.apply_comp(conn, row["fb_listing_id"], comp, cfg.get("deal", {})):
            stats["deals_flagged"] += 1
            log.info(
                "  DEAL: %r $%s (comp $%s, n=%d)",
                row["title"], row["price"], comp["median"], comp["sample_size"],
            )

    # 4. Age out disappeared listings, export, record stats
    gone = deal_engine.mark_gone(conn, int(cfg.get("recheck", {}).get("gone_after_days", 7)))
    if gone:
        log.info("Marked %d listings gone", gone)

    out = export_json(conn, cfg)
    deal_engine.record_run(conn, stats)
    log.info(
        "=== Run finished: %d scraped, %d new, %d comps, %d deals flagged, %d errors -> %s ===",
        stats["listings_scraped"], stats["new_listings"], stats["comps_fetched"],
        stats["deals_flagged"], len(stats["errors"]), out.name,
    )
    conn.close()
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
