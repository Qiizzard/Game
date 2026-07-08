import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'positions.json');
const FLUSH_INTERVAL_MS = 30_000;

// Latest known position per MMSI. Persisted to disk so "last known position"
// survives server restarts — important because warships may not ping for days.
const positions = new Map();
let dirty = false;

export function loadFromDisk() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    for (const [mmsi, pos] of Object.entries(raw)) {
      positions.set(Number(mmsi), pos);
    }
    console.log(`[store] restored ${positions.size} cached position(s) from disk`);
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('[store] could not read cache:', err.message);
  }
}

export function startFlushing() {
  setInterval(() => {
    if (!dirty) return;
    dirty = false;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(DATA_FILE, JSON.stringify(Object.fromEntries(positions), null, 2));
    } catch (err) {
      console.warn('[store] could not persist cache:', err.message);
    }
  }, FLUSH_INTERVAL_MS).unref();
}

export function updatePosition(mmsi, update) {
  const prev = positions.get(mmsi) ?? {};
  positions.set(mmsi, { ...prev, ...update });
  dirty = true;
}

export function getPosition(mmsi) {
  return positions.get(mmsi) ?? null;
}
