"""Facebook Marketplace scraper (Playwright, persistent profile).

Design constraints:
- Auth lives in a persistent browser profile (fb_profile/); log in manually
  once with `python3 fb_scraper.py --login`. No credentials are stored.
- Human-like pacing: randomized dwell times and incremental mouse-wheel
  scrolling between actions.
- If Facebook shows a login wall / checkpoint, raise FacebookBlockedError
  immediately — the pipeline logs it and stops rather than retrying.

Playwright is imported lazily so other modules can be tested without it.
"""

from __future__ import annotations

import argparse
import json
import logging
import random
import re
import time
from pathlib import Path

log = logging.getLogger("fb_scraper")

BASE = "https://www.facebook.com"
PRICE_RE = re.compile(r"(?:CA\$|C\$|\$)\s?([\d,]+(?:\.\d{1,2})?)")
ITEM_ID_RE = re.compile(r"/marketplace/item/(\d+)")

BLOCK_MARKERS = (
    "/login", "/checkpoint", "login_attempt", "/recover",
)


class FacebookBlockedError(RuntimeError):
    """Raised when FB serves a login wall / checkpoint instead of listings."""


# ---------------------------------------------------------------------------
# Parsing helpers (pure, unit-testable)
# ---------------------------------------------------------------------------

def parse_price_text(text: str) -> float | None:
    m = PRICE_RE.search(text or "")
    if not m:
        return None
    return float(m.group(1).replace(",", ""))


def listing_id_from_href(href: str) -> str | None:
    m = ITEM_ID_RE.search(href or "")
    return m.group(1) if m else None


def parse_card(href: str, spans: list[str], img_src: str | None, keyword: str) -> dict | None:
    """Turn one Marketplace result card into a listing dict.

    Card spans typically look like ["CA$150", "CA$200", "DeWalt drill kit",
    "Victoria, BC"] — current price first (strikethrough original may follow),
    then title, then location.
    """
    listing_id = listing_id_from_href(href)
    if not listing_id:
        return None

    price = None
    title = None
    location = None
    for s in spans:
        s = (s or "").strip()
        if not s:
            continue
        p = parse_price_text(s)
        if p is not None and len(s) <= 24:
            if price is None:
                price = p  # first price span = current price
            continue
        if re.search(r",\s*(BC|B\.C\.)\b", s) or re.fullmatch(r"[A-Za-z .'-]+,\s*[A-Z]{2}", s):
            location = s
            continue
        if title is None or len(s) > len(title):
            title = s

    if not title:
        return None
    return {
        "fb_listing_id": listing_id,
        "title": title,
        "price": price,
        "url": f"{BASE}/marketplace/item/{listing_id}/",
        "image_url": img_src,
        "location": location,
        "posted_date": None,  # not exposed on search cards
        "keyword": keyword,
    }


def is_blocklisted(title: str, blocklist: list[str]) -> bool:
    t = f" {title.lower()} "
    return any(re.search(rf"\b{re.escape(b.lower())}\b", t) for b in blocklist)


# ---------------------------------------------------------------------------
# Browser control
# ---------------------------------------------------------------------------

def _delay(cfg: dict, lo_key="min_action_delay_s", hi_key="max_action_delay_s"):
    time.sleep(random.uniform(float(cfg.get(lo_key, 2.5)), float(cfg.get(hi_key, 7.0))))


def launch_browser(cfg: dict, headless: bool | None = None):
    """Returns (playwright, context). Caller must close both."""
    from playwright.sync_api import sync_playwright

    profile_dir = Path(__file__).parent / cfg.get("profile_dir", "fb_profile")
    profile_dir.mkdir(parents=True, exist_ok=True)
    pw = sync_playwright().start()
    context = pw.chromium.launch_persistent_context(
        user_data_dir=str(profile_dir),
        headless=cfg.get("headless", True) if headless is None else headless,
        viewport={"width": 1366, "height": 900},
        locale="en-CA",
        timezone_id="America/Vancouver",
        args=["--disable-blink-features=AutomationControlled"],
    )
    return pw, context


def check_blocked(page) -> None:
    url = page.url or ""
    if any(marker in url for marker in BLOCK_MARKERS):
        raise FacebookBlockedError(f"Redirected to {url}")
    # A login form on a marketplace page means the session is dead.
    if page.locator('input[name="pass"]').count() > 0:
        raise FacebookBlockedError("Login form shown — session expired or checkpointed")


def _human_scroll(page, cfg: dict, rounds: int):
    for _ in range(rounds):
        page.mouse.wheel(0, random.randint(600, 1400))
        _delay(cfg)


