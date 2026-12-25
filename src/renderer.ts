import {
  DETAIL_ZOOM,
  clampCamera,
  createCamera,
  visibleSpan,
  type Camera,
} from "./camera";
import type { DetailState } from "./detail";
import { sublunarPoint, type SublunarPoint } from "./astro";
import { daylightFactor, solarElevationDeg, type SubsolarPoint } from "./solar";
import {
  mapBoxForView,
  project,
  sourceRectForImage,
  splitAntimeridian,
  unproject,
  type MapBox,
  type ViewSize,
} from "./projection";
import { formatTMinus, isHighlighted } from "./spacex";
import { drawMosaicCrop } from "./tiles";
import {
  fieldLabel,
  geodesicCircle,
  issHorizonKm,
  qthPinLabel,
  rasterizeGreyline,
  squareLabel,
} from "./ham";
import { currentMidpoint, OCEAN_CURRENTS, type OceanCurrent } from "./currents";
import type {
  Aircraft,
  AlertShape,
  AuroraGrid,
  CityClock,
  IssFix,
  LonLat,
  HydroMap,
  QthStation,
  Quake,
  RiverGauge,
  SpaceXLaunch,
  StormTrack,
  Wildfire,
} from "./types";
import type { DxPath } from "./ham";

const MASK_W = 960;
const MASK_H = 480;

export interface HitTarget {
  kind:
    | "quake"
    | "storm"
    | "iss"
    | "city"
    | "launch"
    | "fire"
    | "aircraft"
    | "gauge"
    | "sun"
    | "moon"
    | "qth"
    | "current";
  id: string;
  x: number;
  y: number;
  radius: number;
}

