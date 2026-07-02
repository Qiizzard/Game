"""Deal scoring and SQLite persistence for the Marketplace deal finder.

Pure logic + stdlib only, so it stays unit-testable without Playwright/requests.
"""

from __future__ import annotations

import sqlite3
import statistics
from datetime import datetime, timedelta, timezone

SCHEMA = """
CREATE TABLE IF NOT EXISTS listings (
    fb_listing_id     TEXT PRIMARY KEY,
    title             TEXT NOT NULL,
    price             REAL,
    url               TEXT,
    image_url         TEXT,
    location          TEXT,
    posted_date       TEXT,
    keyword           TEXT,
    comp_price        REAL,
    comp_sample_size  INTEGER,
    comp_stddev       REAL,
    comp_source       TEXT,
    comp_fetched_at   TEXT,
    profit_estimate   REAL,
    profit_margin_pct REAL,
    confidence        TEXT,
    first_seen        TEXT,
    last_seen         TEXT,
    last_checked      TEXT,
    status            TEXT DEFAULT 'new'
);

CREATE TABLE IF NOT EXISTS comp_cache (
    query        TEXT PRIMARY KEY,
    median       REAL,
    sample_size  INTEGER,
    stddev       REAL,
    source       TEXT,
    fetched_at   TEXT
);

CREATE TABLE IF NOT EXISTS runs (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at        TEXT,
    finished_at       TEXT,
    listings_scraped  INTEGER DEFAULT 0,
    new_listings      INTEGER DEFAULT 0,
    comps_fetched     INTEGER DEFAULT 0,
    deals_flagged     INTEGER DEFAULT 0,
    errors            TEXT
);
"""


def utcnow() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def connect(db_path: str) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    return conn


# ---------------------------------------------------------------------------
# Scoring
# ---------------------------------------------------------------------------

def compute_profit(fb_price: float, comp_median: float, deal_cfg: dict) -> tuple[float, float]:
    """Return (profit_estimate, profit_margin_pct).

    profit = comp_median * (1 - ebay fees) - shipping estimate - FB price.
    Margin is relative to the cash outlay (FB price); a free item gets a
    margin of 999 so it sorts to the top rather than dividing by zero.
    """
    fee_pct = float(deal_cfg.get("ebay_fee_pct", 0.13))
    shipping = float(deal_cfg.get("shipping_estimate", 20))
    profit = comp_median * (1.0 - fee_pct) - shipping - fb_price
    if fb_price > 0:
        margin = (profit / fb_price) * 100.0
    else:
        margin = 999.0 if profit > 0 else 0.0
    return round(profit, 2), round(margin, 1)


def confidence_label(sample_size: int, median: float, stddev: float) -> str:
    """high / medium / low based on comp count and price spread."""
    if sample_size < 3:
        return "low"
    cv = (stddev / median) if median else 1.0
    if sample_size >= 8 and cv <= 0.35:
        return "high"
    if cv > 0.60:
        return "low"
    return "medium"


def is_deal(profit: float, margin_pct: float, sample_size: int, deal_cfg: dict) -> bool:
    return (
        profit >= float(deal_cfg.get("min_profit", 100))
        and margin_pct >= float(deal_cfg.get("min_margin_pct", 40))
        and sample_size >= int(deal_cfg.get("min_comp_sample", 3))
    )


