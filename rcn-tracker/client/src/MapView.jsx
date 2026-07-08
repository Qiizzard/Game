import { useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import { shipIcon } from './icons.js';
import { formatAgo, formatAbsolute } from './time.js';
import { DEFAULT_CENTER, DEFAULT_ZOOM } from './config.js';

function FlyToSelected({ ship }) {
  const map = useMap();
  useEffect(() => {
    if (ship?.position) {
      map.flyTo([ship.position.lat, ship.position.lon], Math.max(map.getZoom(), 8), {
        duration: 0.8,
      });
    }
  }, [ship?.hull]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function ShipMarker({ ship, classInfo, selected, onSelect }) {
  const markerRef = useRef(null);

  useEffect(() => {
    if (selected) markerRef.current?.openPopup();
  }, [selected]);

  const { position } = ship;
  return (
    <Marker
      ref={markerRef}
      position={[position.lat, position.lon]}
      icon={shipIcon(classInfo, { stale: ship.isStale, selected })}
      zIndexOffset={selected ? 1000 : 0}
      eventHandlers={{ click: () => onSelect(ship.hull) }}
    >
      <Popup>
        <div className="popup">
          <div className="popup__name">{ship.name}</div>
          <div className="popup__class">
            {ship.hull} · {classInfo.label}
          </div>
          <table className="popup__table">
            <tbody>
              <tr>
                <td>Status</td>
                <td>
                  {ship.isStale ? (
                    <span className="badge badge--stale">stale</span>
                  ) : (
                    <span className="badge badge--live">live</span>
                  )}
                </td>
              </tr>
              <tr>
                <td>Speed</td>
                <td>{position.sogKnots != null ? `${position.sogKnots.toFixed(1)} kn` : '—'}</td>
              </tr>
              <tr>
                <td>Course</td>
                <td>{position.cogDeg != null ? `${Math.round(position.cogDeg)}°` : '—'}</td>
              </tr>
              <tr>
                <td>Heading</td>
                <td>{position.headingDeg != null ? `${Math.round(position.headingDeg)}°` : '—'}</td>
              </tr>
              {position.destination && (
                <tr>
                  <td>Destination</td>
                  <td>{position.destination}</td>
                </tr>
              )}
              <tr>
                <td>Last seen</td>
                <td>
                  {formatAgo(position.lastSeen)}
                  <span className="popup__abs"> ({formatAbsolute(position.lastSeen)})</span>
                </td>
              </tr>
              <tr>
                <td>MMSI</td>
                <td>
                  {ship.mmsi}
                  {ship.mmsiConfidence !== 'high' && (
                    <span className="badge badge--warn" title="MMSI not verified with high confidence">
                      ⚠ {ship.mmsiConfidence}
                    </span>
                  )}
                </td>
              </tr>
            </tbody>
          </table>
          {ship.note && <div className="popup__note">{ship.note}</div>}
        </div>
      </Popup>
    </Marker>
  );
}

export default function MapView({ ships, classes, selectedShip, onSelect }) {
  const plotted = ships.filter((s) => s.position);

  return (
    <div className="map-wrap">
      <MapContainer center={DEFAULT_CENTER} zoom={DEFAULT_ZOOM} className="map" worldCopyJump>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FlyToSelected ship={selectedShip} />
        {plotted.map((ship) => (
          <ShipMarker
            key={ship.hull}
            ship={ship}
            classInfo={classes[ship.classId] ?? { color: '#666', shape: 'circle', label: ship.classId }}
            selected={selectedShip?.hull === ship.hull}
            onSelect={onSelect}
          />
        ))}
      </MapContainer>
    </div>
  );
}
