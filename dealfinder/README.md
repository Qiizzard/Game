# Marketplace Deal Finder — Victoria, BC

Local pipeline that scrapes Facebook Marketplace listings around Victoria, BC,
looks up eBay sold comps for each item, scores estimated resale profit, and
shows flagged deals in a local dashboard. Personal use only.

```
FB Marketplace ──fb_scraper.py──▶ deals.db ◀──comp_finder.py── eBay sold comps
                                     │  (scored by deal_engine.py)
                       run_pipeline.py orchestrates every step
                                     ▼
                          deals.json / deals.js ──▶ dashboard.html
```

## Setup (macOS)

```bash
cd dealfinder
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
playwright install chromium

cp config.example.json config.json     # config.json is gitignored — edit freely
```

### 1. Log in to Facebook once

```bash
python3 fb_scraper.py --login
```

A browser window opens. Log in, then open Marketplace and **set your location
to Victoria, BC with a 40 km radius** — the saved location on the profile is
what all scraper searches use. Press Enter in the terminal when done. The
session lives in `fb_profile/` (gitignored); no credentials are stored anywhere.

### 2. (Optional) eBay API keys

Without keys, comps come from scraping eBay's sold/completed listings search —
works out of the box. If you have an eBay developer keyset, set `EBAY_APP_ID`
and `EBAY_CERT_ID` env vars (or fill `ebay.app_id`/`ebay.cert_id` in
config.json). If your keyset has Marketplace Insights access (it's
limited-access; most don't), also set `ebay.use_marketplace_insights: true` for
true sold data — otherwise the API path uses Browse API *active* prices, which
are a weaker comp (shown as source `ebay_api_active` in the dashboard tooltip).

### 3. Run it

```bash
python3 run_pipeline.py        # scrape → comps → score → export
open dashboard.html            # or: python3 -m http.server 8000 & open http://localhost:8000/dashboard.html
```

The dashboard works when opened directly as a file (it reads `deals.js`) and
auto-refreshes; served over `http.server` it refreshes without reloading.
Click any row to open the FB listing.

### 4. Schedule with launchd

```bash
sed "s/YOURUSER/$USER/g" com.dealfinder.pipeline.plist > ~/Library/LaunchAgents/com.dealfinder.pipeline.plist
# If you cloned somewhere other than ~/Game, fix the paths in the copied file too.
launchctl load ~/Library/LaunchAgents/com.dealfinder.pipeline.plist
launchctl start com.dealfinder.pipeline   # optional: trigger a run now
```

Default schedule is 9:15, 13:15, 17:15 daily — edit `StartCalendarInterval`
to change. Note: launchd uses system python; either install deps globally
(`pip3 install -r requirements.txt && playwright install chromium`) or point
`ProgramArguments` at `.venv/bin/python3`.

## Configuration (config.json)

| Key | Meaning |
|---|---|
| `keywords` | Search terms scraped each run (order is shuffled per run) |
| `blocklist_keywords` | Listings whose title matches any of these (word-boundary) are skipped |
| `deal.min_profit` / `min_margin_pct` | A listing is flagged only if it clears **both** |
| `deal.ebay_fee_pct` / `shipping_estimate` | Profit = comp × (1 − fee) − shipping − FB price |
| `deal.min_comp_sample` | Minimum sold comps required to flag |
| `recheck.*` | Price-drop tracking: re-visits up to `max_per_run` stale active listings per run; listings unseen for `gone_after_days` are marked gone |
| `comp_refresh_days` | Comps are cached (per normalized title) and refreshed after this many days |
| `scrape.*` / `ebay.*` delays | Randomized pacing between actions/requests |

## How scoring works

- Titles are normalized before eBay matching (condition words like "like new",
  "obo", "must go" are stripped; capped at 8 tokens).
- Comp = **median** of sold prices after IQR outlier trimming, with sample size
  and std-dev kept.
- Confidence: **high** = ≥8 comps and tight spread; **low** = <3 comps or very
  wide spread; everything else **medium**. Low-confidence matches are shown and
  labeled, never hidden.

## Failure behavior

- If Facebook serves a login wall or checkpoint, the run logs
  `FACEBOOK BLOCKED THE SESSION`, **stops scraping without retrying** (exit
  code 2), and still scores/exports whatever it has. Fix by re-running
  `python3 fb_scraper.py --login`.
- A failed comp lookup or one bad listing page never kills the run — it's
  logged and skipped. Run stats land in the `runs` table and `logs/pipeline.log`.

## Caveats

- Automated access to Facebook Marketplace is against Facebook's Terms of
  Service and carries account-restriction risk even at low volume. The scraper
  is deliberately slow (randomized multi-second delays, one session, shuffled
  keyword order, capped listings per keyword) to keep the footprint small, but
  the risk isn't zero. Same applies in lesser degree to scraping eBay.
- eBay comp matching is fuzzy by nature — treat low-confidence rows as leads
  to verify, not answers. Prices are CAD via ebay.ca by default (`ebay.site`).
- FB search cards don't expose posted dates, so `posted_date` stays empty;
  `first_seen` (when *this tool* first saw it) is the practical freshness signal.

## Tests

```bash
python3 -m unittest discover -s tests -v   # pure logic: parsing, scoring, DB lifecycle
```
