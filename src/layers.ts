import { fetchJson, loadImage } from "./feeds";
import { FeedError } from "./feeds";
import type {
  Aircraft,
  AlertShape,
  AuroraGrid,
  KpReading,
  LonLat,
  Quake,
  QuakeMagFilter,
  RadarFrame,
  SearchHit,
  StormTrack,
  Wildfire,
} from "./types";

interface UsgsFeature {
  id: string;
  properties: {
    mag: number | null;
    place: string | null;
    time: number;
    url: string;
  };
  geometry: { coordinates: [number, number, number] };
}

interface UsgsCollection {
  features: UsgsFeature[];
}

interface EonetGeometry {
  date: string;
  type: string;
  coordinates: number[] | number[][];
  magnitudeValue?: number;
  magnitudeUnit?: string;
}

interface EonetEvent {
  id: string;
  title: string;
  link?: string;
  closed: string | null;
  categories: { id: string }[];
  sources?: { id?: string; url?: string }[];
  geometry: EonetGeometry[];
}

interface EonetResponse {
  events: EonetEvent[];
}

interface NhcGeoJson {
  features: Array<{
    properties?: Record<string, unknown>;
    geometry?: { type: string; coordinates: unknown };
  }>;
}

interface RainViewerApi {
  host: string;
  radar: { past: { time: number; path: string }[] };
  satellite?: { infrared?: { time: number; path: string }[] };
}

interface KpRow {
  time_tag?: string;
  Kp?: number;
  kp?: number;
}

interface AuroraApi {
  "Observation Time"?: string;
  "Forecast Time"?: string;
  coordinates?: number[][];
}

interface OpenSkyApi {
  states?: Array<Array<string | number | boolean | null>> | null;
}

interface OpenMeteoHit {
  id?: number;
  name?: string;
  latitude?: number;
  longitude?: number;
  country?: string;
  admin1?: string;
  timezone?: string;
}

interface OpenMeteoSearch {
  results?: OpenMeteoHit[];
}

interface OpenMeteoZone {
  timezone?: string;
}

interface WikiSearchResponse {
  query?: {
    pages?: Record<
      string,
      {
        pageid?: number;
        title?: string;
        description?: string;
        coordinates?: Array<{ lat?: number; lon?: number }>;
      }
    >;
  };
}

interface NwsAlertFeature {
  id: string;
  properties: {
    event?: string;
    headline?: string;
    severity?: string;
    areaDesc?: string;
  };
  geometry: null | {
    type: string;
    coordinates: unknown;
  };
}

interface NwsAlertCollection {
  features: NwsAlertFeature[];
}

export const SAMPLE_STORM: StormTrack = {
  id: "sample-atlas",
  name: "SAMPLE Atlas",
  basin: "Atlantic (preview)",
  windKt: 95,
  classification: "Category 2 hurricane",
  updated: null,
  sample: true,
  points: [
    { lon: -78.2, lat: 17.8 },
    { lon: -79.4, lat: 19.6 },
    { lon: -80.8, lat: 21.7 },
    { lon: -82.1, lat: 24.2 },
    { lon: -81.6, lat: 26.8 },
    { lon: -79.4, lat: 29.6 },
    { lon: -76.2, lat: 32.4 },
    { lon: -72.1, lat: 35.6 },
    { lon: -67.4, lat: 38.8 },
  ],
};

export async function loadEarthquakes(minMag: QuakeMagFilter): Promise<Quake[]> {
  const feed = minMag >= 4.5 ? "4.5_day" : "2.5_day";
  const url = `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/${feed}.geojson`;
  const data = await fetchJson<UsgsCollection>(url, 14000);
  return data.features
    .filter((feature) => (feature.properties.mag ?? 0) >= minMag)
    .map((feature) => ({
      id: feature.id,
      mag: feature.properties.mag ?? 0,
      place: feature.properties.place ?? "Unknown location",
      time: feature.properties.time,
      depthKm: feature.geometry.coordinates[2],
      lon: feature.geometry.coordinates[0],
      lat: feature.geometry.coordinates[1],
      url: feature.properties.url,
    }));
}