def summarize_prices(prices: list[float]) -> tuple[float, int, float]:
    """(median, sample_size, stddev) after IQR outlier trimming."""
    prices = sorted(p for p in prices if p > 0)
    if len(prices) >= 8:
        q1 = prices[len(prices) // 4]
        q3 = prices[(3 * len(prices)) // 4]
        iqr = q3 - q1
        lo, hi = q1 - 1.5 * iqr, q3 + 1.5 * iqr
        trimmed = [p for p in prices if lo <= p <= hi]
        if len(trimmed) >= 3:
            prices = trimmed
    if not prices:
        return 0.0, 0, 0.0
    median = statistics.median(prices)
    stddev = statistics.pstdev(prices) if len(prices) > 1 else 0.0
    return round(median, 2), len(prices), round(stddev, 2)


# ---------------------------------------------------------------------------
# Persistence
# ---------------------------------------------------------------------------

def upsert_listing(conn: sqlite3.Connection, listing: dict) -> bool:
    """Insert or refresh a scraped listing. Returns True if it was new.

    On re-sighting, price/last_seen/last_checked update; a price change
    clears comp-derived scores so the pipeline re-scores it.
    """
    now = utcnow()
    row = conn.execute(
        "SELECT price FROM listings WHERE fb_listing_id = ?",
        (listing["fb_listing_id"],),
    ).fetchone()

    if row is None:
        conn.execute(
            """INSERT INTO listings
               (fb_listing_id, title, price, url, image_url, location,
                posted_date, keyword, first_seen, last_seen, last_checked, status)
               VALUES (?,?,?,?,?,?,?,?,?,?,?, 'new')""",
            (
                listing["fb_listing_id"], listing["title"], listing.get("price"),
                listing.get("url"), listing.get("image_url"), listing.get("location"),
                listing.get("posted_date"), listing.get("keyword"), now, now, now,
            ),
        )
        conn.commit()
        return True

    price_changed = (
        listing.get("price") is not None
        and row["price"] is not None
        and abs(listing["price"] - row["price"]) > 0.005
    )
    conn.execute(
        """UPDATE listings SET price = COALESCE(?, price),
               title = ?, last_seen = ?, last_checked = ?,
               status = CASE WHEN status = 'gone' THEN 'active' ELSE status END
           WHERE fb_listing_id = ?""",
        (listing.get("price"), listing["title"], now, now, listing["fb_listing_id"]),
    )
    if price_changed:
        conn.execute(
            """UPDATE listings SET profit_estimate = NULL, profit_margin_pct = NULL,
                   status = CASE WHEN status = 'flagged' THEN 'active' ELSE status END
               WHERE fb_listing_id = ?""",
            (listing["fb_listing_id"],),
        )
    conn.commit()
    return False


def apply_comp(conn: sqlite3.Connection, fb_listing_id: str, comp: dict, deal_cfg: dict) -> bool:
    """Attach comp data, score the listing, set status. Returns True if flagged."""
    row = conn.execute(
        "SELECT price FROM listings WHERE fb_listing_id = ?", (fb_listing_id,)
    ).fetchone()
    if row is None or row["price"] is None:
        return False

    profit, margin = compute_profit(row["price"], comp["median"], deal_cfg)
    conf = confidence_label(comp["sample_size"], comp["median"], comp["stddev"])
    flagged = is_deal(profit, margin, comp["sample_size"], deal_cfg)
    conn.execute(
        """UPDATE listings SET comp_price = ?, comp_sample_size = ?, comp_stddev = ?,
               comp_source = ?, comp_fetched_at = ?, profit_estimate = ?,
               profit_margin_pct = ?, confidence = ?, status = ?, last_checked = ?
           WHERE fb_listing_id = ?""",
        (
            comp["median"], comp["sample_size"], comp["stddev"],
            comp.get("source", "unknown"), utcnow(), profit, margin, conf,
            "flagged" if flagged else "active", utcnow(), fb_listing_id,
        ),
    )
    conn.commit()
    return flagged


def listings_needing_comps(conn: sqlite3.Connection, refresh_days: int) -> list[sqlite3.Row]:
    """New listings, re-priced listings, and listings whose comp is stale."""
    cutoff = (datetime.now(timezone.utc) - timedelta(days=refresh_days)).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )
    return conn.execute(
        """SELECT * FROM listings
           WHERE status != 'gone' AND price IS NOT NULL
             AND (profit_estimate IS NULL OR comp_fetched_at IS NULL OR comp_fetched_at < ?)
           ORDER BY first_seen DESC""",
        (cutoff,),
    ).fetchall()


def stale_active_listings(conn: sqlite3.Connection, min_age_hours: int, limit: int) -> list[sqlite3.Row]:
    """Active/flagged listings not seen in a search recently — recheck candidates."""
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=min_age_hours)).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )
    return conn.execute(
        """SELECT * FROM listings
           WHERE status IN ('active', 'flagged') AND last_seen < ?
           ORDER BY profit_estimate DESC NULLS LAST LIMIT ?""",
        (cutoff, limit),
    ).fetchall()


