"""eBay sold-comp lookup.

Primary path: official eBay APIs when credentials are configured
(Marketplace Insights for true sold data if your keyset has access,
otherwise the Browse API's active listings as a weaker proxy).
Fallback path: scraping eBay's sold/completed listings search with
randomized delays.

Network imports (requests, bs4) are lazy so the pure helpers stay
testable without dependencies installed.
"""

from __future__ import annotations

import base64
import logging
import os
import random
import re
import time

import deal_engine

log = logging.getLogger("comp_finder")

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
)

# Words that describe condition/urgency, not the item — stripped before matching.
STOPWORDS = {
    "new", "brand", "used", "like", "mint", "excellent", "good", "great",
    "fair", "condition", "works", "working", "perfect", "barely",
    "obo", "ono", "firm", "negotiable", "offer", "offers", "best",
    "must", "go", "sell", "sale", "selling", "quick", "asap", "today",
    "moving", "pickup", "pick", "up", "only", "delivery", "cash",
    "reduced", "price", "cheap", "deal", "rare", "vintage-style",
    "euc", "bnib", "nib", "nwt", "read", "description", "see", "photos",
    "and", "or", "with", "for", "the", "a", "an", "in", "of", "no",
}

PRICE_RE = re.compile(r"(?:C\s?\$|CA\$|\$|US\s?\$)\s?([\d,]+(?:\.\d{1,2})?)")


def normalize_title(title: str, max_tokens: int = 8) -> str:
    """Reduce an FB listing title to a search query for eBay comps."""
    t = title.lower()
    t = re.sub(r"[\(\)\[\]{}!*~™®©]", " ", t)
    t = re.sub(r"[^\w\s\.\-\"/]", " ", t)
    tokens = [w for w in t.split() if w not in STOPWORDS and len(w) > 1]
    return " ".join(tokens[:max_tokens])


def parse_price(text: str) -> float | None:
    """Parse an eBay price string. Ranges ('C $20.00 to C $35.00') -> midpoint."""
    matches = PRICE_RE.findall(text or "")
    if not matches:
        return None
    values = [float(m.replace(",", "")) for m in matches[:2]]
    return sum(values) / len(values)


