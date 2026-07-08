import L from 'leaflet';

const STALE_COLOR = '#9aa0a6';

// One SVG path per class shape, drawn in a 24x24 viewBox.
const SHAPES = {
  triangle: 'M12 3 L21 21 L3 21 Z',
  ellipse: 'M12 6 C18 6 21 9 21 12 C21 15 18 18 12 18 C6 18 3 15 3 12 C3 9 6 6 12 6 Z',
  diamond: 'M12 2 L22 12 L12 22 L2 12 Z',
  square: 'M4 4 H20 V20 H4 Z',
  circle: 'M12 2 A10 10 0 1 1 11.99 2 Z',
};

const cache = new Map();

export function shipIcon(classInfo, { stale = false, selected = false } = {}) {
  const key = `${classInfo.shape}|${classInfo.color}|${stale}|${selected}`;
  if (cache.has(key)) return cache.get(key);

  const fill = stale ? STALE_COLOR : classInfo.color;
  const size = selected ? 30 : 22;
  const html = `
    <svg viewBox="0 0 24 24" width="${size}" height="${size}"
         class="ship-icon ${stale ? 'ship-icon--stale' : 'ship-icon--live'} ${selected ? 'ship-icon--selected' : ''}">
      <path d="${SHAPES[classInfo.shape] ?? SHAPES.circle}" fill="${fill}"
            stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>
    </svg>`;

  const icon = L.divIcon({
    html,
    className: 'ship-divicon',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
  cache.set(key, icon);
  return icon;
}

export function legendSwatch(classInfo) {
  return `<svg viewBox="0 0 24 24" width="14" height="14">
    <path d="${SHAPES[classInfo.shape] ?? SHAPES.circle}" fill="${classInfo.color}"
          stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>`;
}