def mark_gone(conn: sqlite3.Connection, gone_after_days: int) -> int:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=gone_after_days)).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )
    cur = conn.execute(
        "UPDATE listings SET status = 'gone' WHERE status != 'gone' AND last_seen < ?",
        (cutoff,),
    )
    conn.commit()
    return cur.rowcount


def set_status(conn: sqlite3.Connection, fb_listing_id: str, status: str) -> None:
    conn.execute(
        "UPDATE listings SET status = ?, last_checked = ? WHERE fb_listing_id = ?",
        (status, utcnow(), fb_listing_id),
    )
    conn.commit()


def update_price(conn: sqlite3.Connection, fb_listing_id: str, price: float) -> None:
    """Direct price recheck result: store price, clear score if it changed."""
    row = conn.execute(
        "SELECT price FROM listings WHERE fb_listing_id = ?", (fb_listing_id,)
    ).fetchone()
    if row is None:
        return
    now = utcnow()
    if row["price"] is None or abs(price - row["price"]) > 0.005:
        conn.execute(
            """UPDATE listings SET price = ?, profit_estimate = NULL,
                   profit_margin_pct = NULL, last_checked = ?, last_seen = ?,
                   status = CASE WHEN status = 'flagged' THEN 'active' ELSE status END
               WHERE fb_listing_id = ?""",
            (price, now, now, fb_listing_id),
        )
    else:
        conn.execute(
            "UPDATE listings SET last_checked = ?, last_seen = ? WHERE fb_listing_id = ?",
            (now, now, fb_listing_id),
        )
    conn.commit()


# ---------------------------------------------------------------------------
# Comp cache
# ---------------------------------------------------------------------------

def cached_comp(conn: sqlite3.Connection, query: str, max_age_days: int) -> dict | None:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=max_age_days)).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )
    row = conn.execute(
        "SELECT * FROM comp_cache WHERE query = ? AND fetched_at >= ?", (query, cutoff)
    ).fetchone()
    if row is None:
        return None
    return {
        "median": row["median"], "sample_size": row["sample_size"],
        "stddev": row["stddev"], "source": row["source"],
    }


def store_comp(conn: sqlite3.Connection, query: str, comp: dict) -> None:
    conn.execute(
        """INSERT INTO comp_cache (query, median, sample_size, stddev, source, fetched_at)
           VALUES (?,?,?,?,?,?)
           ON CONFLICT(query) DO UPDATE SET median = excluded.median,
               sample_size = excluded.sample_size, stddev = excluded.stddev,
               source = excluded.source, fetched_at = excluded.fetched_at""",
        (
            query, comp["median"], comp["sample_size"], comp["stddev"],
            comp.get("source", "unknown"), utcnow(),
        ),
    )
    conn.commit()


def record_run(conn: sqlite3.Connection, stats: dict) -> None:
    conn.execute(
        """INSERT INTO runs (started_at, finished_at, listings_scraped, new_listings,
                             comps_fetched, deals_flagged, errors)
           VALUES (?,?,?,?,?,?,?)""",
        (
            stats.get("started_at"), utcnow(), stats.get("listings_scraped", 0),
            stats.get("new_listings", 0), stats.get("comps_fetched", 0),
            stats.get("deals_flagged", 0), "; ".join(stats.get("errors", [])) or None,
        ),
    )
    conn.commit()
