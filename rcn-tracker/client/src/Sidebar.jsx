import { formatAgo } from './time.js';
import { legendSwatch } from './icons.js';

function statusOf(ship) {
  if (!ship.position) return 'no-data';
  return ship.isStale ? 'stale' : 'live';
}

function ShipRow({ ship, selected, onSelect }) {
  const status = statusOf(ship);
  return (
    <li>
      <button
        className={`ship-row ship-row--${status} ${selected ? 'ship-row--selected' : ''}`}
        onClick={() => onSelect(ship.hull)}
        disabled={status === 'no-data'}
        title={status === 'no-data' ? 'No AIS position received yet' : 'Show on map'}
      >
        <span className={`dot dot--${status}`} />
        <span className="ship-row__main">
          <span className="ship-row__name">{ship.name}</span>
          <span className="ship-row__sub">
            {ship.hull}
            {ship.status !== 'active' && <span className="badge badge--muted">{ship.status}</span>}
            {ship.mmsiConfidence === 'unverified' && (
              <span className="badge badge--warn" title={ship.note ?? 'MMSI unverified'}>
                ⚠ no MMSI
              </span>
            )}
            {ship.mmsiConfidence === 'medium' && (
              <span className="badge badge--warn-soft" title="MMSI only found on secondary AIS aggregators">
                ⚠
              </span>
            )}
          </span>
        </span>
        <span className="ship-row__seen">
          {ship.position ? formatAgo(ship.position.lastSeen) : 'no data'}
        </span>
      </button>
    </li>
  );
}

export default function Sidebar({ ships, classes, meta, error, selectedHull, onSelect }) {
  const live = ships.filter((s) => s.position && !s.isStale).length;
  const stale = ships.filter((s) => s.position && s.isStale).length;
  const aisOk = meta?.ais?.connected;

  return (
    <aside className="sidebar">
      <header className="sidebar__header">
        <h1>RCN Fleet Tracker</h1>
        <div className="sidebar__stats">
          <span className="dot dot--live" /> {live} live&ensp;
          <span className="dot dot--stale" /> {stale} stale&ensp;
          <span className="dot dot--no-data" /> {ships.length - live - stale} no data
        </div>
        <div className={`conn ${aisOk ? 'conn--ok' : 'conn--down'}`}>
          {error
            ? `Backend unreachable: ${error}`
            : aisOk
              ? 'AIS stream connected'
              : meta?.ais?.lastError ?? 'AIS stream disconnected — retrying…'}
        </div>
        {meta && (
          <div className="sidebar__hint">
            Markers gray out after {meta.staleThresholdHours} h without a ping
          </div>
        )}
      </header>

      <div className="sidebar__list">
        {Object.entries(classes).map(([classId, classInfo]) => {
          const members = ships.filter((s) => s.classId === classId);
          if (members.length === 0) return null;
          return (
            <section key={classId}>
              <h2 className="class-header">
                <span dangerouslySetInnerHTML={{ __html: legendSwatch(classInfo) }} />
                {classInfo.label}
                <span className="class-header__count">{members.length}</span>
              </h2>
              <ul>
                {members.map((ship) => (
                  <ShipRow
                    key={ship.hull}
                    ship={ship}
                    selected={ship.hull === selectedHull}
                    onSelect={onSelect}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <footer className="sidebar__footer">
        Warships broadcast AIS intermittently — positions are last-known, not continuous.
      </footer>
    </aside>
  );
}
