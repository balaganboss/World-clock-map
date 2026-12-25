import {
  DETAIL_ZOOM,
  expandSpan,
  spanContains,
  type Camera,
  type VisibleSpan,
} from "./camera";
import { loadImage } from "./feeds";
import type { MapBox } from "./projection";

export const ESRI_IMAGERY =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
export const ESRI_BOUNDARIES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";
export const ESRI_TRANSPORT =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}";
export const GIBS_CITY_LIGHTS =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg";
export const GIBS_TRUE_COLOR =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA21_CorrectedReflectance_TrueColor/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg";
export const GIBS_GOES_EAST_IR =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GOES-East_ABI_Band13_Clean_Infrared/default/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png";
export const GIBS_GOES_WEST_IR =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GOES-West_ABI_Band13_Clean_Infrared/default/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png";
export const GIBS_HIMAWARI_IR =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/Himawari_AHI_Band13_Clean_Infrared/default/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png";

export const IMAGERY_MAX_ZOOM = 18;
export const BORDER_MAX_ZOOM = 16;
export const TRANSPORT_MAX_ZOOM = 18;
export const CLOUD_MAX_ZOOM = 7;
export const IR_MAX_ZOOM = 6;

const MAX_MERCATOR_LAT = 85.05112878;
const TILE_CACHE_LIMIT = 360;
const TILE_LOAD_CONCURRENCY = 8;
export const IMAGERY_TILE_BUDGET = 200;
export const BORDER_TILE_BUDGET = 160;
export const TRANSPORT_TILE_BUDGET = 140;
export const LIGHTS_TILE_BUDGET = 160;
export const RADAR_TILE_BUDGET = 96;
export const CLOUD_TILE_BUDGET = 80;
const MOSAIC_PAD = 0.28;

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

export interface MosaicSnapshot {
  canvas: HTMLCanvasElement;
  span: VisibleSpan;
  tileZ: number;
}

interface CachedTile {
  image: HTMLImageElement;
  usedAt: number;
}

export class TileCache {
  private readonly tiles = new Map<string, CachedTile>();
  private readonly inflight = new Map<string, Promise<HTMLImageElement | null>>();
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  private readonly concurrency: number;

  private readonly limit: number;

  constructor(concurrency = TILE_LOAD_CONCURRENCY, limit = TILE_CACHE_LIMIT) {
    this.concurrency = concurrency;
    this.limit = limit;
  }

  get(url: string): HTMLImageElement | null {
    const hit = this.tiles.get(url);
    if (!hit) return null;
    hit.usedAt = Date.now();
    return hit.image;
  }

  async load(url: string): Promise<HTMLImageElement | null> {
    const cached = this.get(url);
    if (cached) return cached;
    const pending = this.inflight.get(url);
    if (pending) return pending;
    const job = this.loadFresh(url).finally(() => {
      this.inflight.delete(url);
    });
    this.inflight.set(url, job);
    return job;
  }

  private async loadFresh(url: string): Promise<HTMLImageElement | null> {
    await this.acquire();
    try {
      const image = await loadImage(url, 14000);
      this.tiles.set(url, { image, usedAt: Date.now() });
      this.evict();
      return image;
    } catch {
      return null;
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.concurrency) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waiting.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiting.shift();
    if (next) next();
  }

  private evict(): void {
    if (this.tiles.size <= this.limit) return;
    const ranked = [...this.tiles.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt);
    for (const [url] of ranked.slice(0, this.tiles.size - this.limit)) {
      this.tiles.delete(url);
    }
  }
}

export class TileMosaic {
  private front = document.createElement("canvas");
  span: VisibleSpan | null = null;
  tileZ = 0;
  ready = false;
  private generation = 0;

  get canvas(): HTMLCanvasElement {
    return this.front;
  }

  covers(span: VisibleSpan, tileZ: number): boolean {
    return this.ready && this.span !== null && this.tileZ === tileZ && spanContains(this.span, span);
  }

