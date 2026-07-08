# RCN Fleet Tracker

Real-time (well, as real-time as naval AIS gets — see [caveats](#ais-coverage-limitations-for-naval-vessels))
map of the Royal Canadian Navy fleet, fed by the free
[AISStream.io](https://aisstream.io) websocket API.

- **Backend** — Node/Express keeps one websocket open to AISStream, filtered to the
  fleet's MMSIs, and caches the latest position per ship (in memory + a small JSON
  file so last-known positions survive restarts).
- **Frontend** — React + Leaflet (OpenStreetMap tiles, no key needed) polls
  `/api/positions` every 12 s. Markers are colored/shaped by ship class, gray out
  when data is stale, and a sidebar list is synced with the map.

## Quick start

Requires Node 18.11+ (Node 20/22 recommended).

```bash
cd rcn-tracker
npm install                 # installs server + client (npm workspaces)
cp .env.example .env        # then paste your AISStream API key into .env
npm run dev                 # backend on :3001, frontend on http://localhost:5173
```

Open <http://localhost:5173>. The Vite dev server proxies `/api` to the backend.

Get a free API key at <https://aisstream.io> (sign in with GitHub → API Keys).

### Other scripts

| Command                 | What it does                                              |
| ----------------------- | --------------------------------------------------------- |
| `npm run dev:server`    | backend only (auto-restarts on change)                    |
| `npm run dev:client`    | frontend only                                             |
| `npm run build`         | production build of the frontend into `client/dist`       |
| `npm start`             | backend only; also serves `client/dist` if you built it, so the whole app runs on <http://localhost:3001> |

## Configuration

All knobs live in `.env` (see `.env.example`) and two small files:

| Setting | Where | Default | Meaning |
| --- | --- | --- | --- |
| `AISSTREAM_API_KEY` | `.env` | — | your AISStream key (required for live data) |
| `PORT` | `.env` | `3001` | backend port |
| `STALE_THRESHOLD_HOURS` | `.env` | `6` | hours without an AIS ping before a ship is drawn gray ("stale") |
| `POLL_INTERVAL_MS` | `client/src/config.js` | `12000` | how often the frontend polls the backend |
| Fleet list | `config/ships.json` | — | name, hull, class, MMSI, and MMSI confidence per vessel |

## The fleet list and MMSI confidence

`config/ships.json` lists 35 vessels: 12 Halifax-class frigates, 4 Victoria-class
submarines, 12 Kingston-class MCDVs, 6 Harry DeWolf-class AOPVs, and MV Asterix.
MMSIs were collected in July 2026 from public AIS aggregators (MarineTraffic,
VesselFinder, VesselTracker, FleetMon and mirrors). Each entry carries an
`mmsiConfidence` field, surfaced in the UI as a ⚠ badge:

- **high** — confirmed on MarineTraffic or VesselFinder directly.
- **medium** — only found on secondary aggregators; almost certainly right (they
  matched the primary sources everywhere cross-checking was possible) but worth
  the flag.
- **unverified** — no credible public MMSI found. `mmsi` is `null`, the ship is
  listed in the sidebar but never subscribed to. This applies to three of the four
  submarines (HMCS Windsor, Corner Brook, Chicoutimi) and HMCS Robert Hampton Gray
  (AOPV 435, delivered 2025 but not yet on public trackers).

Two honesty notes baked into the data:

- **Kingston-class retirements** — the RCN paid off a batch of Kingston-class
  vessels in fall 2025. The ones confirmed decommissioned (Kingston, Glace Bay,
  Shawinigan, Goose Bay, Saskatoon, Summerside) are marked
  `"status": "decommissioned"` and shown with a badge; they'll simply never report.
  More may follow — edit `ships.json` as the fleet changes.
- Warships often broadcast under generic AIS names like `CDN WARSHIP 337`. The
  tracker matches on MMSI only, so the display name always comes from `ships.json`.

## AIS coverage limitations for naval vessels

Don't expect the whole fleet to light up — this is inherent to tracking warships
with AIS, not a bug:

- **Warships turn AIS off at sea.** AIS is mandatory for merchant shipping, but
  military vessels transmit at their discretion. RCN ships typically broadcast in
  harbour, in busy coastal traffic-separation schemes, and during port visits, then
  go dark for operations. Gaps of days or weeks are normal.
- **Submarines are essentially never visible.** A submerged boat cannot transmit
  AIS at all; surfaced boats rarely bother outside harbour approaches.
- **Terrestrial-receiver coverage.** AISStream's free feed is largely based on
  shore-station networks, so even a transmitting ship may drop off beyond ~40–50 nm
  offshore until it nears a coast again.

The app is built around this reality: every position is treated as
**last-known**, each marker shows its last-seen time, ships without a recent ping
turn gray after `STALE_THRESHOLD_HOURS`, and ships that have never reported are
listed in the sidebar as "no data" rather than hidden. Cached positions persist in
`server/data/positions.json` (git-ignored) across restarts.

## API

- `GET /api/positions` — the fleet joined with latest positions:
  `{ meta: { serverTime, staleThresholdHours, classes, ais }, ships: [...] }`
- `GET /api/health` — backend + AIS websocket status.
