// How often the frontend polls /api/positions (ms). 10–15s is plenty:
// AISStream pushes in real time, but ship positions barely move in that window.
export const POLL_INTERVAL_MS = 12_000;

// Default map view: mid-Atlantic-ish so both coasts of Canada are visible.
export const DEFAULT_CENTER = [50, -75];
export const DEFAULT_ZOOM = 4;
