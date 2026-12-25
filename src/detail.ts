import { DETAIL_ZOOM, type Camera, type VisibleSpan } from "./camera";
import type { MapBox } from "./projection";
import {
  BORDER_MAX_ZOOM,
  BORDER_TILE_BUDGET,
  CLOUD_MAX_ZOOM,
  CLOUD_TILE_BUDGET,
  ESRI_BOUNDARIES,
  ESRI_IMAGERY,
  ESRI_TRANSPORT,
  GIBS_CITY_LIGHTS,
  GIBS_GOES_EAST_IR,
  GIBS_GOES_WEST_IR,
  GIBS_HIMAWARI_IR,
  GIBS_TRUE_COLOR,
  IMAGERY_MAX_ZOOM,
  IMAGERY_TILE_BUDGET,
  IR_MAX_ZOOM,
  LIGHTS_TILE_BUDGET,
  RADAR_TILE_BUDGET,
  TRANSPORT_MAX_ZOOM,
  TRANSPORT_TILE_BUDGET,
  TileCache,
  TileMosaic,
  cloudTileZoom,
  fitTileZoom,
  imageryTileZoom,
  labelTileZoom,
  lightsTileZoom,
  radarTileZoom,
  tileUrl,
  transportTileZoom,
  visibleTiles,
  type TileCoord,
} from "./tiles";
import type { RadarFrame } from "./types";

export interface DetailState {
  imagery: TileMosaic;
  borders: TileMosaic;
  transport: TileMosaic;
  lights: TileMosaic;
  radar: TileMosaic;
  clouds: TileMosaic;
  goesEast: TileMosaic;
  goesWest: TileMosaic;
  himawari: TileMosaic;
  imageryOn: boolean;
  bordersOn: boolean;
  lightsOn: boolean;
  radarOn: boolean;
  cloudsOn: boolean;
}

export class DetailLayers {
  readonly imagery = new TileMosaic();
  readonly borders = new TileMosaic();
  readonly transport = new TileMosaic();
  readonly lights = new TileMosaic();
  readonly radar = new TileMosaic();
  readonly clouds = new TileMosaic();
  readonly goesEast = new TileMosaic();
  readonly goesWest = new TileMosaic();
  readonly himawari = new TileMosaic();
  private readonly imageryCache = new TileCache(8, 720);
  private readonly borderCache = new TileCache();
  private readonly transportCache = new TileCache();
  private readonly lightsCache = new TileCache();
  private readonly radarCache = new TileCache(4, 1800);
  private readonly cloudCache = new TileCache(6, 640);
  private timer = 0;
  private radarFrames: RadarFrame[] = [];
  private radarIndex = 0;
  private lastKey = "";
  private imageryEnabled = true;
  private bordersEnabled = true;
  private lightsEnabled = true;
  private radarEnabled = true;
  private cloudsEnabled = true;
  private lastSpan: VisibleSpan | null = null;
  private lastRadarZ = 0;
  private lastRadarSize = 256;
  private lastBudget = 1024;

  setRadarFrames(frames: RadarFrame[]): void {
    const latest = frames.at(-1)?.path ?? "";
    const previous = this.radarFrames.at(-1)?.path ?? "";
    this.radarFrames = frames;
    if (this.radarIndex >= frames.length) this.radarIndex = Math.max(0, frames.length - 1);
    if (latest !== previous) {
      this.radarIndex = Math.max(0, frames.length - 1);
      this.radar.ready = false;
      this.lastKey = "";
    }
  }

  setRadarIndex(index: number): void {
    if (this.radarFrames.length === 0) return;
    const next = ((index % this.radarFrames.length) + this.radarFrames.length) % this.radarFrames.length;
    if (next === this.radarIndex) return;
    this.radarIndex = next;
    this.lastKey = "";
  }

  currentRadarFrame(): RadarFrame | null {
    return this.radarFrames[this.radarIndex] ?? null;
  }

  radarFrameCount(): number {
    return this.radarFrames.length;
  }

  radarFrameIndex(): number {
    return this.radarIndex;
  }

  setEnabled(options: {
    imagery?: boolean;
    borders?: boolean;
    lights?: boolean;
    radar?: boolean;
    clouds?: boolean;
  }): void {
    if (options.imagery !== undefined) this.imageryEnabled = options.imagery;
    if (options.borders !== undefined) this.bordersEnabled = options.borders;
    if (options.lights !== undefined) this.lightsEnabled = options.lights;
    if (options.radar !== undefined) this.radarEnabled = options.radar;
    if (options.clouds !== undefined) this.cloudsEnabled = options.clouds;
    this.lastKey = "";
  }

