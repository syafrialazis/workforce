import type { Coordinates } from './coordinates';

const radians = Math.PI / 180;

// Great-circle distance in metres between validated geographical points.
export function haversine(from: Coordinates, to: Coordinates) {
  const lat = (to.latitude - from.latitude) * radians;
  const lon = (to.longitude - from.longitude) * radians;
  const a =
    Math.sin(lat / 2) ** 2 +
    Math.cos(from.latitude * radians) * Math.cos(to.latitude * radians) * Math.sin(lon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export function distanceLabel(metres: number | null) {
  if (metres === null) return 'Distance unavailable';
  return metres < 1000 ? Math.round(metres) + ' m' : (metres / 1000).toFixed(1) + ' km';
}
