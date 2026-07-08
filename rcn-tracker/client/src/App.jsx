import { useEffect, useMemo, useState } from 'react';
import MapView from './MapView.jsx';
import Sidebar from './Sidebar.jsx';
import { POLL_INTERVAL_MS } from './config.js';

export default function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [selectedHull, setSelectedHull] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const fetchPositions = async () => {
      try {
        const res = await fetch('/api/positions');
        if (!res.ok) throw new Error(`API responded ${res.status}`);
        const json = await res.json();
        if (!cancelled) {
          setData(json);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    };
    fetchPositions();
    const timer = setInterval(fetchPositions, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const ships = data?.ships ?? [];
  const classes = data?.meta?.classes ?? {};
  const selectedShip = useMemo(
    () => ships.find((s) => s.hull === selectedHull) ?? null,
    [ships, selectedHull]
  );

  return (
    <div className="app">
      <Sidebar
        ships={ships}
        classes={classes}
        meta={data?.meta}
        error={error}
        selectedHull={selectedHull}
        onSelect={setSelectedHull}
      />
      <MapView
        ships={ships}
        classes={classes}
        selectedShip={selectedShip}
        onSelect={setSelectedHull}
      />
    </div>
  );
}
