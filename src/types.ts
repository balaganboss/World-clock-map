export type LonLat = { lon: number; lat: number };

export type FeedStatus = "idle" | "loading" | "ok" | "stale" | "error";

export type LayerId =
  | "daynight"
  | "quakes"
  | "iss"
  | "storms"
  | "sampleStorm"
  | "radar"
  | "clouds"
  | "alerts"
  | "spacex"
  | "borders"
  | "sky"
  | "aurora"
  | "wildfires"
  | "aircraft"
  | "hydro"
  | "qth"
  | "grids"
  | "greyline"
  | "issFootprint"
  | "dxPath"
  | "solarHf"
  | "currents";

export type QuakeMagFilter = 2.5 | 4.5;

export interface CityClock {
  id: string;
  name: string;
  timeZone: string;
  lat: number;
  lon: number;
}

export interface Quake {
  id: string;
  mag: number;
  place: string;
  time: number;
  depthKm: number;
  lon: number;
  lat: number;
  url: string;
}

export interface IssFix {
  lat: number;
  lon: number;
  altitudeKm: number;
  velocityKmh: number;
  visibility: "daylight" | "eclipsed" | "unknown";
  timestamp: number;
  source: "tle" | "wheretheiss";
}

export interface StormTrack {
  id: string;
  name: string;
  basin: string;
  windKt: number | null;
  classification: string;
  updated: string | null;
  points: LonLat[];
  sample: boolean;
}

export interface AlertShape {
  id: string;
  event: string;
  headline: string;
  severity: string;
  area: string;
  rings: LonLat[][];
}

export interface RadarFrame {
  host: string;
  path: string;
  time: number;
}

export interface Wildfire {
  id: string;
  name: string;
  date: string;
  lon: number;
  lat: number;
  acres: number | null;
  sourceUrl: string;
}

export interface Aircraft {
  id: string;
  callsign: string;
  country: string;
  lon: number;
  lat: number;
  altitudeM: number | null;
  speedMs: number | null;
  trackDeg: number | null;
  onGround: boolean;
}

export interface AuroraGrid {
  observedAt: string;
  forecastAt: string;
  points: Array<{ lon: number; lat: number; value: number }>;
}

export interface KpReading {
  time: string;
  kp: number;
  storm: string;
}

export type FloodCategory = "action" | "minor" | "moderate" | "major" | "normal";

export interface RiverGauge {
  id: string;
  name: string;
  river: string;
  location: string;
  state: string;
  status: FloodCategory;
  stage: number | null;
  stageUnit: string;
  flow: number | null;
  flowUnit: string;
  observedAt: string;
  url: string;
  lon: number;
  lat: number;
}

export interface HydroPath {
  minZoom: number;
  points: LonLat[];
}

export interface HydroMap {
  rivers: HydroPath[];
  lakes: HydroPath[];
}

export interface SearchHit {
  id: string;
  name: string;
  detail: string;
  lat: number;
  lon: number;
  south: number;
  north: number;
  west: number;
  east: number;
  timeZone?: string;
}

export interface SpaceXLaunch {
  id: string;
  name: string;
  vehicle: string;
  padName: string;
  location: string;
  lat: number;
  lon: number;
  net: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  statusName: string;
  statusAbbrev: string;
  webcastUrl: string | null;
  webcastLive: boolean;
}

export interface QthStation {
  callsign: string;
  lat: number;
  lon: number;
}

export interface AppSettings {
  layers: Record<LayerId, boolean>;
  quakeMinMag: QuakeMagFilter;
  radarOpacity: number;
  cityIds: string[];
  cities: CityClock[];
  qth: QthStation;
}
