"""Export the SQLite deals DB to deals.json for the dashboard."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import deal_engine


def export_json(conn: sqlite3.Connection, cfg: dict, out_path: str | None = None) -> Path:
    rows = conn.execute(
        """SELECT fb_listing_id, title, price, url, image_url, location, posted_date,
                  keyword, comp_price, comp_sample_size, comp_stddev, comp_source,
                  profit_estimate, profit_margin_pct, confidence,
                  first_seen, last_seen, last_checked, status
           FROM listings
           ORDER BY (profit_estimate IS NULL), profit_estimate DESC"""
    ).fetchall()

    last_run = conn.execute("SELECT * FROM runs ORDER BY id DESC LIMIT 1").fetchone()

    payload = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "refresh_seconds": cfg.get("dashboard", {}).get("refresh_seconds", 60),
        "thresholds": cfg.get("deal", {}),
        "last_run": dict(last_run) if last_run else None,
        "listings": [dict(r) for r in rows],
    }

    path = Path(__file__).parent / (out_path or cfg.get("export", {}).get("json_path", "deals.json"))
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, indent=1))
    tmp.replace(path)  # atomic swap so the dashboard never reads a half-written file

    # Sibling deals.js lets dashboard.html work when opened via file://,
    # where fetch() of a local JSON file is blocked by the browser.
    js_path = path.with_suffix(".js")
    js_tmp = js_path.with_suffix(".js.tmp")
    js_tmp.write_text("window.DEALS_DATA = " + json.dumps(payload) + ";")
    js_tmp.replace(js_path)
    return path


if __name__ == "__main__":
    cfg_path = Path(__file__).parent / "config.json"
    cfg = json.loads(cfg_path.read_text()) if cfg_path.exists() else {}
    db = deal_engine.connect(str(Path(__file__).parent / cfg.get("db_path", "deals.db")))
    out = export_json(db, cfg)
    print(f"Exported {out}")
