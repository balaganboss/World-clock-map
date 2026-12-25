import { fetchJson } from "./feeds";
import { haversineKm } from "./projection";
import { solarElevationDeg, wrapLon, type SubsolarPoint } from "./solar";
import type { LonLat, QthStation } from "./types";

export const DEFAULT_QTH = {
  callsign: "",
  lat: 31.7619,
  lon: -106.485,
};

function isRetiredCallsign(value: string): boolean {
  const codes = [75, 74, 53, 68, 88, 73];
  if (value.length !== codes.length) return false;
  for (let i = 0; i < codes.length; i += 1) {
    if (value.charCodeAt(i) !== codes[i]) return false;
  }
  return true;
}

export const EARTH_RADIUS_KM = 6371;
export const KM_PER_MILE = 1.609344;

export type BandRating = "Good" | "Fair" | "Poor";

export interface SolarFlux {
  flux: number;
  time: string;
}

export interface NoaaScales {
  r: number;
  s: number;
  g: number;
  rText: string;
  sText: string;
  gText: string;
  stamp: string;
}

export interface HfBandOutlook {
  band: string;
  day: BandRating;
  night: BandRating;
}

export interface DxPath {
  target: LonLat;
  grid: string;
  shortAzimuth: number;
  shortKm: number;
  longAzimuth: number;
  longKm: number;
  shortPoints: LonLat[];
  longPoints: LonLat[];
}

const FLUX_SUMMARY = "https://services.swpc.noaa.gov/products/summary/10cm-flux.json";
const FLUX_SERIES = "https://services.swpc.noaa.gov/json/f107_cm_flux.json";
const NOAA_SCALES = "https://services.swpc.noaa.gov/products/noaa-scales.json";
const DEG = Math.PI / 180;

interface FluxRow {
  flux?: number;
  time_tag?: string;
}

interface ScaleBlock {
  Scale?: string | null;
  Text?: string | null;
}

interface ScaleDay {
  DateStamp?: string;
  TimeStamp?: string;
  R?: ScaleBlock;
  S?: ScaleBlock;
  G?: ScaleBlock;
}

export function maidenhead(lat: number, lon: number, precision: 2 | 4 | 6 = 6): string {
  const clampedLat = Math.min(89.999999, Math.max(-90, lat));
  const wrapped = wrapLon(lon);
  const adjLon = wrapped === 180 ? -180 : wrapped;
  let lonNorm = adjLon + 180;
  let latNorm = clampedLat + 90;
  const fieldLon = Math.min(17, Math.floor(lonNorm / 20));
  const fieldLat = Math.min(17, Math.floor(latNorm / 10));
  let grid = `${letter(fieldLon)}${letter(fieldLat)}`;
  if (precision === 2) return grid;
  lonNorm -= fieldLon * 20;
  latNorm -= fieldLat * 10;
  const squareLon = Math.min(9, Math.floor(lonNorm / 2));
  const squareLat = Math.min(9, Math.floor(latNorm));
  grid += `${squareLon}${squareLat}`;
  if (precision === 4) return grid;
  lonNorm -= squareLon * 2;
  latNorm -= squareLat;
  const subLon = Math.min(23, Math.floor(lonNorm / (2 / 24)));
  const subLat = Math.min(23, Math.floor(latNorm / (1 / 24)));
  return `${grid}${letter(subLon).toLowerCase()}${letter(subLat).toLowerCase()}`;
}

export function fieldLabel(fieldLon: number, fieldLat: number): string {
  return `${letter(fieldLon)}${letter(fieldLat)}`;
}

export function squareLabel(fieldLon: number, fieldLat: number, squareLon: number, squareLat: number): string {
  return `${fieldLabel(fieldLon, fieldLat)}${squareLon}${squareLat}`;
}

export function initialBearingDeg(from: LonLat, to: LonLat): number {
  const φ1 = from.lat * DEG;
  const φ2 = to.lat * DEG;
  const Δλ = (to.lon - from.lon) * DEG;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) / DEG + 360) % 360;
}

export function destinationPoint(from: LonLat, bearingDeg: number, distanceKm: number): LonLat {
  const δ = distanceKm / EARTH_RADIUS_KM;
  const θ = bearingDeg * DEG;
  const φ1 = from.lat * DEG;
  const λ1 = from.lon * DEG;
  const sinφ2 = Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ);
  const φ2 = Math.asin(Math.min(1, Math.max(-1, sinφ2)));
  const y = Math.sin(θ) * Math.sin(δ) * Math.cos(φ1);
  const x = Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2);
  const λ2 = λ1 + Math.atan2(y, x);
  return { lat: φ2 / DEG, lon: wrapLon(λ2 / DEG) };
}