export class MapRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private dayImage: HTMLImageElement | null = null;
  private nightImage: HTMLImageElement | null = null;
  private radarCanvas: HTMLCanvasElement | null = null;
  private detail: DetailState | null = null;
  private baseCanvas = document.createElement("canvas");
  private nightCanvas = document.createElement("canvas");
  private lightsCanvas = document.createElement("canvas");
  private maskCanvas = document.createElement("canvas");
  private sun: SubsolarPoint = { lat: 0, lon: 0 };
  private moon: SublunarPoint = sublunarPoint(new Date());
  private dayNightEnabled = true;
  private skyEnabled = true;
  private auroraCanvas: HTMLCanvasElement | null = null;
  private wildfires: Wildfire[] = [];
  private aircraft: Aircraft[] = [];
  private hydro: HydroMap | null = null;
  private gauges: RiverGauge[] = [];
  private qth: QthStation | null = null;
  private qthVisible = false;
  private gridsVisible = false;
  private greylineVisible = false;
  private greylineCanvas: HTMLCanvasElement | null = null;
  private greylineKey = "";
  private issFootprintVisible = false;
  private issInRange = false;
  private dxPath: DxPath | null = null;
  private currentsVisible = false;
  private currentHits: Array<{ id: string; points: Array<{ x: number; y: number }> }> = [];
  private radarOpacity = 0.62;
  private quakes: Quake[] = [];
  private storms: StormTrack[] = [];
  private alerts: AlertShape[] = [];
  private launches: SpaceXLaunch[] = [];
  private iss: IssFix | null = null;
  private orbit: LonLat[] = [];
  private cities: CityClock[] = [];
  private hits: HitTarget[] = [];
  private view: ViewSize = { width: 1, height: 1 };
  private camera: Camera = createCamera();
  private mapsReady = false;
  private baseDirty = true;
  private dpr = 1;
  private detailKey = "";

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Map canvas is unavailable");
    this.canvas = canvas;
    this.ctx = ctx;
    this.maskCanvas.width = MASK_W;
    this.maskCanvas.height = MASK_H;
  }

  async loadBaseMaps(dayUrl: string, nightUrl: string): Promise<void> {
    const [day, night] = await Promise.all([loadLocalImage(dayUrl), loadLocalImage(nightUrl)]);
    this.dayImage = day;
    this.nightImage = night;
    this.mapsReady = true;
    this.baseDirty = true;
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${cssHeight}px`;
    this.view = { width: cssWidth, height: cssHeight };
    this.dpr = dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.baseDirty = true;
  }

  setSun(sun: SubsolarPoint): void {
    const moved =
      Math.abs(sun.lon - this.sun.lon) > 0.04 || Math.abs(sun.lat - this.sun.lat) > 0.02;
    this.sun = sun;
    if (moved) {
      this.baseDirty = true;
      this.greylineKey = "";
    }
  }

  setDayNight(enabled: boolean): void {
    this.dayNightEnabled = enabled;
    this.baseDirty = true;
  }

  setSky(enabled: boolean): void {
    this.skyEnabled = enabled;
  }

  setMoon(moon: SublunarPoint): void {
    this.moon = moon;
  }

  setAurora(grid: AuroraGrid | null): void {
    this.auroraCanvas = grid ? rasterizeAurora(grid) : null;
  }

  setWildfires(fires: Wildfire[]): void {
    this.wildfires = fires;
  }

  setAircraft(aircraft: Aircraft[]): void {
    this.aircraft = aircraft;
  }

  setHydro(hydro: HydroMap | null): void {
    this.hydro = hydro;
  }

  setGauges(gauges: RiverGauge[]): void {
    this.gauges = gauges;
  }

  setQth(qth: QthStation | null, visible: boolean): void {
    this.qth = qth;
    this.qthVisible = visible;
  }

  setGrids(visible: boolean): void {
    this.gridsVisible = visible;
  }

  setGreyline(visible: boolean): void {
    this.greylineVisible = visible;
  }

  setIssFootprint(visible: boolean, inRange: boolean): void {
    this.issFootprintVisible = visible;
    this.issInRange = inRange;
  }

  setDxPath(path: DxPath | null): void {
    this.dxPath = path;
  }

  setCurrents(visible: boolean): void {
    this.currentsVisible = visible;
  }

  hitCurrent(x: number, y: number): OceanCurrent | null {
    let best: OceanCurrent | null = null;
    let bestDist = 12;
    for (const hit of this.currentHits) {
      for (let i = 1; i < hit.points.length; i += 1) {
        const dist = distToSegment(x, y, hit.points[i - 1], hit.points[i]);
        if (dist < bestDist) {
          bestDist = dist;
          best = OCEAN_CURRENTS.find((item) => item.id === hit.id) ?? null;
        }
      }
    }
    return best;
  }

  setRadar(canvas: HTMLCanvasElement | null, opacity: number): void {
    this.radarCanvas = canvas;
    this.radarOpacity = opacity;
  }

  setDetail(detail: DetailState | null): void {
    this.detail = detail;
    // Snapshots share live mosaic objects, so compare copied readiness keys
    // rather than the previous snapshot's fields.
    const key = detail
      ? [
          detail.imageryOn ? 1 : 0,
          detail.imagery.ready ? 1 : 0,
          detail.imagery.tileZ,
          detail.imagery.span?.lonLeft.toFixed(4) ?? "",
          detail.imagery.span?.latTop.toFixed(4) ?? "",
          detail.imagery.span?.lonSpan.toFixed(4) ?? "",
          detail.lightsOn ? 1 : 0,
          detail.lights.ready ? 1 : 0,
          detail.lights.tileZ,
          detail.lights.span?.lonLeft.toFixed(4) ?? "",
          detail.lights.span?.latTop.toFixed(4) ?? "",
        ].join("|")
      : "";
    if (key !== this.detailKey) {
      this.detailKey = key;
      this.baseDirty = true;
    }
  }

  markDirty(): void {
    this.baseDirty = true;
  }

  setRadarOpacity(opacity: number): void {
    this.radarOpacity = opacity;
  }

  setQuakes(quakes: Quake[]): void {
    this.quakes = quakes;
  }

  setStorms(storms: StormTrack[]): void {
    this.storms = storms;
  }

  setAlerts(alerts: AlertShape[]): void {
    this.alerts = alerts;
  }

  setLaunches(launches: SpaceXLaunch[]): void {
    this.launches = launches;
  }

  setIss(fix: IssFix | null, orbit: LonLat[]): void {
    this.iss = fix;
    this.orbit = orbit;
  }

  setCities(cities: CityClock[]): void {
    this.cities = cities;
  }

  setCamera(camera: Camera): void {
    const next = clampCamera(camera, mapBoxForView(this.view, camera));
    if (
      next.zoom === this.camera.zoom &&
      next.centerLon === this.camera.centerLon &&
      next.centerLat === this.camera.centerLat
    ) {
      return;
    }
    this.camera = next;
    this.baseDirty = true;
  }

  getCamera(): Camera {
    return this.camera;
  }

  getHits(): HitTarget[] {
    return this.hits;
  }

  getView(): ViewSize {
    return this.view;
  }

  getMapBox(): MapBox {
    return mapBoxForView(this.view, this.camera);
  }

  getVisibleSpan() {
    return visibleSpan(this.camera, this.getMapBox());
  }

  screenToLonLat(x: number, y: number): LonLat {
    return unproject(x, y, this.view, this.getMapBox(), this.camera);
  }

  pointInMap(x: number, y: number): boolean {
    const box = this.getMapBox();
    return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
  }

  mapsLoaded(): boolean {
    return this.mapsReady;
  }

  draw(now: number): void {
    const { width, height } = this.view;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#02060c";
    ctx.fillRect(0, 0, width, height);

    const box = this.getMapBox();
    if (this.mapsReady) {
      if (this.baseDirty) this.rebuildBase();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(this.baseCanvas, box.x, box.y, box.width, box.height);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.width, box.height);
    ctx.clip();

    this.drawClouds(box);
    this.drawRadar(box);
    this.drawAurora(box);
    this.drawGreyline(box);
    this.drawCurrents(now);
    this.drawGrids();
    this.drawBorders(box);
    this.drawTransport(box);
    this.drawHydro();
    this.drawAlerts();
    this.drawOrbit();
    this.drawIssFootprint();
    this.drawDxPath();
    this.hits = [];
    this.currentHits = [];
    if (this.currentsVisible) this.collectCurrentHits();
    this.drawWildfires();
    this.drawGauges();
    this.drawAircraft();
    this.drawStorms(now);
    this.drawQuakes(now);
    this.drawLaunches(now);
    this.drawCities();
    this.drawSkyMarkers();
    this.drawIss(now);
    this.drawQth();
    ctx.restore();
  }

  private drawClouds(box: MapBox): void {
    if (!this.detail?.cloudsOn) return;
    const ctx = this.ctx;
    const span = this.getVisibleSpan();
    ctx.save();
    ctx.globalAlpha = 0.38;
    ctx.imageSmoothingEnabled = true;
    for (const mosaic of [this.detail.clouds, this.detail.goesEast, this.detail.goesWest, this.detail.himawari]) {
      if (mosaic.ready) drawMosaicCrop(ctx, mosaic, span, box);
    }
    ctx.restore();
  }

  private drawAurora(box: MapBox): void {
    if (!this.auroraCanvas) return;
    const ctx = this.ctx;
    const src = sourceRectForImage(this.auroraCanvas.width, this.auroraCanvas.height, this.camera, box);
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = 0.72;
    ctx.filter = "blur(7px)";
    ctx.drawImage(
      this.auroraCanvas,
      src.sx,
      src.sy,
      src.sw,
      src.sh,
      box.x,
      box.y,
      box.width,
      box.height,
    );
    ctx.filter = "none";
    ctx.restore();
  }

  private drawHydro(): void {
    if (!this.hydro) return;
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    const riverLimit = zoom < 1.4 ? 2.1 : zoom < 2.4 ? 3.2 : zoom < 5 ? 4.8 : 9;
    const lakeLimit = zoom < 1.4 ? 2 : zoom < 3 ? 3.2 : 9;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(92, 196, 255, 0.78)";
    ctx.fillStyle = "rgba(64, 164, 230, 0.16)";
    ctx.lineWidth = zoom < 2 ? 0.8 : zoom < 8 ? 1.15 : 1.6;
    for (const lake of this.hydro.lakes) {
      if (lake.minZoom > lakeLimit) continue;
      this.tracePath(lake.points, true);
      ctx.fill();
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(78, 186, 255, 0.88)";
    for (const river of this.hydro.rivers) {
      if (river.minZoom > riverLimit) continue;
      this.tracePath(river.points, false);
      ctx.stroke();
    }
    ctx.restore();
  }

  private tracePath(points: LonLat[], close: boolean): void {
    const ctx = this.ctx;
    ctx.beginPath();
    let drawing = false;
    let prevLon = 0;
    points.forEach((point, index) => {
      const { x, y } = this.projectPoint(point.lon, point.lat);
      if (index > 0 && Math.abs(point.lon - prevLon) > 180) drawing = false;
      if (!drawing) {
        ctx.moveTo(x, y);
        drawing = true;
      } else {
        ctx.lineTo(x, y);
      }
      prevLon = point.lon;
    });
    if (close) ctx.closePath();
  }

  private drawGauges(): void {
    const ctx = this.ctx;
    const local = this.camera.zoom >= 4;
    for (const gauge of this.gauges) {
      if (gauge.status === "normal" && !local) continue;
      const { x, y } = this.projectPoint(gauge.lon, gauge.lat);
      const radius = gauge.status === "normal" ? 2.4 : this.camera.zoom < 2 ? 3.1 : 4.2;
      ctx.beginPath();
      ctx.fillStyle = gaugeColor(gauge.status);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(8, 12, 18, 0.75)";
      ctx.stroke();
      if (this.pointInMap(x, y)) this.hits.push({ kind: "gauge", id: gauge.id, x, y, radius: 11 });
    }
  }

  private drawTransport(box: MapBox): void {
    if (!this.detail?.bordersOn || !this.detail.transport.ready) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = 0.78;
    ctx.imageSmoothingEnabled = false;
    drawMosaicCrop(ctx, this.detail.transport, this.getVisibleSpan(), box);
    ctx.restore();
  }

  private drawRadar(box: MapBox): void {
    const ctx = this.ctx;
    const span = this.getVisibleSpan();
    if (this.detail?.radarOn && this.detail.radar.ready) {
      ctx.save();
      ctx.globalAlpha = this.radarOpacity;
      ctx.imageSmoothingEnabled = true;
      drawMosaicCrop(ctx, this.detail.radar, span, box);
      ctx.restore();
      return;
    }
    if (!this.radarCanvas) return;
    const src = sourceRectForImage(this.radarCanvas.width, this.radarCanvas.height, this.camera, box);
    ctx.save();
    ctx.globalAlpha = this.radarOpacity;
    ctx.drawImage(
      this.radarCanvas,
      src.sx,
      src.sy,
      src.sw,
      src.sh,
      box.x,
      box.y,
      box.width,
      box.height,
    );
    ctx.restore();
  }

  private drawBorders(box: MapBox): void {
    if (!this.detail?.bordersOn || !this.detail.borders.ready) return;
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    ctx.save();
    ctx.globalAlpha = zoom < 1.25 ? 0.42 : zoom < DETAIL_ZOOM ? 0.7 : 0.92;
    ctx.imageSmoothingEnabled = false;
    drawMosaicCrop(ctx, this.detail.borders, this.getVisibleSpan(), box);
    ctx.restore();
  }

  private rebuildBase(): void {
    if (!this.dayImage || !this.nightImage) return;
    const box = this.getMapBox();
    const pixelW = Math.max(1, Math.round(box.width * this.dpr));
    const pixelH = Math.max(1, Math.round(box.height * this.dpr));
    this.baseCanvas.width = pixelW;
    this.baseCanvas.height = pixelH;
    this.nightCanvas.width = pixelW;
    this.nightCanvas.height = pixelH;
    this.lightsCanvas.width = pixelW;
    this.lightsCanvas.height = pixelH;
    const baseCtx = this.baseCanvas.getContext("2d");
    const nightCtx = this.nightCanvas.getContext("2d");
    const lightsCtx = this.lightsCanvas.getContext("2d");
    if (!baseCtx || !nightCtx || !lightsCtx) return;

    const daySrc = sourceRectForImage(this.dayImage.width, this.dayImage.height, this.camera, box);
    baseCtx.imageSmoothingEnabled = true;
    baseCtx.imageSmoothingQuality = "high";
    baseCtx.drawImage(
      this.dayImage,
      daySrc.sx,
      daySrc.sy,
      daySrc.sw,
      daySrc.sh,
      0,
      0,
      pixelW,
      pixelH,
    );

    const span = visibleSpan(this.camera, box);
    if (this.detail?.imageryOn && this.detail.imagery.ready && this.camera.zoom >= DETAIL_ZOOM) {
      drawMosaicCrop(baseCtx, this.detail.imagery, span, { x: 0, y: 0, width: pixelW, height: pixelH });
    }

    if (this.dayNightEnabled) {
      const nightSrc = sourceRectForImage(this.nightImage.width, this.nightImage.height, this.camera, box);
      lightsCtx.clearRect(0, 0, pixelW, pixelH);
      lightsCtx.filter = "brightness(1.18)";
      lightsCtx.drawImage(
        this.nightImage,
        nightSrc.sx,
        nightSrc.sy,
        nightSrc.sw,
        nightSrc.sh,
        0,
        0,
        pixelW,
        pixelH,
      );
      lightsCtx.filter = "none";
      if (this.detail?.lightsOn && this.detail.lights.ready && this.camera.zoom >= DETAIL_ZOOM) {
        drawMosaicCrop(lightsCtx, this.detail.lights, span, { x: 0, y: 0, width: pixelW, height: pixelH });
      }

      nightCtx.clearRect(0, 0, pixelW, pixelH);
      if (this.camera.zoom >= DETAIL_ZOOM && this.detail?.imagery.ready) {
        nightCtx.drawImage(this.baseCanvas, 0, 0);
        nightCtx.fillStyle = "rgba(4, 8, 18, 0.62)";
        nightCtx.fillRect(0, 0, pixelW, pixelH);
        nightCtx.globalCompositeOperation = "screen";
        nightCtx.globalAlpha = 0.88;
        nightCtx.drawImage(this.lightsCanvas, 0, 0);
        nightCtx.globalAlpha = 1;
        nightCtx.globalCompositeOperation = "source-over";
      } else {
        nightCtx.drawImage(this.lightsCanvas, 0, 0);
      }

      this.rebuildMask();
      nightCtx.globalCompositeOperation = "destination-in";
      nightCtx.drawImage(this.maskCanvas, 0, 0, pixelW, pixelH);
      nightCtx.globalCompositeOperation = "source-over";
      baseCtx.drawImage(this.nightCanvas, 0, 0);
    }

    this.baseDirty = false;
  }

  private rebuildMask(): void {
    const ctx = this.maskCanvas.getContext("2d");
    if (!ctx) return;
    const image = ctx.createImageData(MASK_W, MASK_H);
    const span = visibleSpan(this.camera, this.getMapBox());
    for (let y = 0; y < MASK_H; y += 1) {
      const lat = span.latTop - ((y + 0.5) / MASK_H) * span.latSpan;
      for (let x = 0; x < MASK_W; x += 1) {
        const lon = span.lonLeft + ((x + 0.5) / MASK_W) * span.lonSpan;
        const night = 1 - daylightFactor(solarElevationDeg(lat, lon, this.sun));
        const i = (y * MASK_W + x) * 4;
        image.data[i] = 255;
        image.data[i + 1] = 255;
        image.data[i + 2] = 255;
        image.data[i + 3] = Math.round(night * 255);
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  private projectPoint(lon: number, lat: number): { x: number; y: number } {
    return project(lon, lat, this.view, this.getMapBox(), this.camera);
  }

  private drawAlerts(): void {
    if (this.alerts.length === 0) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.lineWidth = 1;
    for (const alert of this.alerts) {
      const extreme = alert.severity === "Extreme";
      ctx.strokeStyle = extreme ? "rgba(255, 92, 92, 0.85)" : "rgba(255, 176, 72, 0.7)";
      ctx.fillStyle = extreme ? "rgba(255, 64, 64, 0.16)" : "rgba(255, 164, 48, 0.12)";
      for (const ring of alert.rings) {
        ctx.beginPath();
        ring.forEach((point, index) => {
          const { x, y } = this.projectPoint(point.lon, point.lat);
          if (index === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawOrbit(): void {
    if (this.orbit.length < 2) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = "rgba(110, 231, 255, 0.85)";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 5]);
    for (const part of splitAntimeridian(this.orbit)) {
      if (part.length < 2) continue;
      ctx.beginPath();
      part.forEach((point, index) => {
        const { x, y } = this.projectPoint(point.lon, point.lat);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawStorms(now: number): void {
    const ctx = this.ctx;
    for (const storm of this.storms) {
      const parts = splitAntimeridian(storm.points);
      ctx.save();
      ctx.strokeStyle = storm.sample ? "rgba(255, 214, 102, 0.9)" : "rgba(255, 120, 196, 0.9)";
      ctx.lineWidth = 2;
      for (const part of parts) {
        if (part.length < 2) continue;
        ctx.beginPath();
        part.forEach((point, index) => {
          const { x, y } = this.projectPoint(point.lon, point.lat);
          if (index === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
      const head = storm.points.at(-1);
      if (!head) {
        ctx.restore();
        continue;
      }
      const { x, y } = this.projectPoint(head.lon, head.lat);
      const pulse = 10 + Math.sin(now / 280) * 2.4;
      ctx.beginPath();
      ctx.fillStyle = storm.sample ? "rgba(255, 214, 102, 0.22)" : "rgba(255, 92, 176, 0.22)";
      ctx.arc(x, y, pulse + 8, 0, Math.PI * 2);
      ctx.fill();
      drawHurricaneIcon(ctx, x, y, storm.sample ? "#ffd666" : "#ff7ad1", now);
      ctx.restore();
      if (this.pointInMap(x, y)) this.hits.push({ kind: "storm", id: storm.id, x, y, radius: 16 });
    }
  }

  private drawQuakes(now: number): void {
    const ctx = this.ctx;
    for (const quake of this.quakes) {
      const { x, y } = this.projectPoint(quake.lon, quake.lat);
      const radius = Math.max(3.2, Math.min(16, 2.2 + quake.mag * 1.7));
      const glow = radius + 6 + Math.sin(now / 400 + quake.mag) * 1.4;
      ctx.beginPath();
      ctx.fillStyle = quakeColor(quake.mag, 0.22);
      ctx.arc(x, y, glow, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.fillStyle = quakeColor(quake.mag, 0.95);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(255,255,255,0.55)";
      ctx.stroke();
      if (this.pointInMap(x, y)) {
        this.hits.push({ kind: "quake", id: quake.id, x, y, radius: Math.max(12, radius + 6) });
      }
    }
  }

  private drawLaunches(now: number): void {
    const ctx = this.ctx;
    const pads = groupLaunchesByPad(this.launches);
    for (const pad of pads) {
      const launch = pad.launch;
      const { x, y } = this.projectPoint(launch.lon, launch.lat);
      const hot = pad.launches.some((item) => isHighlighted(item));
      const pulse = hot ? 11 + Math.sin(now / 180) * 3 : 8;
      ctx.beginPath();
      ctx.fillStyle = hot ? "rgba(255, 92, 72, 0.28)" : "rgba(255, 168, 72, 0.2)";
      ctx.arc(x, y, pulse + 6, 0, Math.PI * 2);
      ctx.fill();
      drawRocketIcon(ctx, x, y, hot ? "#ff6b4a" : "#ffb347");
      if (hot) {
        ctx.font = "11px ui-monospace, SF Mono, Menlo, Consolas, monospace";
        ctx.fillStyle = "#ffe1c2";
        ctx.fillText(formatTMinus(launch), x + 12, y - 10);
      }
      if (this.pointInMap(x, y)) this.hits.push({ kind: "launch", id: launch.id, x, y, radius: 16 });
    }
  }

  private drawCities(): void {
    const ctx = this.ctx;
    for (const city of this.cities) {
      const { x, y } = this.projectPoint(city.lon, city.lat);
      ctx.beginPath();
      ctx.fillStyle = "#f0c14b";
      ctx.arc(x, y, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(8, 12, 18, 0.9)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      if (this.pointInMap(x, y)) this.hits.push({ kind: "city", id: city.id, x, y, radius: 12 });
    }
  }

  private drawWildfires(): void {
    const ctx = this.ctx;
    for (const fire of this.wildfires) {
      const { x, y } = this.projectPoint(fire.lon, fire.lat);
      const deep = this.camera.zoom >= 6;
      ctx.save();
      ctx.translate(x, y);
      if (!deep) {
        ctx.fillStyle = "rgba(255, 138, 56, 0.92)";
        ctx.beginPath();
        ctx.arc(0, 0, this.camera.zoom < 2 ? 2.1 : 3.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = "rgba(255, 122, 48, 0.28)";
        ctx.beginPath();
        ctx.arc(0, 1, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffb347";
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.quadraticCurveTo(5, -1, 2.4, 5);
        ctx.quadraticCurveTo(0, 2.2, -2.6, 5);
        ctx.quadraticCurveTo(-5.2, -1, 0, -7);
        ctx.fill();
        ctx.fillStyle = "#ffe08a";
        ctx.beginPath();
        ctx.moveTo(0, -2.4);
        ctx.quadraticCurveTo(2.1, 0.6, 0, 3.6);
        ctx.quadraticCurveTo(-2.1, 0.6, 0, -2.4);
        ctx.fill();
      }
      ctx.restore();
      if (this.pointInMap(x, y)) this.hits.push({ kind: "fire", id: fire.id, x, y, radius: deep ? 12 : 8 });
    }
  }

  private drawAircraft(): void {
    const ctx = this.ctx;
    for (const plane of this.aircraft) {
      const { x, y } = this.projectPoint(plane.lon, plane.lat);
      const heading = ((plane.trackDeg ?? 0) * Math.PI) / 180;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(heading);
      ctx.fillStyle = plane.onGround ? "rgba(186, 198, 210, 0.9)" : "#f4fbff";
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(2.1, 1.5);
      ctx.lineTo(7, 3.4);
      ctx.lineTo(7, 4.6);
      ctx.lineTo(1.6, 3.4);
      ctx.lineTo(1.2, 6.2);
      ctx.lineTo(3.2, 7.4);
      ctx.lineTo(3.2, 8.2);
      ctx.lineTo(0, 7.1);
      ctx.lineTo(-3.2, 8.2);
      ctx.lineTo(-3.2, 7.4);
      ctx.lineTo(-1.2, 6.2);
      ctx.lineTo(-1.6, 3.4);
      ctx.lineTo(-7, 4.6);
      ctx.lineTo(-7, 3.4);
      ctx.lineTo(-2.1, 1.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      if (this.pointInMap(x, y)) this.hits.push({ kind: "aircraft", id: plane.id, x, y, radius: 12 });
    }
  }

  private drawSkyMarkers(): void {
    if (!this.skyEnabled) return;
    this.drawSun();
    this.drawMoon();
  }

  private drawMoon(): void {
    const { x, y } = this.projectPoint(this.moon.lon, this.moon.lat);
    const ctx = this.ctx;
    const radius = 8;
    ctx.save();
    ctx.beginPath();
    ctx.fillStyle = "rgba(186, 206, 230, 0.18)";
    ctx.arc(x, y, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = "#d5deea";
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = "rgba(8, 12, 20, 0.82)";
    const phase = this.moon.phase;
    const waxing = phase < 0.5;
    const illum = this.moon.illumination;
    const offset = (waxing ? 1 : -1) * (1 - illum) * radius * 2;
    ctx.beginPath();
    ctx.arc(x + offset, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.strokeStyle = "rgba(226, 236, 248, 0.8)";
    ctx.lineWidth = 1;
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    if (this.pointInMap(x, y)) this.hits.push({ kind: "moon", id: "moon", x, y, radius: 14 });
  }

  private drawSun(): void {
    if (!this.skyEnabled) return;
    const { x, y } = this.projectPoint(this.sun.lon, this.sun.lat);
    const ctx = this.ctx;
    const glow = ctx.createRadialGradient(x, y, 2, x, y, 22);
    glow.addColorStop(0, "rgba(255, 236, 170, 0.95)");
    glow.addColorStop(0.35, "rgba(255, 196, 72, 0.55)");
    glow.addColorStop(1, "rgba(255, 180, 40, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = "#ffe9a3";
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(120, 72, 8, 0.7)";
    ctx.lineWidth = 1;
    ctx.stroke();
    if (this.pointInMap(x, y)) this.hits.push({ kind: "sun", id: "sun", x, y, radius: 16 });
  }

  private drawIss(now: number): void {
    if (!this.iss) return;
    const { x, y } = this.projectPoint(this.iss.lon, this.iss.lat);
    const ctx = this.ctx;
    const pulse = 9 + Math.sin(now / 220) * 2;
    ctx.beginPath();
    ctx.strokeStyle = "rgba(110, 231, 255, 0.7)";
    ctx.lineWidth = 1.4;
    ctx.arc(x, y, pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.4);
    ctx.fillStyle = "#d9fbff";
    ctx.fillRect(-7, -1.4, 14, 2.8);
    ctx.fillStyle = "#6ee7ff";
    ctx.fillRect(-2.2, -5.5, 4.4, 11);
    ctx.restore();
    if (this.pointInMap(x, y)) this.hits.push({ kind: "iss", id: "iss", x, y, radius: 16 });
  }

  private drawGreyline(box: MapBox): void {
    if (!this.greylineVisible) return;
    const key = `${this.sun.lat.toFixed(2)}:${this.sun.lon.toFixed(2)}`;
    if (!this.greylineCanvas || this.greylineKey !== key) {
      this.greylineCanvas = rasterizeGreyline(this.sun);
      this.greylineKey = key;
    }
    const ctx = this.ctx;
    const src = sourceRectForImage(this.greylineCanvas.width, this.greylineCanvas.height, this.camera, box);
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = 0.92;
    ctx.filter = "blur(5px)";
    ctx.drawImage(
      this.greylineCanvas,
      src.sx,
      src.sy,
      src.sw,
      src.sh,
      box.x,
      box.y,
      box.width,
      box.height,
    );
    ctx.filter = "none";
    ctx.globalAlpha = 0.7;
    ctx.drawImage(
      this.greylineCanvas,
      src.sx,
      src.sy,
      src.sw,
      src.sh,
      box.x,
      box.y,
      box.width,
      box.height,
    );
    ctx.restore();
  }

  private drawGrids(): void {
    if (!this.gridsVisible) return;
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    const span = this.getVisibleSpan();
    const box = this.getMapBox();
    const fieldW = box.width / 18;
    const fieldH = box.height / 18;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(168, 214, 255, 0.22)";
    ctx.font = `${fieldW < 42 ? 9 : 11}px ui-monospace, SF Mono, Menlo, Consolas, monospace`;
    ctx.fillStyle = "rgba(198, 226, 255, 0.55)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 18; i += 1) {
      const lon = -180 + i * 20;
      this.strokeMeridian(lon);
      const lat = -90 + i * 10;
      this.strokeParallel(lat);
    }
    if (zoom < 3.4 && fieldW >= 26 && fieldH >= 15) {
      for (let fieldLon = 0; fieldLon < 18; fieldLon += 1) {
        for (let fieldLat = 0; fieldLat < 18; fieldLat += 1) {
          const lon = -180 + fieldLon * 20 + 10;
          const lat = -90 + fieldLat * 10 + 5;
          if (lon < span.lonLeft - 8 || lon > span.lonRight + 8) continue;
          if (lat < span.latBottom - 4 || lat > span.latTop + 4) continue;
          const { x, y } = this.projectPoint(lon, lat);
          ctx.fillText(fieldLabel(fieldLon, fieldLat), x, y);
        }
      }
    }
    if (zoom >= 2.3) {
      ctx.strokeStyle = "rgba(168, 214, 255, 0.16)";
      ctx.fillStyle = "rgba(198, 226, 255, 0.62)";
      ctx.font = "10px ui-monospace, SF Mono, Menlo, Consolas, monospace";
      const lonStart = Math.floor((span.lonLeft + 180) / 2) * 2 - 180;
      const latStart = Math.floor(span.latBottom);
      for (let lon = lonStart; lon <= span.lonRight + 0.01; lon += 2) this.strokeMeridian(lon);
      for (let lat = latStart; lat <= span.latTop + 0.01; lat += 1) this.strokeParallel(lat);
      if (zoom >= 3.4) {
        const fieldLon0 = Math.max(0, Math.floor((span.lonLeft + 180) / 20));
        const fieldLon1 = Math.min(17, Math.floor((span.lonRight + 180) / 20));
        const fieldLat0 = Math.max(0, Math.floor((span.latBottom + 90) / 10));
        const fieldLat1 = Math.min(17, Math.floor((span.latTop + 90) / 10));
        for (let fieldLon = fieldLon0; fieldLon <= fieldLon1; fieldLon += 1) {
          for (let fieldLat = fieldLat0; fieldLat <= fieldLat1; fieldLat += 1) {
            for (let squareLon = 0; squareLon < 10; squareLon += 1) {
              for (let squareLat = 0; squareLat < 10; squareLat += 1) {
                const lon = -180 + fieldLon * 20 + squareLon * 2 + 1;
                const lat = -90 + fieldLat * 10 + squareLat + 0.5;
                if (lon < span.lonLeft || lon > span.lonRight || lat < span.latBottom || lat > span.latTop) {
                  continue;
                }
                const { x, y } = this.projectPoint(lon, lat);
                ctx.fillText(squareLabel(fieldLon, fieldLat, squareLon, squareLat), x, y);
              }
            }
          }
        }
      }
    }
    ctx.restore();
  }

  private strokeMeridian(lon: number): void {
    const ctx = this.ctx;
    const span = this.getVisibleSpan();
    const top = this.projectPoint(lon, Math.min(90, span.latTop));
    const bottom = this.projectPoint(lon, Math.max(-90, span.latBottom));
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(bottom.x, bottom.y);
    ctx.stroke();
  }

  private strokeParallel(lat: number): void {
    const ctx = this.ctx;
    const span = this.getVisibleSpan();
    ctx.beginPath();
    let drawing = false;
    for (let lon = span.lonLeft; lon <= span.lonRight + 0.01; lon += Math.max(0.4, span.lonSpan / 180)) {
      const { x, y } = this.projectPoint(lon, lat);
      if (!drawing) {
        ctx.moveTo(x, y);
        drawing = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }

  private drawCurrents(now: number): void {
    if (!this.currentsVisible) return;
    const ctx = this.ctx;
    const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const current of OCEAN_CURRENTS) {
      const warm = current.kind === "warm";
      ctx.strokeStyle = warm ? "rgba(255, 138, 92, 0.88)" : "rgba(92, 206, 255, 0.88)";
      ctx.lineWidth = this.camera.zoom < 2 ? 1.7 : 2.3;
      ctx.setLineDash([11, 9]);
      ctx.lineDashOffset = -((now / 42) % 20);
      this.strokeWrapped(current.points);
      ctx.setLineDash([]);
      this.drawCurrentArrows(current, warm ? "#ffb089" : "#9ae4ff");
      const mid = currentMidpoint(current);
      const { x, y } = this.projectPoint(mid.lon, mid.lat);
      if (!this.pointInMap(x, y)) continue;
      ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
      const label = current.name;
      const width = ctx.measureText(label).width + 10;
      const box = { x: x - width / 2, y: y - 16, w: width, h: 14 };
      if (placed.some((item) => overlaps(item, box))) continue;
      placed.push(box);
      ctx.fillStyle = "rgba(6, 10, 18, 0.62)";
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.fillStyle = warm ? "#ffd2bf" : "#c8f1ff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x, y - 9);
    }
    ctx.restore();
  }

  private collectCurrentHits(): void {
    this.currentHits = OCEAN_CURRENTS.map((current) => ({
      id: current.id,
      points: current.points.map((point) => this.projectPoint(point.lon, point.lat)),
    }));
    for (const current of OCEAN_CURRENTS) {
      const mid = currentMidpoint(current);
      const { x, y } = this.projectPoint(mid.lon, mid.lat);
      if (this.pointInMap(x, y)) this.hits.push({ kind: "current", id: current.id, x, y, radius: 14 });
    }
  }

  private drawCurrentArrows(current: OceanCurrent, color: string): void {
    const ctx = this.ctx;
    const step = Math.max(8, Math.floor(current.points.length / 7));
    ctx.fillStyle = color;
    for (let i = step; i < current.points.length - 1; i += step) {
      const a = current.points[i - 1];
      const b = current.points[i];
      if (Math.abs(b.lon - a.lon) > 180) continue;
      const p1 = this.projectPoint(a.lon, a.lat);
      const p2 = this.projectPoint(b.lon, b.lat);
      const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      ctx.save();
      ctx.translate(p2.x, p2.y);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(5.5, 0);
      ctx.lineTo(-3.4, 3.1);
      ctx.lineTo(-3.4, -3.1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  private drawIssFootprint(): void {
    if (!this.issFootprintVisible || !this.iss) return;
    const radiusKm = issHorizonKm(this.iss.altitudeKm);
    const ring = geodesicCircle({ lon: this.iss.lon, lat: this.iss.lat }, radiusKm, 180);
    const ctx = this.ctx;
    ctx.save();
    ctx.lineWidth = this.issInRange ? 2.2 : 1.5;
    ctx.strokeStyle = this.issInRange ? "rgba(120, 255, 196, 0.92)" : "rgba(110, 231, 255, 0.7)";
    ctx.fillStyle = this.issInRange ? "rgba(80, 220, 170, 0.1)" : "rgba(110, 231, 255, 0.07)";
    const parts = splitAntimeridian(ring);
    if (parts.length === 1 && parts[0].length > 2) {
      ctx.beginPath();
      parts[0].forEach((point, index) => {
        const { x, y } = this.projectPoint(point.lon, point.lat);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fill();
    }
    for (const part of parts) {
      if (part.length < 2) continue;
      ctx.beginPath();
      part.forEach((point, index) => {
        const { x, y } = this.projectPoint(point.lon, point.lat);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawDxPath(): void {
    if (!this.dxPath) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(255, 214, 120, 0.28)";
    ctx.lineWidth = 6;
    this.strokeWrapped(this.dxPath.shortPoints);
    ctx.strokeStyle = "rgba(255, 214, 120, 0.95)";
    ctx.lineWidth = 2.2;
    this.strokeWrapped(this.dxPath.shortPoints);
    ctx.setLineDash([7, 7]);
    ctx.strokeStyle = "rgba(168, 214, 255, 0.7)";
    ctx.lineWidth = 1.4;
    this.strokeWrapped(this.dxPath.longPoints);
    ctx.setLineDash([]);
    const target = this.projectPoint(this.dxPath.target.lon, this.dxPath.target.lat);
    ctx.beginPath();
    ctx.fillStyle = "#ffe08a";
    ctx.arc(target.x, target.y, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawQth(): void {
    if (!this.qthVisible || !this.qth) return;
    const { x, y } = this.projectPoint(this.qth.lon, this.qth.lat);
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "rgba(110, 231, 255, 0.22)";
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#6ee7ff";
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(6, 0);
    ctx.lineTo(0, 7);
    ctx.lineTo(-6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(8, 12, 18, 0.85)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
    ctx.font = "11px ui-monospace, SF Mono, Menlo, Consolas, monospace";
    ctx.fillStyle = "#d9fbff";
    ctx.textAlign = "left";
    ctx.fillText(qthPinLabel(this.qth), x + 10, y + 14);
    if (this.pointInMap(x, y)) this.hits.push({ kind: "qth", id: "qth", x, y, radius: 14 });
  }

  private strokeWrapped(points: LonLat[]): void {
    const ctx = this.ctx;
    for (const part of splitAntimeridian(points)) {
      if (part.length < 2) continue;
      ctx.beginPath();
      part.forEach((point, index) => {
        const { x, y } = this.projectPoint(point.lon, point.lat);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
  }
}

function groupLaunchesByPad(launches: SpaceXLaunch[]): Array<{ launch: SpaceXLaunch; launches: SpaceXLaunch[] }> {
  const groups = new Map<string, SpaceXLaunch[]>();
  for (const launch of launches) {
    const key = `${launch.lat.toFixed(3)},${launch.lon.toFixed(3)}`;
    const list = groups.get(key) ?? [];
    list.push(launch);
    groups.set(key, list);
  }
  return [...groups.values()].map((list) => {
    const sorted = [...list].sort((a, b) => Date.parse(a.net ?? "") - Date.parse(b.net ?? ""));
    return { launch: sorted[0], launches: sorted };
  });
}

function gaugeColor(status: RiverGauge["status"]): string {
  if (status === "major") return "#d46bff";
  if (status === "moderate") return "#ff4d4d";
  if (status === "minor") return "#ff9a3c";
  if (status === "action") return "#f0d24a";
  return "#8fd4ff";
}

function quakeColor(mag: number, alpha: number): string {
  if (mag >= 6) return `rgba(255, 72, 72, ${alpha})`;
  if (mag >= 4.5) return `rgba(255, 146, 48, ${alpha})`;
  return `rgba(255, 214, 92, ${alpha})`;
}

function drawHurricaneIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  now: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(now / 700);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  for (let arm = 0; arm < 3; arm += 1) {
    ctx.rotate((Math.PI * 2) / 3);
    ctx.beginPath();
    ctx.arc(4.5, 0, 6.5, 0.2, Math.PI * 1.15);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.fillStyle = color;
  ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawRocketIcon(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -9);
  ctx.lineTo(4, -1);
  ctx.lineTo(4, 6);
  ctx.lineTo(-4, 6);
  ctx.lineTo(-4, -1);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#1a0d08";
  ctx.fillRect(-1.4, -3, 2.8, 3.2);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-4, 4);
  ctx.lineTo(-7, 8);
  ctx.lineTo(-3, 6);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(4, 4);
  ctx.lineTo(7, 8);
  ctx.lineTo(3, 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function rasterizeAurora(grid: AuroraGrid): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 360;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const point of grid.points) {
    const x = ((point.lon + 180) / 360) * canvas.width;
    const y = ((90 - point.lat) / 180) * canvas.height;
    const strength = Math.min(1, point.value / 40);
    ctx.fillStyle = `rgba(${Math.round(70 + strength * 40)}, 255, ${Math.round(180 + strength * 30)}, ${0.05 + strength * 0.28})`;
    ctx.fillRect(x - 1.1, y - 1.1, 2.2 + strength * 1.6, 2.2 + strength * 1.6);
  }
  return canvas;
}

function overlaps(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function distToSegment(
  x: number,
  y: number,
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  if (len < 1e-6) return Math.hypot(x - a.x, y - a.y);
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len));
  return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
}

function loadLocalImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load ${src}`));
    image.src = src;
  });
}
