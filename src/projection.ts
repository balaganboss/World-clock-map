import { MIN_ZOOM, clamp, visibleSpan, type Camera } from "./camera";
import type { LonLat } from "./types";
import { wrapLon } from "./solar";

export interface ViewSize {
  width: number;
  height: number;
}

export interface MapBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const FILL_ZOOM = 1.38;

/** 1x keeps a true 2:1 world; zooming expands the map to fill the viewport. */
export function mapBoxForView(
  view: ViewSize,
  camera: Camera = { zoom: 1, centerLon: 0, centerLat: 0 },
): MapBox {
  const overview = fitTwoToOne(view);
  if (camera.zoom <= MIN_ZOOM + 1e-6) return overview;
  const filled = filledViewportBox(view, camera);
  const t = smoothstep(MIN_ZOOM, FILL_ZOOM, camera.zoom);
  return {
    x: lerp(overview.x, filled.x, t),
    y: lerp(overview.y, filled.y, t),
    width: lerp(overview.width, filled.width, t),
    height: lerp(overview.height, filled.height, t),
  };
}

export function project(
  lon: number,
  lat: number,
  view: ViewSize,
  box = mapBoxForView(view),
  camera: Camera = { zoom: 1, centerLon: 0, centerLat: 0 },
): { x: number; y: number } {
  const span = visibleSpan(camera, box);
  return {
    x: box.x + ((wrapLon(lon) - span.lonLeft) / span.lonSpan) * box.width,
    y: box.y + ((span.latTop - lat) / span.latSpan) * box.height,
  };
}

export function unproject(
  x: number,
  y: number,
  view: ViewSize,
  box = mapBoxForView(view),
  camera: Camera = { zoom: 1, centerLon: 0, centerLat: 0 },
): LonLat {
  const span = visibleSpan(camera, box);
  return {
    lon: span.lonLeft + ((x - box.x) / box.width) * span.lonSpan,
    lat: span.latTop - ((y - box.y) / box.height) * span.latSpan,
  };
}

/** Split a lon/lat path wherever it crosses the antimeridian. */
export function splitAntimeridian(points: LonLat[]): LonLat[][] {
  if (points.length === 0) return [];
  const parts: LonLat[][] = [];
  let current: LonLat[] = [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const next = points[i];
    if (Math.abs(next.lon - prev.lon) > 180) {
      parts.push(current);
      current = [next];
    } else {
      current.push(next);
    }
  }
  parts.push(current);
  return parts.filter((part) => part.length > 0);
}

export function haversineKm(a: LonLat, b: LonLat): number {
  const r = 6371;
  const dLat = (b.lat - a.lat) * (Math.PI / 180);
  const dLon = (b.lon - a.lon) * (Math.PI / 180);
  const lat1 = a.lat * (Math.PI / 180);
  const lat2 = b.lat * (Math.PI / 180);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function sourceRectForImage(
  imageWidth: number,
  imageHeight: number,
  camera: Camera,
  box: MapBox,
): { sx: number; sy: number; sw: number; sh: number } {
  const span = visibleSpan(camera, box);
  return sourceRectForSpan(imageWidth, imageHeight, span);
}

export function sourceRectForSpan(
  imageWidth: number,
  imageHeight: number,
  span: { lonLeft: number; latTop: number; lonSpan: number; latSpan: number },
): { sx: number; sy: number; sw: number; sh: number } {
  return {
    sx: ((span.lonLeft + 180) / 360) * imageWidth,
    sy: ((90 - span.latTop) / 180) * imageHeight,
    sw: (span.lonSpan / 360) * imageWidth,
    sh: (span.latSpan / 180) * imageHeight,
  };
}

function fitTwoToOne(view: ViewSize): MapBox {
  const viewAspect = view.width / Math.max(1, view.height);
  if (viewAspect > 2) {
    const height = view.height;
    const width = height * 2;
    return { x: (view.width - width) / 2, y: 0, width, height };
  }
  const width = view.width;
  const height = width / 2;
  return {
    x: 0,
    y: (view.height - height) / 2,
    width,
    height,
  };
}

function filledViewportBox(view: ViewSize, camera: Camera): MapBox {
  const lonSpan = Math.min(360, 360 / camera.zoom);
  const aspect = view.height / Math.max(1, view.width);
  const latSpan = lonSpan * aspect;
  if (latSpan <= 180) {
    return { x: 0, y: 0, width: view.width, height: view.height };
  }
  const height = Math.min(view.height, view.width * (180 / lonSpan));
  return {
    x: 0,
    y: (view.height - height) / 2,
    width: view.width,
    height,
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
