const DEG = Math.PI / 180;

export interface SubsolarPoint {
  lat: number;
  lon: number;
}

/** NOAA-style subsolar latitude/longitude for a given instant. */
export function subsolarPoint(date: Date): SubsolarPoint {
  const year = date.getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  const dayOfYear =
    (Date.UTC(year, date.getUTCMonth(), date.getUTCDate()) - start) / 86400000 + 1;
  const hour =
    date.getUTCHours() +
    date.getUTCMinutes() / 60 +
    date.getUTCSeconds() / 3600 +
    date.getUTCMilliseconds() / 3.6e6;

  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (hour - 12) / 24);
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const lat = decl / DEG;
  const utcMinutes = hour * 60;
  let lon = (720 - eqTime - utcMinutes) / 4;
  lon = wrapLon(lon);
  return { lat, lon };
}

export function wrapLon(lon: number): number {
  let value = lon;
  while (value > 180) value -= 360;
  while (value < -180) value += 360;
  return value;
}

/** Solar elevation in degrees at a geographic point. */
export function solarElevationDeg(lat: number, lon: number, sun: SubsolarPoint): number {
  const phi = lat * DEG;
  const delta = sun.lat * DEG;
  const hourAngle = (lon - sun.lon) * DEG;
  const sinEl =
    Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(hourAngle);
  return Math.asin(Math.min(1, Math.max(-1, sinEl))) / DEG;
}

/**
 * 1 = full daylight, 0 = full night.
 * Smooth twilight from sunset (0°) through astronomical twilight (−18°).
 */
export function daylightFactor(elevationDeg: number): number {
  if (elevationDeg >= 0) return 1;
  if (elevationDeg <= -18) return 0;
  const t = (elevationDeg + 18) / 18;
  return t * t * (3 - 2 * t);
}

export function formatUtcOffset(lon: number): string {
  const hours = Math.round(lon / 15);
  if (hours === 0) return "UTC";
  return hours > 0 ? `+${hours}` : `${hours}`;
}
