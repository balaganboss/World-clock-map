import { solarElevationDeg, subsolarPoint, wrapLon } from "./solar";

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export interface SublunarPoint {
  lat: number;
  lon: number;
  /** 0 = new moon, 0.5 = full moon, 1 = next new moon. */
  phase: number;
  illumination: number;
  phaseName: string;
}

export interface SunTimes {
  sunrise: Date | null;
  sunset: Date | null;
  polar: "day" | "night" | null;
}

/** Low-precision lunar position and phase, sufficient for a map marker. */
export function sublunarPoint(date: Date): SublunarPoint {
  const jd = julianDate(date);
  const t = (jd - 2451545.0) / 36525;
  const lp = normDeg(218.3164477 + 481267.88123421 * t);
  const d = normDeg(297.8501921 + 445267.1114034 * t);
  const m = normDeg(357.5291092 + 35999.0502909 * t);
  const mp = normDeg(134.9633964 + 477198.8675055 * t);
  const f = normDeg(93.272095 + 483202.0175233 * t);

  const lon =
    lp +
    6.289 * Math.sin(mp * DEG) +
    1.274 * Math.sin((2 * d - mp) * DEG) +
    0.658 * Math.sin(2 * d * DEG) +
    0.214 * Math.sin(2 * mp * DEG) -
    0.186 * Math.sin(m * DEG) -
    0.114 * Math.sin(2 * f * DEG);
  const lat =
    5.128 * Math.sin(f * DEG) +
    0.281 * Math.sin((mp + f) * DEG) +
    0.278 * Math.sin((mp - f) * DEG) +
    0.173 * Math.sin((2 * d - f) * DEG);

  const eps = (23.439291 - 0.0130042 * t) * DEG;
  const lonRad = lon * DEG;
  const latRad = lat * DEG;
  const ra = Math.atan2(
    Math.sin(lonRad) * Math.cos(eps) - Math.tan(latRad) * Math.sin(eps),
    Math.cos(lonRad),
  );
  const dec = Math.asin(
    Math.sin(latRad) * Math.cos(eps) + Math.cos(latRad) * Math.sin(eps) * Math.sin(lonRad),
  );

  const gmst = greenwichSiderealDeg(jd);
  const subLon = wrapLon(ra * RAD - gmst);
  const phase = moonPhaseFraction(date);
  return {
    lat: dec * RAD,
    lon: subLon,
    phase,
    illumination: (1 - Math.cos(phase * 2 * Math.PI)) / 2,
    phaseName: phaseName(phase),
  };
}

export function moonPhaseFraction(date: Date): number {
  const synodic = 29.530588853;
  const knownNewMoon = Date.UTC(2000, 0, 6, 18, 14, 0);
  const days = (date.getTime() - knownNewMoon) / 86400000;
  return ((days / synodic) % 1 + 1) % 1;
}

export function sunTimes(date: Date, lat: number, lon: number): SunTimes {
  const sunrise = solarEvent(date, lat, lon, true);
  const sunset = solarEvent(date, lat, lon, false);
  if (sunrise || sunset) return { sunrise, sunset, polar: null };
  const noon = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12, 0, 0));
  const elevation = solarElevationDeg(lat, lon, subsolarPoint(noon));
  return { sunrise: null, sunset: null, polar: elevation > 0 ? "day" : "night" };
}

export function formatSunClock(date: Date | null, timeZone: string): string {
  if (!date) return "--:--";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function solarEvent(date: Date, lat: number, lon: number, rising: boolean): Date | null {
  const dayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  let previous = solarElevationDeg(lat, lon, subsolarPoint(new Date(dayStart - lon * 240000)));
  for (let minute = 1; minute <= 24 * 60; minute += 1) {
    const stamp = dayStart - lon * 240000 + minute * 60000;
    const elevation = solarElevationDeg(lat, lon, subsolarPoint(new Date(stamp)));
    const crossed = rising ? previous < -0.833 && elevation >= -0.833 : previous >= -0.833 && elevation < -0.833;
    if (crossed) {
      const frac = (-0.833 - previous) / (elevation - previous || 1);
      return new Date(stamp - 60000 + frac * 60000);
    }
    previous = elevation;
  }
  return null;
}

function phaseName(phase: number): string {
  if (phase < 0.03 || phase > 0.97) return "New moon";
  if (phase < 0.22) return "Waxing crescent";
  if (phase < 0.28) return "First quarter";
  if (phase < 0.47) return "Waxing gibbous";
  if (phase < 0.53) return "Full moon";
  if (phase < 0.72) return "Waning gibbous";
  if (phase < 0.78) return "Last quarter";
  return "Waning crescent";
}

function julianDate(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}

function greenwichSiderealDeg(jd: number): number {
  const t = (jd - 2451545.0) / 36525;
  return normDeg(280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * t * t);
}

function normDeg(value: number): number {
  return ((value % 360) + 360) % 360;
}