export async function loadStorms(): Promise<StormTrack[]> {
  const storms: StormTrack[] = [];
  const errors: string[] = [];

  try {
    storms.push(...(await loadEonetStorms()));
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "EONET failed");
  }

  try {
    const nhc = await loadNhcStorms();
    for (const storm of nhc) {
      if (!storms.some((existing) => similarStorm(existing, storm))) {
        storms.push(storm);
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "NHC GIS failed");
  }

  if (storms.length === 0 && errors.length === 2) {
    throw new Error(errors.join("; "));
  }
  return storms;
}

async function loadEonetStorms(): Promise<StormTrack[]> {
  const data = await fetchJson<EonetResponse>(
    "https://eonet.gsfc.nasa.gov/api/v3/events?category=severeStorms&status=open",
    14000,
  );
  return data.events
    .filter((event) => !event.closed)
    .map((event) => {
      const points: LonLat[] = [];
      let windKt: number | null = null;
      let updated: string | null = null;
      for (const geom of event.geometry) {
        const point = eonetPoint(geom);
        if (point) points.push(point);
        if (typeof geom.magnitudeValue === "number") {
          windKt = geom.magnitudeUnit === "kts" ? geom.magnitudeValue : geom.magnitudeValue;
        }
        updated = geom.date;
      }
      return {
        id: event.id,
        name: event.title,
        basin: basinFromPoint(points.at(-1)),
        windKt,
        classification: classifyWind(windKt),
        updated,
        points,
        sample: false,
      };
    })
    .filter((storm) => storm.points.length > 0);
}

async function loadNhcStorms(): Promise<StormTrack[]> {
  const url =
    "https://mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather_summary/MapServer/2/query?where=1%3D1&outFields=*&returnGeometry=true&outSR=4326&f=geojson";
  const data = await fetchJson<NhcGeoJson>(url, 14000);
  const storms: StormTrack[] = [];
  data.features.forEach((feature, index) => {
    const props = feature.properties ?? {};
    const point = geoJsonPoint(feature.geometry);
    if (!point) return;
    const name = String(props.STORMNAME ?? props.stormname ?? props.NAME ?? `NHC storm ${index + 1}`);
    const wind = numberOrNull(props.INTENSITY ?? props.intensity ?? props.MAXWIND);
    storms.push({
      id: `nhc-${String(props.STORMID ?? props.stormid ?? index)}`,
      name,
      basin: String(props.BASIN ?? props.basin ?? "NHC"),
      windKt: wind,
      classification: classifyWind(wind),
      updated: null,
      points: [point],
      sample: false,
    });
  });
  return storms;
}

export async function loadRadarFrames(): Promise<RadarFrame[]> {
  const data = await fetchJson<RainViewerApi>(
    "https://api.rainviewer.com/public/weather-maps.json",
    12000,
  );
  const host = data.host.replace(/\/$/, "");
  const frames = (data.radar?.past ?? []).map((frame) => ({
    host,
    path: frame.path,
    time: frame.time,
  }));
  if (frames.length === 0) throw new Error("RainViewer returned no radar frames");
  return frames;
}

export async function loadRadarFrame(): Promise<RadarFrame> {
  const frames = await loadRadarFrames();
  return frames[frames.length - 1];
}

export async function loadWildfires(): Promise<Wildfire[]> {
  const data = await fetchJson<EonetResponse>(
    "https://eonet.gsfc.nasa.gov/api/v3/events?category=wildfires&status=open",
    20000,
  );
  const cutoff = Date.now() - 10 * 86400000;
  const fires: Wildfire[] = [];
  for (const event of data.events) {
    if (event.closed) continue;
    const latest = [...event.geometry].reverse().find((geom) => eonetPoint(geom));
    const point = latest ? eonetPoint(latest) : null;
    if (!latest || !point) continue;
    const stamp = Date.parse(latest.date);
    const acres = typeof latest.magnitudeValue === "number" ? latest.magnitudeValue : null;
    const recent = Number.isFinite(stamp) && stamp >= cutoff;
    if (!recent && (acres == null || acres < 400)) continue;
    const source = event.sources?.[0]?.url || event.link || `https://eonet.gsfc.nasa.gov/api/v3/events/${event.id}`;
    fires.push({
      id: event.id,
      name: event.title,
      date: latest.date,
      lon: point.lon,
      lat: point.lat,
      acres,
      sourceUrl: source,
    });
  }
  fires.sort((a, b) => (b.acres ?? 0) - (a.acres ?? 0) || Date.parse(b.date) - Date.parse(a.date));
  return fires.slice(0, 450);
}

