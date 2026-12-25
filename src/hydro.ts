import { fetchJson } from "./feeds";
import type { FloodCategory, HydroMap, HydroPath, LonLat, RiverGauge } from "./types";

const RIVERS_URL =
  "https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_50m_rivers_lake_centerlines.geojson";
const LAKES_URL =
  "https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_50m_lakes.geojson";
const GAUGE_QUERY =
  "https://mapservices.weather.noaa.gov/eventdriven/rest/services/water/riv_gauges/MapServer/0/query";

interface GeoFeature {
  properties?: { min_zoom?: number; scalerank?: number };
  geometry?: { type?: string; coordinates?: unknown };
}

interface GeoCollection {
  features?: GeoFeature[];
}

interface GaugeFeature {
  properties?: {
    gaugelid?: string;
    status?: string;
    location?: string;
    waterbody?: string;
    state?: string;
    obstime?: string;
    url?: string;
    observed?: string;
    units?: string;
    secvalue?: string;
    secunit?: string;
    latitude?: number;
    longitude?: number;
  };
  geometry?: { coordinates?: number[] };
}

interface GaugeCollection {
  features?: GaugeFeature[];
}

export async function loadHydroMap(): Promise<HydroMap> {
  const [rivers, lakes] = await Promise.all([
    fetchJson<GeoCollection>(RIVERS_URL, 20000),
    fetchJson<GeoCollection>(LAKES_URL, 20000),
  ]);
  return {
    rivers: flattenFeatures(rivers.features ?? [], false),
    lakes: flattenFeatures(lakes.features ?? [], true),
  };
}

export async function loadFloodGauges(): Promise<RiverGauge[]> {
  const where = encodeURIComponent("status IN ('action','minor','moderate','major')");
  return queryGauges(`${GAUGE_QUERY}?where=${where}&${gaugeFields()}`);
}

export async function loadLocalGauges(box: {
  west: number;
  south: number;
  east: number;
  north: number;
}): Promise<RiverGauge[]> {
  const geometry = `${box.west},${box.south},${box.east},${box.north}`;
  const where = encodeURIComponent("status = 'no_flooding'");
  const url =
    `${GAUGE_QUERY}?where=${where}&geometry=${encodeURIComponent(geometry)}` +
    "&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&" +
    gaugeFields();
  return queryGauges(url);
}

export function floodLabel(status: FloodCategory): string {
  if (status === "action") return "Action stage";
  if (status === "minor") return "Minor flood";
  if (status === "moderate") return "Moderate flood";
  if (status === "major") return "Major flood";
  return "Normal stage";
}

async function queryGauges(url: string): Promise<RiverGauge[]> {
  const data = await fetchJson<GaugeCollection>(url, 20000);
  const gauges: RiverGauge[] = [];
  for (const feature of data.features ?? []) {
    const props = feature.properties ?? {};
    const lon = Number(props.longitude ?? feature.geometry?.coordinates?.[0]);
    const lat = Number(props.latitude ?? feature.geometry?.coordinates?.[1]);
    const status = normalizeStatus(props.status);
    if (!props.gaugelid || !status || !Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    gauges.push({
      id: props.gaugelid,
      name: props.location || props.gaugelid,
      river: props.waterbody || props.location || "River gauge",
      location: props.location || "",
      state: props.state || "",
      status,
      stage: numberOrNull(props.observed),
      stageUnit: props.units || "ft",
      flow: numberOrNull(props.secvalue),
      flowUnit: props.secunit || "cfs",
      observedAt: props.obstime || "",
      url: props.url || `https://water.noaa.gov/gauges/${props.gaugelid.toLowerCase()}`,
      lon,
      lat,
    });
  }
  return gauges;
}

function gaugeFields(): string {
  return (
    "outFields=gaugelid,status,location,waterbody,state,obstime,url,observed,units,secvalue,secunit,latitude,longitude" +
    "&returnGeometry=true&outSR=4326&f=geojson"
  );
}

function normalizeStatus(status: string | undefined): FloodCategory | null {
  if (status === "action" || status === "minor" || status === "moderate" || status === "major") return status;
  if (status === "no_flooding") return "normal";
  return null;
}

function flattenFeatures(features: GeoFeature[], closed: boolean): HydroPath[] {
  const paths: HydroPath[] = [];
  for (const feature of features) {
    const minZoom = Number(feature.properties?.min_zoom ?? feature.properties?.scalerank ?? 3);
    for (const line of geometryLines(feature.geometry, closed)) {
      if (line.length >= 2) paths.push({ minZoom: Number.isFinite(minZoom) ? minZoom : 3, points: line });
    }
  }
  return paths;
}

function geometryLines(geometry: GeoFeature["geometry"], closed: boolean): LonLat[][] {
  if (!geometry?.type || geometry.coordinates == null) return [];
  if (geometry.type === "LineString") return [asLine(geometry.coordinates)];
  if (geometry.type === "MultiLineString" && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates.map((line) => asLine(line));
  }
  if (geometry.type === "Polygon" && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates.slice(0, 1).map((ring) => asLine(ring));
  }
  if (geometry.type === "MultiPolygon" && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates.flatMap((polygon) =>
      Array.isArray(polygon) ? polygon.slice(0, 1).map((ring) => asLine(ring)) : [],
    );
  }
  void closed;
  return [];
}

function asLine(coordinates: unknown): LonLat[] {
  if (!Array.isArray(coordinates)) return [];
  const points: LonLat[] = [];
  for (const pair of coordinates) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const lon = Number(pair[0]);
    const lat = Number(pair[1]);
    if (Number.isFinite(lon) && Number.isFinite(lat)) points.push({ lon, lat });
  }
  return points;
}

function numberOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