def scrape_keyword(page, cfg: dict, slug: str, keyword: str) -> list[dict]:
    """Scrape one Marketplace search results page for a keyword."""
    url = f"{BASE}/marketplace/{slug}/search?query={keyword.replace(' ', '%20')}&exact=false"
    log.info("Searching marketplace for %r", keyword)
    page.goto(url, wait_until="domcontentloaded", timeout=60_000)
    _delay(cfg)
    check_blocked(page)
    _human_scroll(page, cfg, int(cfg.get("scroll_rounds", 4)))
    check_blocked(page)

    cards = page.eval_on_selector_all(
        'a[href*="/marketplace/item/"]',
        """els => els.map(a => ({
            href: a.getAttribute('href'),
            spans: Array.from(a.querySelectorAll('span'))
                        .map(s => s.textContent.trim())
                        .filter(t => t.length > 0 && t.length < 120),
            img: (a.querySelector('img') || {}).src || null
        }))""",
    )

    listings, seen = [], set()
    max_n = int(cfg.get("max_listings_per_keyword", 40))
    for card in cards:
        parsed = parse_card(card["href"] or "", card["spans"], card["img"], keyword)
        if parsed and parsed["fb_listing_id"] not in seen:
            seen.add(parsed["fb_listing_id"])
            listings.append(parsed)
        if len(listings) >= max_n:
            break
    log.info("  -> %d listings parsed for %r", len(listings), keyword)
    return listings


def fetch_listing_price(page, cfg: dict, url: str) -> tuple[float | None, bool]:
    """Best-effort recheck of a single listing page.

    Returns (price, still_available). Price is None if not parseable.
    """
    page.goto(url, wait_until="domcontentloaded", timeout=60_000)
    _delay(cfg)
    check_blocked(page)
    body = page.inner_text("body", timeout=15_000)
    if re.search(r"listing (isn.t|is no longer) available|This content isn't available", body, re.I):
        return None, False
    m = PRICE_RE.search(body)
    return (float(m.group(1).replace(",", "")) if m else None), True


def scrape_all(cfg_all: dict) -> list[dict]:
    """Scrape every configured keyword. Raises FacebookBlockedError on a wall."""
    scrape_cfg = cfg_all["scrape"]
    slug = cfg_all["location"]["marketplace_slug"]
    blocklist = cfg_all.get("blocklist_keywords", [])
    results: list[dict] = []

    pw, context = launch_browser(scrape_cfg)
    try:
        page = context.pages[0] if context.pages else context.new_page()
        keywords = list(cfg_all["keywords"])
        random.shuffle(keywords)  # vary access pattern between runs
        for i, kw in enumerate(keywords):
            listings = scrape_keyword(page, scrape_cfg, slug, kw)
            kept = [l for l in listings if not is_blocklisted(l["title"], blocklist)]
            skipped = len(listings) - len(kept)
            if skipped:
                log.info("  -> skipped %d blocklisted listings", skipped)
            results.extend(kept)
            if i < len(keywords) - 1:
                _delay(scrape_cfg, "min_keyword_delay_s", "max_keyword_delay_s")
    finally:
        context.close()
        pw.stop()
    return results


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _load_config() -> dict:
    cfg_path = Path(__file__).parent / "config.json"
    if not cfg_path.exists():
        raise SystemExit("config.json not found — copy config.example.json to config.json first.")
    return json.loads(cfg_path.read_text())


def login_flow(cfg_all: dict) -> None:
    """Open a headed browser so the user can log in once; profile persists."""
    pw, context = launch_browser(cfg_all["scrape"], headless=False)
    try:
        page = context.pages[0] if context.pages else context.new_page()
        page.goto(f"{BASE}/marketplace", wait_until="domcontentloaded")
        print(
            "\nA browser window is open. Log in to Facebook, then open Marketplace\n"
            "and set your location to Victoria, BC with your configured radius\n"
            f"({cfg_all['location'].get('radius_km', 40)} km). The saved location is what\n"
            "the scraper's searches will use.\n"
        )
        input("Press Enter here when you're done... ")
    finally:
        context.close()
        pw.stop()
    print("Profile saved. The pipeline can now run headless.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Facebook Marketplace scraper")
    parser.add_argument("--login", action="store_true", help="open a headed browser to log in once")
    parser.add_argument("--test-keyword", help="scrape a single keyword and print results")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cfg = _load_config()

    if args.login:
        login_flow(cfg)
    elif args.test_keyword:
        pw, ctx = launch_browser(cfg["scrape"], headless=False)
        try:
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            for listing in scrape_keyword(page, cfg["scrape"], cfg["location"]["marketplace_slug"], args.test_keyword):
                print(json.dumps(listing, indent=2))
        finally:
            ctx.close()
            pw.stop()
    else:
        parser.print_help()
