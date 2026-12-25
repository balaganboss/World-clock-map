import {
  degreesLat,
  degreesLong,
  eciToGeodetic,
  gstime,
  propagate,
  twoline2satrec,
  type SatRec,
} from "satellite.js";
import { fetchJson, fetchText } from "./feeds";
import { solarElevationDeg, subsolarPoint, wrapLon } from "./solar";
import type { IssFix, LonLat } from "./types";

const WTIA_POS = "https://api.wheretheiss.at/v1/satellites/25544";
const WTIA_TLE = "https://api.wheretheiss.at/v1/satellites/25544/tles";
const CELESTRAK_TLE = "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE";

interface WtiaPosition {
  latitude: number;
  longitude: number;
  altitude: number;
  velocity: number;
  visibility: string;
  timestamp: number;
}

interface WtiaTle {
  line1: string;
  line2: string;
}

export interface TlePair {
  line1: string;
  line2: string;
  source: "celestrak" | "wheretheiss";
}

export async function loadIssTle(): Promise<TlePair> {
  try {
    const text = await fetchText(CELESTRAK_TLE, 12000);
    const parsed = parseTleText(text);
    if (parsed) return { ...parsed, source: "celestrak" };
  } catch {
    // Fall through to WhereTheISS.
  }
  const tle = await fetchJson<WtiaTle>(WTIA_TLE, 12000);
  if (!tle.line1 || !tle.line2) {
    throw new Error("ISS TLE payload was incomplete");
  }
  return { line1: tle.line1.trim(), line2: tle.line2.trim(), source: "wheretheiss" };
}

export async function loadIssLive(): Promise<IssFix> {
  const data = await fetchJson<WtiaPosition>(WTIA_POS, 10000);
  return {
    lat: data.latitude,
    lon: wrapLon(data.longitude),
    altitudeKm: data.altitude,
    velocityKmh: data.velocity,
    visibility: data.visibility === "eclipsed" ? "eclipsed" : "daylight",
    timestamp: data.timestamp * 1000,
    source: "wheretheiss",
  };
}

export function parseTleText(text: string): { line1: string; line2: string } | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const line1 = lines.find((line) => line.startsWith("1 "));
  const line2 = lines.find((line) => line.startsWith("2 "));
  if (!line1 || !line2) return null;
  return { line1, line2 };
}

export function satrecFromTle(tle: TlePair): SatRec {
  return twoline2satrec(tle.line1, tle.line2);
}

export function propagateIss(satrec: SatRec, date: Date): IssFix | null {
  const result = propagate(satrec, date);
  if (!result || !result.position || typeof result.position === "boolean") return null;
  const gmst = gstime(date);
  const geodetic = eciToGeodetic(result.position, gmst);
  const velocity = result.velocity && typeof result.velocity !== "boolean" ? result.velocity : null;
  const speedKms = velocity
    ? Math.hypot(velocity.x, velocity.y, velocity.z)
    : 7.66;
  const lat = degreesLat(geodetic.latitude);
  const lon = wrapLon(degreesLong(geodetic.longitude));
  const altitudeKm = geodetic.height;
  return {
    lat,
    lon,
    altitudeKm,
    velocityKmh: speedKms * 3600,
    visibility: issSunlit(lat, lon, altitudeKm, date) ? "daylight" : "eclipsed",
    timestamp: date.getTime(),
    source: "tle",
  };
}

export function issOrbitTrack(satrec: SatRec, now: Date, pastMin = 46, futureMin = 92): LonLat[] {
  const points: LonLat[] = [];
  const start = now.getTime() - pastMin * 60_000;
  const end = now.getTime() + futureMin * 60_000;
  for (let t = start; t <= end; t += 60_000) {
    const fix = propagateIss(satrec, new Date(t));
    if (fix) points.push({ lon: fix.lon, lat: fix.lat });
  }
  return points;
}

function issSunlit(lat: number, lon: number, altitudeKm: number, date: Date): boolean {
  const sun = subsolarPoint(date);
  const elevation = solarElevationDeg(lat, lon, sun);
  const earthRadius = 6371;
  const horizonDip = Math.acos(earthRadius / (earthRadius + Math.max(altitudeKm, 1))) * (180 / Math.PI);
  return elevation > -horizonDip;
}