class CompFinder:
    def __init__(self, conn, ebay_cfg: dict):
        self.conn = conn
        self.cfg = ebay_cfg
        self.app_id = os.environ.get("EBAY_APP_ID") or ebay_cfg.get("app_id") or ""
        self.cert_id = os.environ.get("EBAY_CERT_ID") or ebay_cfg.get("cert_id") or ""
        self._token: str | None = None
        self._session = None

    # -- public ------------------------------------------------------------

    def get_comps(self, title: str) -> dict | None:
        """Return {median, sample_size, stddev, source, query} or None."""
        query = normalize_title(title)
        if not query:
            return None

        cached = deal_engine.cached_comp(
            self.conn, query, int(self.cfg.get("comp_cache_days", 7))
        )
        if cached:
            cached["query"] = query
            return cached

        comp = None
        if self.app_id and self.cert_id:
            try:
                comp = self._fetch_via_api(query)
            except Exception as e:  # noqa: BLE001 — comp lookup must never kill the run
                log.warning("eBay API lookup failed for %r (%s); trying scraper", query, e)
        if comp is None:
            try:
                comp = self._fetch_via_scrape(query)
            except Exception as e:  # noqa: BLE001
                log.warning("eBay scrape failed for %r: %s", query, e)
                return None

        if comp and comp["sample_size"] > 0:
            deal_engine.store_comp(self.conn, query, comp)
            comp["query"] = query
            return comp
        return None

    # -- shared ------------------------------------------------------------

    def _sleep(self):
        time.sleep(random.uniform(
            float(self.cfg.get("min_delay_s", 4)), float(self.cfg.get("max_delay_s", 9))
        ))

    def _requests(self):
        if self._session is None:
            import requests
            self._session = requests.Session()
            self._session.headers.update({
                "User-Agent": USER_AGENT,
                "Accept-Language": "en-CA,en;q=0.9",
            })
        return self._session

    # -- official API path ---------------------------------------------------

    def _oauth_token(self) -> str:
        if self._token:
            return self._token
        s = self._requests()
        creds = base64.b64encode(f"{self.app_id}:{self.cert_id}".encode()).decode()
        scope = "https://api.ebay.com/oauth/api_scope"
        if self.cfg.get("use_marketplace_insights"):
            scope += " https://api.ebay.com/oauth/api_scope/buy.marketplace.insights"
        resp = s.post(
            "https://api.ebay.com/identity/v1/oauth2/token",
            headers={"Authorization": f"Basic {creds}",
                     "Content-Type": "application/x-www-form-urlencoded"},
            data={"grant_type": "client_credentials", "scope": scope},
            timeout=30,
        )
        resp.raise_for_status()
        self._token = resp.json()["access_token"]
        return self._token

    def _fetch_via_api(self, query: str) -> dict | None:
        self._sleep()
        s = self._requests()
        headers = {
            "Authorization": f"Bearer {self._oauth_token()}",
            "X-EBAY-C-MARKETPLACE-ID": self.cfg.get("marketplace_id", "EBAY_CA"),
        }
        limit = int(self.cfg.get("max_comps", 30))

        if self.cfg.get("use_marketplace_insights"):
            resp = s.get(
                "https://api.ebay.com/buy/marketplace_insights/v1_beta/item_sales/search",
                headers=headers, params={"q": query, "limit": limit}, timeout=30,
            )
            if resp.status_code == 200:
                items = resp.json().get("itemSales", []) or []
                prices = [
                    float(i["lastSoldPrice"]["value"])
                    for i in items if i.get("lastSoldPrice", {}).get("value")
                ]
                if prices:
                    median, n, stddev = deal_engine.summarize_prices(prices)
                    return {"median": median, "sample_size": n, "stddev": stddev,
                            "source": "ebay_api_sold"}
            else:
                log.warning("Marketplace Insights returned %s for %r", resp.status_code, query)

        # Browse API — ACTIVE listing prices, a weaker comp than sold data.
        resp = s.get(
            "https://api.ebay.com/buy/browse/v1/item_summary/search",
            headers=headers, params={"q": query, "limit": limit}, timeout=30,
        )
        resp.raise_for_status()
        items = resp.json().get("itemSummaries", []) or []
        prices = [float(i["price"]["value"]) for i in items if i.get("price", {}).get("value")]
        if not prices:
            return None
        median, n, stddev = deal_engine.summarize_prices(prices)
        return {"median": median, "sample_size": n, "stddev": stddev,
                "source": "ebay_api_active"}

    # -- scraping fallback ---------------------------------------------------

    def _fetch_via_scrape(self, query: str) -> dict | None:
        from bs4 import BeautifulSoup

        self._sleep()
        s = self._requests()
        url = f"https://{self.cfg.get('site', 'www.ebay.ca')}/sch/i.html"
        resp = s.get(
            url,
            params={"_nkw": query, "LH_Sold": "1", "LH_Complete": "1", "_ipg": "60"},
            timeout=30,
        )
        resp.raise_for_status()
        soup = BeautifulSoup(resp.text, "html.parser")

        prices: list[float] = []
        max_comps = int(self.cfg.get("max_comps", 30))
        for item in soup.select("li.s-item, div.s-item"):
            title_el = item.select_one(".s-item__title")
            if title_el and "shop on ebay" in title_el.get_text(strip=True).lower():
                continue  # eBay's placeholder first card
            price_el = item.select_one(".s-item__price")
            if not price_el:
                continue
            price = parse_price(price_el.get_text(" ", strip=True))
            if price:
                prices.append(price)
            if len(prices) >= max_comps:
                break

        if not prices:
            return None
        median, n, stddev = deal_engine.summarize_prices(prices)
        return {"median": median, "sample_size": n, "stddev": stddev,
                "source": "ebay_scrape_sold"}