  async rebuild(
    cache: TileCache,
    urlFor: (tile: TileCoord) => string,
    span: VisibleSpan,
    tileZ: number,
    tileSize: number,
    pixelBudget: number,
    smooth: boolean,
    maxTiles: number,
  ): Promise<boolean> {
    const generation = ++this.generation;
    const padded = expandSpan(span, MOSAIC_PAD);
    const zoom = fitTileZoom(span, tileZ, maxTiles);
    const tiles = visibleTiles(padded, zoom);
    const loaded = await Promise.all(
      tiles.map(async (tile) => ({ tile, image: await cache.load(urlFor(tile)) })),
    );
    if (generation !== this.generation) return false;

    const lonPixelsPerDegree = Math.max(2, (pixelBudget * 1.25) / Math.max(span.lonSpan, 1e-6));
    const latPixelsPerDegree = Math.max(2, (pixelBudget * 1.25) / Math.max(span.latSpan, 1e-6));
    const width = Math.max(2, Math.min(4096, Math.round(padded.lonSpan * lonPixelsPerDegree)));
    const height = Math.max(2, Math.min(4096, Math.round(padded.latSpan * latPixelsPerDegree)));
    const next = document.createElement("canvas");
    next.width = width;
    next.height = height;
    const ctx = next.getContext("2d");
    if (!ctx) return false;
    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = smooth;
    ctx.imageSmoothingQuality = "high";

    let drawn = 0;
    for (const item of loaded) {
      if (!item.image) continue;
      drawWarpedTile(ctx, item.image, item.tile, tileSize, padded, {
        x: 0,
        y: 0,
        width,
        height,
      });
      drawn += 1;
    }
    if (generation !== this.generation) return false;
    if (drawn === 0) return false;

    this.front = next;
    this.span = padded;
    this.tileZ = zoom;
    this.ready = true;
    return true;
  }
}

export function tileUrl(template: string, tile: TileCoord): string {
  return template.replace("{z}", String(tile.z)).replace("{y}", String(tile.y)).replace("{x}", String(tile.x));
}

export function imageryTileZoom(camera: Camera, box: MapBox, dpr: number, maxZoom: number): number {
  if (camera.zoom < DETAIL_ZOOM) return 0;
  return viewTileZoom(camera, box, dpr, maxZoom, 256);
}

export function labelTileZoom(camera: Camera, box: MapBox, dpr: number, maxZoom: number): number {
  if (camera.zoom <= 1.08) return 0;
  if (camera.zoom < 1.8) return Math.min(3, maxZoom);
  return viewTileZoom(camera, box, dpr, maxZoom, 256);
}

export function lightsTileZoom(camera: Camera, box: MapBox, dpr: number, maxZoom: number): number {
  if (camera.zoom < DETAIL_ZOOM) return 0;
  return viewTileZoom(camera, box, dpr, maxZoom, 256);
}

export function radarTileZoom(camera: Camera, box: MapBox, dpr: number): { z: number; size: number } {
  const size = 256;
  if (camera.zoom <= 1.08) return { z: 2, size };
  const z = viewTileZoom(camera, box, dpr, 7, size);
  return { z: Math.max(2, Math.min(7, z)), size };
}

export function cloudTileZoom(camera: Camera, box: MapBox, dpr: number, maxZoom: number): number {
  if (camera.zoom <= 1.08) return Math.min(3, maxZoom);
  return viewTileZoom(camera, box, dpr, maxZoom, 256);
}

export function transportTileZoom(camera: Camera, box: MapBox, dpr: number, maxZoom: number): number {
  const z = viewTileZoom(camera, box, dpr, maxZoom, 256);
  return z >= 11 ? z : 0;
}

export function viewTileZoom(
  camera: Camera,
  box: MapBox,
  dpr: number,
  maxZoom: number,
  tileSize: number,
): number {
  const lonSpan = camera.zoom <= 1 ? 360 : Math.min(360, 360 / camera.zoom);
  const pixelsPerDegree = (box.width * dpr) / Math.max(lonSpan, 0.0001);
  const worldPixels = pixelsPerDegree * 360;
  const zoom = Math.ceil(Math.log2(Math.max(1, worldPixels / tileSize)));
  return Math.max(1, Math.min(maxZoom, zoom));
}

export function fitTileZoom(span: VisibleSpan, z: number, maxTiles: number): number {
  if (z <= 0) return 0;
  const padded = expandSpan(span, MOSAIC_PAD);
  let zoom = z;
  while (zoom > 1 && visibleTiles(padded, zoom).length > maxTiles) {
    zoom -= 1;
  }
  return zoom;
}

