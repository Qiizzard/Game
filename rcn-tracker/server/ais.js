import WebSocket from 'ws';
import { updatePosition } from './store.js';

const AISSTREAM_URL = 'wss://stream.aisstream.io/v0/stream';
const MAX_BACKOFF_MS = 60_000;

export const aisStatus = {
  connected: false,
  lastMessageAt: null,
  messagesReceived: 0,
  subscribedMMSIs: 0,
  lastError: null,
};

// AIS "unavailable" sentinels per ITU-R M.1371
const sanitize = {
  sog: (v) => (typeof v === 'number' && v >= 0 && v < 102.3 ? v : null),
  cog: (v) => (typeof v === 'number' && v >= 0 && v < 360 ? v : null),
  heading: (v) => (typeof v === 'number' && v >= 0 && v < 360 ? v : null),
};

export function startAisClient({ apiKey, mmsis }) {
  aisStatus.subscribedMMSIs = mmsis.length;

  if (!apiKey) {
    aisStatus.lastError = 'AISSTREAM_API_KEY is not set — no live data. Copy .env.example to .env and add your key.';
    console.warn(`[ais] ${aisStatus.lastError}`);
    return;
  }
  if (mmsis.length === 0) {
    aisStatus.lastError = 'No vessels with an MMSI in ships.json — nothing to subscribe to.';
    console.warn(`[ais] ${aisStatus.lastError}`);
    return;
  }

  let backoff = 1000;

  const connect = () => {
    console.log('[ais] connecting to AISStream…');
    const ws = new WebSocket(AISSTREAM_URL);

    ws.on('open', () => {
      aisStatus.connected = true;
      aisStatus.lastError = null;
      backoff = 1000;
      // AISStream requires at least one bounding box; we filter by MMSI (max 50),
      // so subscribe to the whole globe.
      ws.send(JSON.stringify({
        APIKey: apiKey,
        BoundingBoxes: [[[-90, -180], [90, 180]]],
        FiltersShipMMSI: mmsis.map(String),
        FilterMessageTypes: ['PositionReport', 'ShipStaticData'],
      }));
      console.log(`[ais] connected — subscribed to ${mmsis.length} MMSI(s)`);
    });

    ws.on('message', (buf) => {
      let msg;
      try {
        msg = JSON.parse(buf.toString());
      } catch {
        return;
      }
      if (msg.error) {
        aisStatus.lastError = String(msg.error);
        console.error('[ais] stream error:', msg.error);
        return;
      }
      aisStatus.lastMessageAt = new Date().toISOString();
      aisStatus.messagesReceived += 1;

      const mmsi = msg?.MetaData?.MMSI;
      if (!mmsi) return;

      if (msg.MessageType === 'PositionReport') {
        const p = msg.Message?.PositionReport ?? {};
        updatePosition(mmsi, {
          lat: p.Latitude ?? msg.MetaData.latitude,
          lon: p.Longitude ?? msg.MetaData.longitude,
          sogKnots: sanitize.sog(p.Sog),
          cogDeg: sanitize.cog(p.Cog),
          headingDeg: sanitize.heading(p.TrueHeading),
          navStatus: p.NavigationalStatus ?? null,
          aisName: (msg.MetaData.ShipName ?? '').trim() || undefined,
          lastSeen: new Date().toISOString(),
        });
      } else if (msg.MessageType === 'ShipStaticData') {
        const s = msg.Message?.ShipStaticData ?? {};
        updatePosition(mmsi, {
          destination: (s.Destination ?? '').trim() || undefined,
          aisName: (msg.MetaData.ShipName ?? '').trim() || undefined,
        });
      }
    });

    let reconnectScheduled = false;
    const scheduleReconnect = () => {
      if (reconnectScheduled) return;
      reconnectScheduled = true;
      aisStatus.connected = false;
      console.warn(`[ais] disconnected — retrying in ${Math.round(backoff / 1000)}s`);
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    };

    ws.on('close', scheduleReconnect);
    ws.on('error', (err) => {
      aisStatus.lastError = err.message;
      console.error('[ais] websocket error:', err.message);
      ws.close();
    });
  };

  connect();
}