  schedule(camera: Camera, box: MapBox, span: VisibleSpan, dpr: number, onUpdate: () => void): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      void this.refresh(camera, box, span, dpr, onUpdate);
    }, 280);
  }

  snapshot(): DetailState {
    return {
      imagery: this.imagery,
      borders: this.borders,
      transport: this.transport,
      lights: this.lights,
      radar: this.radar,
      clouds: this.clouds,
      goesEast: this.goesEast,
      goesWest: this.goesWest,
      himawari: this.himawari,
      imageryOn: this.imageryEnabled,
      bordersOn: this.bordersEnabled,
      lightsOn: this.lightsEnabled,
      radarOn: this.radarEnabled,
      cloudsOn: this.cloudsEnabled,
    };
  }

  async refreshRadarFrame(onUpdate: () => void): Promise<void> {
    const radarFrame = this.currentRadarFrame();
    if (!this.radarEnabled || !radarFrame || !this.lastSpan || this.lastRadarZ <= 0) return;
    const budget = this.lastBudget;
    const ok = await this.radar.rebuild(
      this.radarCache,
      (tile: TileCoord) =>
        `${radarFrame.host}${radarFrame.path}/${this.lastRadarSize}/${tile.z}/${tile.x}/${tile.y}/2/1_1.png`,
      this.lastSpan,
      this.lastRadarZ,
      this.lastRadarSize,
      budget,
      true,
      RADAR_TILE_BUDGET,
    );
    if (ok) this.radarPath = radarFrame.path;
    onUpdate();
    this.prefetchNextRadar();
  }

  prefetchNextRadar(): void {
    const frame = this.radarFrames[(this.radarIndex + 1) % Math.max(1, this.radarFrames.length)];
    if (!frame || !this.lastSpan || this.lastRadarZ <= 0 || !this.radarEnabled) return;
    const tiles = visibleTiles(this.lastSpan, this.lastRadarZ).slice(0, RADAR_TILE_BUDGET);
    for (const tile of tiles) {
      const url = `${frame.host}${frame.path}/${this.lastRadarSize}/${tile.z}/${tile.x}/${tile.y}/2/1_1.png`;
      void this.radarCache.load(url);
    }
  }

  private async refresh(
    camera: Camera,
    box: MapBox,
    span: VisibleSpan,
    dpr: number,
    onUpdate: () => void,
  ): Promise<void> {
    this.lastSpan = span;
    const imageryZ = this.imageryEnabled
      ? fitTileZoom(span, imageryTileZoom(camera, box, dpr, IMAGERY_MAX_ZOOM), IMAGERY_TILE_BUDGET)
      : 0;
    const bordersZ = this.bordersEnabled
      ? fitTileZoom(span, labelTileZoom(camera, box, dpr, BORDER_MAX_ZOOM), BORDER_TILE_BUDGET)
      : 0;
    const transportZ = this.bordersEnabled
      ? fitTileZoom(span, transportTileZoom(camera, box, dpr, TRANSPORT_MAX_ZOOM), TRANSPORT_TILE_BUDGET)
      : 0;
    const lightsZ = this.lightsEnabled
      ? fitTileZoom(span, lightsTileZoom(camera, box, dpr, 8), LIGHTS_TILE_BUDGET)
      : 0;
    const radarFrame = this.currentRadarFrame();
    const radarSpec = this.radarEnabled && radarFrame ? radarTileZoom(camera, box, dpr) : { z: 0, size: 256 };
    const radarZ = radarSpec.z > 0 ? fitTileZoom(span, radarSpec.z, RADAR_TILE_BUDGET) : 0;
    this.lastRadarZ = radarZ;
    this.lastRadarSize = radarSpec.size;
    const cloudZ = this.cloudsEnabled
      ? fitTileZoom(span, cloudTileZoom(camera, box, dpr, CLOUD_MAX_ZOOM), CLOUD_TILE_BUDGET)
      : 0;
    const irZ = this.cloudsEnabled
      ? fitTileZoom(span, cloudTileZoom(camera, box, dpr, IR_MAX_ZOOM), CLOUD_TILE_BUDGET)
      : 0;
    const key = [
      camera.zoom.toFixed(3),
      span.lonLeft.toFixed(2),
      span.latTop.toFixed(2),
      span.lonSpan.toFixed(2),
      imageryZ,
      bordersZ,
      transportZ,
      lightsZ,
      radarZ,
      radarSpec.size,
      radarFrame?.path ?? "",
      cloudZ,
      irZ,
      box.width.toFixed(0),
      dpr,
    ].join("|");
    if (key === this.lastKey) return;
    this.lastKey = key;

    const budget = Math.max(box.width, box.height) * dpr;
    this.lastBudget = budget;
    const jobs: Promise<boolean>[] = [];

    if (imageryZ > 0 && camera.zoom >= DETAIL_ZOOM) {
      if (!this.imagery.covers(span, imageryZ)) {
        jobs.push(
          this.imagery.rebuild(
            this.imageryCache,
            (tile) => tileUrl(ESRI_IMAGERY, tile),
            span,
            imageryZ,
            256,
            budget,
            true,
            IMAGERY_TILE_BUDGET,
          ),
        );
      }
    } else {
      this.imagery.ready = false;
    }

    if (bordersZ > 0) {
      if (!this.borders.covers(span, bordersZ)) {
        jobs.push(
          this.borders.rebuild(
            this.borderCache,
            (tile) => tileUrl(ESRI_BOUNDARIES, tile),
            span,
            bordersZ,
            256,
            budget,
            false,
            BORDER_TILE_BUDGET,
          ),
        );
      }
    } else {
      this.borders.ready = false;
    }

    if (transportZ > 0) {
      if (!this.transport.covers(span, transportZ)) {
        jobs.push(
          this.transport.rebuild(
            this.transportCache,
            (tile) => tileUrl(ESRI_TRANSPORT, tile),
            span,
            transportZ,
            256,
            budget,
            false,
            TRANSPORT_TILE_BUDGET,
          ),
        );
      }
    } else {
      this.transport.ready = false;
    }

    if (lightsZ > 0 && camera.zoom >= DETAIL_ZOOM) {
      if (!this.lights.covers(span, lightsZ)) {
        jobs.push(
          this.lights.rebuild(
            this.lightsCache,
            (tile) => tileUrl(GIBS_CITY_LIGHTS, tile),
            span,
            lightsZ,
            256,
            budget,
            true,
            LIGHTS_TILE_BUDGET,
          ),
        );
      }
    } else {
      this.lights.ready = false;
    }

    if (radarZ > 0 && radarFrame) {
      if (!this.radar.covers(span, radarZ) || this.radarFramePath() !== radarFrame.path) {
        jobs.push(
          this.radar.rebuild(
            this.radarCache,
            (tile: TileCoord) =>
              `${radarFrame.host}${radarFrame.path}/${radarSpec.size}/${tile.z}/${tile.x}/${tile.y}/2/1_1.png`,
            span,
            radarZ,
            radarSpec.size,
            budget,
            true,
            RADAR_TILE_BUDGET,
          ).then((ok) => {
            if (ok) this.radarPath = radarFrame.path;
            return ok;
          }),
        );
      }
    } else {
      this.radar.ready = false;
    }

    if (cloudZ > 0) {
      jobs.push(this.refreshCloudMosaic(this.clouds, GIBS_TRUE_COLOR, span, cloudZ, budget, "truecolor"));
      jobs.push(this.refreshCloudMosaic(this.goesEast, GIBS_GOES_EAST_IR, span, irZ, budget, "infrared"));
      jobs.push(this.refreshCloudMosaic(this.goesWest, GIBS_GOES_WEST_IR, span, irZ, budget, "infrared"));
      jobs.push(this.refreshCloudMosaic(this.himawari, GIBS_HIMAWARI_IR, span, irZ, budget, "infrared"));
    } else {
      this.clouds.ready = false;
      this.goesEast.ready = false;
      this.goesWest.ready = false;
      this.himawari.ready = false;
    }

    if (jobs.length === 0) return;
    const results = await Promise.all(jobs);
    if (results.some((ok) => !ok)) this.lastKey = "";
    onUpdate();
    this.prefetchNextRadar();
  }

  private radarPath = "";

  private radarFramePath(): string {
    return this.radarPath;
  }

  private refreshCloudMosaic(
    mosaic: TileMosaic,
    template: string,
    span: VisibleSpan,
    tileZ: number,
    budget: number,
    kind: "truecolor" | "infrared",
  ): Promise<boolean> {
    if (tileZ <= 0) {
      mosaic.ready = false;
      return Promise.resolve(true);
    }
    if (mosaic.covers(span, tileZ)) return Promise.resolve(true);
    return mosaic
      .rebuild(
        this.cloudCache,
        (tile) => tileUrl(template, tile),
        span,
        tileZ,
        256,
        budget,
        true,
        CLOUD_TILE_BUDGET,
      )
      .then((ok) => {
        if (ok) paintCloudOverlay(mosaic.canvas, kind);
        return ok;
      });
  }
}

function paintCloudOverlay(canvas: HTMLCanvasElement, kind: "truecolor" | "infrared"): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a < 8) continue;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (kind === "truecolor") {
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const cloud = luma > 168 && max - min < 48 && !(r < 18 && g < 18 && b < 18);
      if (!cloud) {
        data[i + 3] = 0;
        continue;
      }
      data[i] = 236;
      data[i + 1] = 242;
      data[i + 2] = 248;
      data[i + 3] = Math.min(190, Math.round((luma - 150) * 2.2));
    } else {
      if (luma < 92) {
        data[i + 3] = 0;
        continue;
      }
      const cold = Math.max(r, g, b);
      data[i] = 230;
      data[i + 1] = 236;
      data[i + 2] = 242;
      data[i + 3] = Math.min(150, Math.round((cold - 80) * 1.15));
    }
  }
  ctx.putImageData(image, 0, 0);
}