export function visibleTiles(span: VisibleSpan, z: number): TileCoord[] {
  const n = 2 ** z;
  const latTop = Math.min(MAX_MERCATOR_LAT, span.latTop);
  const latBottom = Math.max(-MAX_MERCATOR_LAT, span.latBottom);
  const x0 = clampTile(Math.floor(((span.lonLeft + 180) / 360) * n), n);
  const x1 = clampTile(Math.floor(((span.lonRight + 180 - 1e-9) / 360) * n), n);
  const y0 = clampTile(Math.floor(latToMercatorY(latTop) * n), n);
  const y1 = clampTile(Math.floor(latToMercatorY(latBottom) * n), n);
  const tiles: TileCoord[] = [];
  for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x += 1) {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y += 1) {
      tiles.push({ z, x, y });
    }
  }
  return tiles;
}

export function drawMosaicCrop(
  ctx: CanvasRenderingContext2D,
  mosaic: TileMosaic,
  viewSpan: VisibleSpan,
  dest: MapBox,
): void {
  if (!mosaic.ready || !mosaic.span) return;
  const mosaicSpan = mosaic.span;
  const lonLeft = Math.max(viewSpan.lonLeft, mosaicSpan.lonLeft);
  const lonRight = Math.min(viewSpan.lonRight, mosaicSpan.lonRight);
  const latTop = Math.min(viewSpan.latTop, mosaicSpan.latTop);
  const latBottom = Math.max(viewSpan.latBottom, mosaicSpan.latBottom);
  if (lonRight - lonLeft <= 0.0001 || latTop - latBottom <= 0.0001) return;

  const sx = ((lonLeft - mosaicSpan.lonLeft) / mosaicSpan.lonSpan) * mosaic.canvas.width;
  const sy = ((mosaicSpan.latTop - latTop) / mosaicSpan.latSpan) * mosaic.canvas.height;
  const sw = ((lonRight - lonLeft) / mosaicSpan.lonSpan) * mosaic.canvas.width;
  const sh = ((latTop - latBottom) / mosaicSpan.latSpan) * mosaic.canvas.height;
  const dx = dest.x + ((lonLeft - viewSpan.lonLeft) / viewSpan.lonSpan) * dest.width;
  const dy = dest.y + ((viewSpan.latTop - latTop) / viewSpan.latSpan) * dest.height;
  const dw = ((lonRight - lonLeft) / viewSpan.lonSpan) * dest.width;
  const dh = ((latTop - latBottom) / viewSpan.latSpan) * dest.height;
  ctx.drawImage(mosaic.canvas, sx, sy, sw, sh, dx, dy, dw, dh);
}

export function drawWarpedTile(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  tile: TileCoord,
  tileSize: number,
  span: VisibleSpan,
  dest: { x: number; y: number; width: number; height: number },
): void {
  const n = 2 ** tile.z;
  const lonLeft = (tile.x / n) * 360 - 180;
  const lonRight = ((tile.x + 1) / n) * 360 - 180;
  const latTop = mercatorYToLat(tile.y / n);
  const latBottom = mercatorYToLat((tile.y + 1) / n);
  const x0 = dest.x + ((lonLeft - span.lonLeft) / span.lonSpan) * dest.width;
  const x1 = dest.x + ((lonRight - span.lonLeft) / span.lonSpan) * dest.width;
  const y0 = dest.y + ((span.latTop - latTop) / span.latSpan) * dest.height;
  const y1 = dest.y + ((span.latTop - latBottom) / span.latSpan) * dest.height;
  const drawW = x1 - x0;
  if (drawW <= 0.2 || y1 <= y0) return;

  const overlap = 0.85;
  const drawX = x0 - overlap;
  const drawWidth = drawW + overlap * 2;
  const rowStart = Math.max(Math.floor(dest.y), Math.floor(y0 - overlap));
  const rowEnd = Math.min(Math.ceil(dest.y + dest.height), Math.ceil(y1 + overlap));
  for (let y = rowStart; y < rowEnd; y += 1) {
    const lat = span.latTop - ((y + 0.5 - dest.y) / dest.height) * span.latSpan;
    if (lat > latTop + 0.02 || lat < latBottom - 0.02) continue;
    const srcY = (latToMercatorY(lat) * n - tile.y) * tileSize;
    if (srcY < -1 || srcY > tileSize + 1) continue;
    const sampleY = Math.min(tileSize - 1, Math.max(0, srcY));
    ctx.drawImage(image, 0, sampleY, tileSize, 1, drawX, y, drawWidth, 1.2);
  }
}

export function latToMercatorY(lat: number): number {
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / Math.PI) / 2;
}

export function mercatorYToLat(y: number): number {
  const n = Math.PI - 2 * Math.PI * y;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

function clampTile(value: number, n: number): number {
  return Math.max(0, Math.min(n - 1, value));
}
