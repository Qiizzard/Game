import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import { startAisClient, aisStatus } from './ais.js';
import { loadFromDisk, startFlushing, getPosition } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// .env lives at the rcn-tracker root; also allow one next to the server for convenience.
dotenv.config({ path: path.join(__dirname, '..', '.env') });
dotenv.config();

const PORT = Number(process.env.PORT) || 3001;
const STALE_THRESHOLD_HOURS = Number(process.env.STALE_THRESHOLD_HOURS) || 6;

const fleet = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'config', 'ships.json'), 'utf8')
);

loadFromDisk();
startFlushing();
startAisClient({
  apiKey: process.env.AISSTREAM_API_KEY,
  mmsis: fleet.vessels.filter((v) => v.mmsi).map((v) => v.mmsi),
});

const app = express();
app.use(cors());

app.get('/api/positions', (_req, res) => {
  const now = Date.now();
  const staleMs = STALE_THRESHOLD_HOURS * 3600 * 1000;

  const ships = fleet.vessels.map((v) => {
    const pos = v.mmsi ? getPosition(v.mmsi) : null;
    const hasFix = pos && pos.lat != null && pos.lon != null;
    return {
      ...v,
      position: hasFix ? pos : null,
      isStale: hasFix ? now - Date.parse(pos.lastSeen) > staleMs : null,
    };
  });

  res.json({
    meta: {
      serverTime: new Date().toISOString(),
      staleThresholdHours: STALE_THRESHOLD_HOURS,
      classes: fleet.classes,
      ais: aisStatus,
    },
    ships,
  });
});

app.get('/api/health', (_req, res) => res.json({ ok: true, ais: aisStatus }));

// In production, serve the built frontend if it exists (npm run build).
const clientDist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

app.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`);
  console.log(`[server] stale threshold: ${STALE_THRESHOLD_HOURS}h`);
});