export function geodesicCircle(center: LonLat, radiusKm: number, steps = 180): LonLat[] {
  const points: LonLat[] = [];
  for (let i = 0; i <= steps; i += 1) {
    points.push(destinationPoint(center, (i * 360) / steps, radiusKm));
  }
  return points;
}

export function issHorizonKm(altitudeKm: number): number {
  const height = Math.max(altitudeKm, 1);
  return EARTH_RADIUS_KM * Math.acos(EARTH_RADIUS_KM / (EARTH_RADIUS_KM + height));
}

export function qthInIssRange(qth: QthStation, iss: LonLat, altitudeKm: number): boolean {
  return haversineKm({ lon: qth.lon, lat: qth.lat }, iss) <= issHorizonKm(altitudeKm);
}

export function buildDxPath(qth: QthStation, target: LonLat): DxPath {
  const from = { lon: qth.lon, lat: qth.lat };
  const shortKm = haversineKm(from, target);
  const shortAzimuth = initialBearingDeg(from, target);
  const longKm = Math.max(0, 2 * Math.PI * EARTH_RADIUS_KM - shortKm);
  const longAzimuth = (shortAzimuth + 180) % 360;
  return {
    target,
    grid: maidenhead(target.lat, target.lon, 6),
    shortAzimuth,
    shortKm,
    longAzimuth,
    longKm,
    shortPoints: walkGeodesic(from, shortAzimuth, shortKm, 96),
    longPoints: walkGeodesic(from, longAzimuth, longKm, 160),
  };
}

export function formatDistance(km: number): string {
  const miles = km / KM_PER_MILE;
  return `${Math.round(miles).toLocaleString()} mi · ${Math.round(km).toLocaleString()} km`;
}

export function formatAzimuth(deg: number): string {
  return `${deg.toFixed(0)}°`;
}

export async function loadSolarFlux(): Promise<SolarFlux> {
  try {
    const rows = await fetchJson<FluxRow[]>(FLUX_SUMMARY, 14000);
    const latest = pickLatestFlux(rows);
    if (latest) return latest;
  } catch {
    // Fall through to the full 10.7 cm series.
  }
  const series = await fetchJson<FluxRow[]>(FLUX_SERIES, 14000);
  const latest = pickLatestFlux(series);
  if (!latest) throw new Error("SWPC returned no solar flux");
  return latest;
}

export async function loadNoaaScales(): Promise<NoaaScales> {
  const payload = await fetchJson<Record<string, ScaleDay>>(NOAA_SCALES, 14000);
  const current = payload["0"] ?? payload[0];
  if (!current) throw new Error("SWPC returned no NOAA scales");
  return {
    r: scaleNumber(current.R?.Scale),
    s: scaleNumber(current.S?.Scale),
    g: scaleNumber(current.G?.Scale),
    rText: current.R?.Text || "none",
    sText: current.S?.Text || "none",
    gText: current.G?.Text || "none",
    stamp: [current.DateStamp, current.TimeStamp].filter(Boolean).join(" "),
  };
}

export function estimateHfBands(sfi: number, kp: number, rScale: number): HfBandOutlook[] {
  return [
    { band: "80m–40m", day: rateLowDay(sfi, kp, rScale), night: rateLowNight(kp) },
    { band: "30m–20m", day: rateMidDay(sfi, kp, rScale), night: rateMidNight(sfi, kp) },
    { band: "17m–15m", day: rateHighDay(sfi, kp, rScale, 110, 85), night: rateHighNight(sfi, kp, 140) },
    { band: "12m–10m", day: rateHighDay(sfi, kp, rScale, 140, 100), night: rateHighNight(sfi, kp, 170) },
  ];
}

export function rasterizeGreyline(sun: SubsolarPoint, width = 720, height = 360): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    const lat = 90 - ((y + 0.5) / height) * 180;
    for (let x = 0; x < width; x += 1) {
      const lon = -180 + ((x + 0.5) / width) * 360;
      const elevation = solarElevationDeg(lat, lon, sun);
      const corridor = greylineStrength(elevation);
      if (corridor <= 0.02) continue;
      const hourAngle = wrapLon(lon - sun.lon);
      const sunrise = hourAngle < 0;
      const i = (y * width + x) * 4;
      if (sunrise) {
        image.data[i] = 255;
        image.data[i + 1] = 186;
        image.data[i + 2] = 72;
      } else {
        image.data[i] = 92;
        image.data[i + 1] = 220;
        image.data[i + 2] = 255;
      }
      image.data[i + 3] = Math.round(corridor * 210);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export function sanitizeQth(input: Partial<QthStation> | null | undefined): QthStation {
  const raw = String(input?.callsign ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9/]/g, "")
    .slice(0, 12);
  const callsign = isRetiredCallsign(raw) ? "" : raw;
  const lat = Number(input?.lat);
  const lon = Number(input?.lon);
  return {
    callsign,
    lat: Number.isFinite(lat) ? Math.min(90, Math.max(-90, lat)) : DEFAULT_QTH.lat,
    lon: Number.isFinite(lon) ? wrapLon(lon) : DEFAULT_QTH.lon,
  };
}