export async function loadAurora(): Promise<AuroraGrid> {
  const data = await fetchJson<AuroraApi>(
    "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json",
    20000,
  );
  const points = (data.coordinates ?? [])
    .filter((row) => row.length >= 3 && row[2] >= 12)
    .map((row) => ({
      lon: row[0] > 180 ? row[0] - 360 : row[0],
      lat: row[1],
      value: row[2],
    }));
  return {
    observedAt: data["Observation Time"] ?? "",
    forecastAt: data["Forecast Time"] ?? "",
    points,
  };
}

export async function loadKpIndex(): Promise<KpReading> {
  const rows = await fetchJson<KpRow[]>(
    "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json",
    14000,
  );
  const latest = [...rows].reverse().find((row) => Number.isFinite(row.Kp ?? row.kp));
  if (!latest) throw new Error("SWPC returned no Kp readings");
  const kp = Number(latest.Kp ?? latest.kp);
  return { time: latest.time_tag ?? "", kp, storm: stormLabel(kp) };
}

export async function loadAircraft(box: {
  lamin: number;
  lomin: number;
  lamax: number;
  lomax: number;
}): Promise<Aircraft[]> {
  const url =
    "https://opensky-network.org/api/states/all" +
    `?lamin=${box.lamin.toFixed(3)}&lomin=${box.lomin.toFixed(3)}` +
    `&lamax=${box.lamax.toFixed(3)}&lomax=${box.lomax.toFixed(3)}`;
  let data: OpenSkyApi;
  try {
    data = await fetchJson<OpenSkyApi>(url, 14000);
  } catch (error) {
    if (error instanceof FeedError && error.status === 429) {
      throw new FeedError("OpenSky rate-limited anonymous requests", 429);
    }
    throw error;
  }
  const aircraft: Aircraft[] = [];
  for (const state of data.states ?? []) {
    const lon = Number(state[5]);
    const lat = Number(state[6]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    const callsign = String(state[1] ?? "").trim() || String(state[0] ?? "Unknown");
    aircraft.push({
      id: String(state[0] ?? callsign),
      callsign,
      country: String(state[2] ?? "Unknown"),
      lon,
      lat,
      altitudeM: numberOrNull(state[7] ?? state[13]),
      speedMs: numberOrNull(state[9]),
      trackDeg: numberOrNull(state[10]),
      onGround: Boolean(state[8]),
    });
  }
  return aircraft;
}

export async function searchPlaces(query: string): Promise<SearchHit[]> {
  // Nominatim currently rejects this client (HTTP 403/629) and is not usable from
  // the browser without console CORS failures. Open-Meteo covers cities with CORS
  // and timezones; Wikipedia covers landmarks such as Kennedy Space Center.
  const [cities, landmarks] = await Promise.allSettled([searchCities(query), searchLandmarks(query)]);
  const hits: SearchHit[] = [];
  if (cities.status === "fulfilled") hits.push(...cities.value);
  if (landmarks.status === "fulfilled") {
    for (const hit of landmarks.value) {
      if (!hits.some((existing) => nearbyHit(existing, hit))) hits.push(hit);
    }
  }
  if (hits.length === 0 && cities.status === "rejected" && landmarks.status === "rejected") {
    throw cities.reason instanceof Error ? cities.reason : new Error("Search unavailable");
  }
  return hits.slice(0, 5);
}

async function searchCities(query: string): Promise<SearchHit[]> {
  const url =
    "https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&format=json&name=" +
    encodeURIComponent(query);
  const data = await fetchJson<OpenMeteoSearch>(url, 12000);
  const hits: SearchHit[] = [];
  for (const [index, row] of (data.results ?? []).entries()) {
    const lat = Number(row.latitude);
    const lon = Number(row.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !row.name) continue;
    hits.push({
      id: `city-${row.id ?? `${lat},${lon},${index}`}`,
      name: row.name,
      detail: [row.name, row.admin1, row.country].filter(Boolean).join(", "),
      lat,
      lon,
      south: lat - 0.18,
      north: lat + 0.18,
      west: lon - 0.22,
      east: lon + 0.22,
      timeZone: row.timezone,
    });
  }
  return hits;
}

async function searchLandmarks(query: string): Promise<SearchHit[]> {
  const url =
    "https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrlimit=5&prop=coordinates|description" +
    "&format=json&origin=*&gsrsearch=" +
    encodeURIComponent(query);
  const data = await fetchJson<WikiSearchResponse>(url, 12000);
  const hits: SearchHit[] = [];
  for (const page of Object.values(data.query?.pages ?? {})) {
    const coord = page.coordinates?.[0];
    const lat = Number(coord?.lat);
    const lon = Number(coord?.lon);
    if (!page.title || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    hits.push({
      id: `wiki-${page.pageid ?? page.title}`,
      name: page.title,
      detail: page.description ? `${page.title} · ${page.description}` : page.title,
      lat,
      lon,
      south: lat - 0.08,
      north: lat + 0.08,
      west: lon - 0.1,
      east: lon + 0.1,
    });
  }
  return hits;
}

function nearbyHit(a: SearchHit, b: SearchHit): boolean {
  return Math.abs(a.lat - b.lat) < 0.08 && Math.abs(a.lon - b.lon) < 0.08;
}

export async function lookupTimeZone(lat: number, lon: number): Promise<string> {
  try {
    const data = await fetchJson<OpenMeteoZone>(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&timezone=auto&forecast_days=1`,
      10000,
    );
    if (data.timezone) return data.timezone;
  } catch {
    // Fall through to a longitude estimate when the timezone lookup is unavailable.
  }
  const offset = Math.round(lon / 15);
  const inverted = offset === 0 ? 0 : -offset;
  return inverted === 0 ? "UTC" : `Etc/GMT${inverted > 0 ? "+" : ""}${inverted}`;
}

function stormLabel(kp: number): string {
  if (kp >= 9) return "G5 extreme storm";
  if (kp >= 8) return "G4 severe storm";
  if (kp >= 7) return "G3 strong storm";
  if (kp >= 6) return "G2 moderate storm";
  if (kp >= 5) return "G1 minor storm";
  if (kp >= 4) return "Active";
  return "Quiet";
}

export async function compositeRadar(frame: RadarFrame): Promise<HTMLCanvasElement> {
  const zoom = 3;
  const tiles = 2 ** zoom;
  const tileSize = 256;
  const canvas = document.createElement("canvas");
  canvas.width = tiles * tileSize;
  canvas.height = tiles * tileSize;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Radar canvas unavailable");

  const coords: Array<{ x: number; y: number }> = [];
  for (let x = 0; x < tiles; x += 1) {
    for (let y = 0; y < tiles; y += 1) coords.push({ x, y });
  }

  let next = 0;
  const workers = Array.from({ length: 4 }, async () => {
    while (next < coords.length) {
      const tile = coords[next];
      next += 1;
      const url = `${frame.host}${frame.path}/256/${zoom}/${tile.x}/${tile.y}/2/1_1.png`;
      try {
        const image = await loadImage(url, 12000);
        ctx.drawImage(image, tile.x * tileSize, tile.y * tileSize, tileSize, tileSize);
      } catch {
        // Leave missing tiles transparent so a partial radar still draws.
      }
    }
  });
  await Promise.all(workers);
  return canvas;
}

export function warpRadarToEquirectangular(
  mercator: HTMLCanvasElement,
  width: number,
  height: number,
): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d");
  const srcCtx = mercator.getContext("2d");
  if (!ctx || !srcCtx) return out;

  const src = srcCtx.getImageData(0, 0, mercator.width, mercator.height);
  const dest = ctx.createImageData(width, height);
  const maxLat = 85.05112878;

  for (let y = 0; y < height; y += 1) {
    const lat = 90 - (y / height) * 180;
    if (Math.abs(lat) > maxLat) continue;
    const latRad = (lat * Math.PI) / 180;
    const mercY =
      mercator.height / 2 -
      (mercator.width * Math.log(Math.tan(Math.PI / 4 + latRad / 2))) / (2 * Math.PI);
    const sy = Math.min(mercator.height - 1, Math.max(0, mercY));
    const y0 = Math.floor(sy);
    const y1 = Math.min(mercator.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < width; x += 1) {
      const sx = (x / width) * mercator.width;
      const x0 = Math.floor(sx) % mercator.width;
      const x1 = (x0 + 1) % mercator.width;
      const fx = sx - Math.floor(sx);
      const i00 = (y0 * mercator.width + x0) * 4;
      const i10 = (y0 * mercator.width + x1) * 4;
      const i01 = (y1 * mercator.width + x0) * 4;
      const i11 = (y1 * mercator.width + x1) * 4;
      const di = (y * width + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const top = src.data[i00 + c] * (1 - fx) + src.data[i10 + c] * fx;
        const bot = src.data[i01 + c] * (1 - fx) + src.data[i11 + c] * fx;
        dest.data[di + c] = top * (1 - fy) + bot * fy;
      }
    }
  }
  ctx.putImageData(dest, 0, 0);
  return out;
}

export async function loadSevereAlerts(): Promise<AlertShape[]> {
  const data = await fetchJson<NwsAlertCollection>(
    "https://api.weather.gov/alerts/active?status=actual&message_type=alert&severity=Severe,Extreme",
    16000,
    { Accept: "application/geo+json" },
  );
  const alerts: AlertShape[] = [];
  for (const feature of data.features) {
    const rings = geometryRings(feature.geometry);
    if (rings.length === 0) continue;
    alerts.push({
      id: feature.id,
      event: feature.properties.event ?? "Alert",
      headline: feature.properties.headline ?? feature.properties.event ?? "Weather alert",
      severity: feature.properties.severity ?? "Severe",
      area: feature.properties.areaDesc ?? "",
      rings,
    });
  }
  return alerts;
}

function eonetPoint(geom: EonetGeometry): LonLat | null {
  if (geom.type === "Point" && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const lon = Number(geom.coordinates[0]);
    const lat = Number(geom.coordinates[1]);
    if (Number.isFinite(lon) && Number.isFinite(lat)) return { lon, lat };
  }
  return null;
}

function geoJsonPoint(geometry: { type: string; coordinates: unknown } | undefined): LonLat | null {
  if (!geometry || geometry.type !== "Point" || !Array.isArray(geometry.coordinates)) return null;
  const lon = Number(geometry.coordinates[0]);
  const lat = Number(geometry.coordinates[1]);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  return { lon, lat };
}

function geometryRings(geometry: NwsAlertFeature["geometry"]): LonLat[][] {
  if (!geometry) return [];
  if (geometry.type === "Polygon") {
    return polygonRings(geometry.coordinates);
  }
  if (geometry.type === "MultiPolygon" && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates.flatMap((polygon) => polygonRings(polygon));
  }
  return [];
}

function polygonRings(coordinates: unknown): LonLat[][] {
  if (!Array.isArray(coordinates)) return [];
  return coordinates
    .map((ring) => {
      if (!Array.isArray(ring)) return [];
      return ring
        .map((pair) => {
          if (!Array.isArray(pair) || pair.length < 2) return null;
          const lon = Number(pair[0]);
          const lat = Number(pair[1]);
          if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
          return { lon, lat };
        })
        .filter((point): point is LonLat => point !== null);
    })
    .filter((ring) => ring.length >= 3);
}

function classifyWind(windKt: number | null): string {
  if (windKt == null) return "Tropical cyclone";
  if (windKt >= 137) return "Category 5 hurricane";
  if (windKt >= 113) return "Category 4 hurricane";
  if (windKt >= 96) return "Category 3 hurricane";
  if (windKt >= 83) return "Category 2 hurricane";
  if (windKt >= 64) return "Category 1 hurricane";
  if (windKt >= 34) return "Tropical storm";
  return "Tropical depression";
}

function basinFromPoint(point: LonLat | undefined): string {
  if (!point) return "Unknown basin";
  if (point.lat < 0 && point.lon < 160 && point.lon > 20) return "South Indian / Australia";
  if (point.lat < 0) return "South Pacific / South Atlantic";
  if (point.lon >= -100 && point.lon <= -20) return "Atlantic";
  if (point.lon > -180 && point.lon < -100) return "East / Central Pacific";
  if (point.lon >= 100) return "West Pacific";
  return "North Indian";
}

function similarStorm(a: StormTrack, b: StormTrack): boolean {
  const pa = a.points.at(-1);
  const pb = b.points.at(-1);
  if (!pa || !pb) return a.name === b.name;
  return Math.abs(pa.lat - pb.lat) < 1.5 && Math.abs(pa.lon - pb.lon) < 1.5;
}

function numberOrNull(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