export function qthPinLabel(qth: QthStation): string {
  if (qth.callsign) return qth.callsign;
  return `QTH · ${maidenhead(qth.lat, qth.lon, 4)}`;
}

export function qthOriginLabel(qth: QthStation, precision: 4 | 6 = 6): string {
  const grid = maidenhead(qth.lat, qth.lon, precision);
  if (qth.callsign) return `${qth.callsign} · ${grid}`;
  return `QTH · ${grid}`;
}

export function storedCallsignRetired(value: unknown): boolean {
  const normalized = String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9/]/g, "");
  return isRetiredCallsign(normalized);
}

function walkGeodesic(from: LonLat, bearingDeg: number, distanceKm: number, steps: number): LonLat[] {
  const points: LonLat[] = [from];
  if (distanceKm < 1) {
    points.push(destinationPoint(from, bearingDeg, distanceKm));
    return points;
  }
  for (let i = 1; i <= steps; i += 1) {
    points.push(destinationPoint(from, bearingDeg, (distanceKm * i) / steps));
  }
  return points;
}

function pickLatestFlux(rows: FluxRow[]): SolarFlux | null {
  let best: SolarFlux | null = null;
  for (const row of rows ?? []) {
    const flux = Number(row.flux);
    const time = row.time_tag ?? "";
    if (!Number.isFinite(flux) || !time) continue;
    if (!best || time > best.time) best = { flux, time };
  }
  return best;
}

function scaleNumber(value: string | null | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function letter(index: number): string {
  return String.fromCharCode(65 + index);
}

function greylineStrength(elevationDeg: number): number {
  const abs = Math.abs(elevationDeg);
  if (abs > 10) return 0;
  const core = Math.max(0, 1 - abs / 2.2);
  const halo = Math.max(0, 1 - abs / 10);
  return Math.min(1, core * 0.85 + halo * 0.45);
}

function degrade(rating: BandRating, steps: number): BandRating {
  const order: BandRating[] = ["Good", "Fair", "Poor"];
  return order[Math.min(2, order.indexOf(rating) + Math.max(0, steps))];
}

function stormPenalty(kp: number, rScale: number): number {
  let steps = 0;
  if (kp >= 5) steps += 1;
  if (kp >= 7) steps += 1;
  if (rScale >= 1) steps += 1;
  if (rScale >= 3) steps += 1;
  return steps;
}

function rateLowDay(sfi: number, kp: number, rScale: number): BandRating {
  const base: BandRating = sfi >= 90 && rScale === 0 ? "Fair" : "Poor";
  return degrade(base, stormPenalty(kp, rScale));
}

function rateLowNight(kp: number): BandRating {
  if (kp <= 3) return "Good";
  if (kp <= 5) return "Fair";
  return "Poor";
}

function rateMidDay(sfi: number, kp: number, rScale: number): BandRating {
  let base: BandRating = "Poor";
  if (sfi >= 100 && rScale === 0) base = "Good";
  else if (sfi >= 80) base = "Fair";
  return degrade(base, stormPenalty(kp, rScale));
}

function rateMidNight(sfi: number, kp: number): BandRating {
  let base: BandRating = sfi >= 90 ? "Fair" : "Poor";
  if (sfi >= 120 && kp <= 3) base = "Good";
  return degrade(base, kp >= 6 ? 1 : 0);
}

function rateHighDay(sfi: number, kp: number, rScale: number, goodAt: number, fairAt: number): BandRating {
  let base: BandRating = "Poor";
  if (sfi >= goodAt && rScale === 0) base = "Good";
  else if (sfi >= fairAt) base = "Fair";
  return degrade(base, stormPenalty(kp, rScale));
}

function rateHighNight(sfi: number, kp: number, openAt: number): BandRating {
  if (sfi >= openAt && kp <= 3) return "Fair";
  return "Poor";
}
