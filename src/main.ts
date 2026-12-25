import "./style.css";
import {
  AIRCRAFT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  clampCamera,
  createCamera,
  visibleSpan,
  type Camera,
} from "./camera";
import { formatSunClock, sublunarPoint, sunTimes } from "./astro";
import { floodLabel, loadFloodGauges, loadHydroMap, loadLocalGauges } from "./hydro";
import {
  DEFAULT_QTH,
  buildDxPath,
  estimateHfBands,
  formatAzimuth,
  formatDistance,
  loadNoaaScales,
  loadSolarFlux,
  maidenhead,
  qthInIssRange,
  qthOriginLabel,
  sanitizeQth,
  storedCallsignRetired,
  type DxPath,
  type HfBandOutlook,
  type NoaaScales,
  type SolarFlux,
} from "./ham";
import { OCEAN_CURRENTS } from "./currents";
import { DetailLayers } from "./detail";
import {
  CITY_CATALOG,
  cityById,
  cityFromSearch,
  defaultCities,
  formatCityDate,
  formatCityTime,
} from "./cities";
import { FeedError, formatAge } from "./feeds";
import {
  issOrbitTrack,
  loadIssLive,
  loadIssTle,
  propagateIss,
  satrecFromTle,
} from "./iss";
import {
  SAMPLE_STORM,
  compositeRadar,
  loadAircraft,
  loadAurora,
  loadEarthquakes,
  loadKpIndex,
  loadRadarFrames,
  loadSevereAlerts,
  loadStorms,
  loadWildfires,
  lookupTimeZone,
  searchPlaces,
  warpRadarToEquirectangular,
} from "./layers";
import { mapBoxForView, project } from "./projection";
import { MapRenderer, type HitTarget } from "./renderer";
import { formatUtcOffset, subsolarPoint } from "./solar";
import {
  formatLaunchWindow,
  formatTMinus,
  loadSpaceXLaunches,
  nextLaunch,
} from "./spacex";
import type {
  Aircraft,
  AlertShape,
  AppSettings,
  CityClock,
  HydroMap,
  RiverGauge,
  FeedStatus,
  IssFix,
  KpReading,
  LayerId,
  LonLat,
  Quake,
  QuakeMagFilter,
  RadarFrame,
  SearchHit,
  SpaceXLaunch,
  StormTrack,
  Wildfire,
} from "./types";
import type { SatRec } from "satellite.js";

const STORAGE_KEY = "geochron-live-map-v1";
const ASSET = (path: string) => `${import.meta.env.BASE_URL}${path}`;
const TV_IDLE_MS = 5000;
const RADAR_STEP_MS = 650;
const AIRCRAFT_POLL_MS = 50_000;

const DEFAULT_SETTINGS: AppSettings = {
  layers: {
    daynight: true,
    quakes: true,
    iss: true,
    storms: true,
    sampleStorm: false,
    radar: true,
    clouds: false,
    alerts: true,
    spacex: true,
    borders: true,
    sky: true,
    aurora: true,
    wildfires: true,
    aircraft: false,
    hydro: true,
    qth: true,
    grids: false,
    greyline: false,
    issFootprint: true,
    dxPath: false,
    solarHf: true,
    currents: false,
  },
  quakeMinMag: 2.5,
  radarOpacity: 0.62,
  cityIds: defaultCities().map((city) => city.id),
  cities: defaultCities(),
  qth: { callsign: DEFAULT_QTH.callsign, lat: DEFAULT_QTH.lat, lon: DEFAULT_QTH.lon },
};

const canvas = required<HTMLCanvasElement>("#map");
const hourTicks = required<HTMLDivElement>("#hour-ticks");
const sunPip = required<HTMLDivElement>("#sun-pip");
const utcTime = required<HTMLElement>("#utc-time");
const utcDate = required<HTMLElement>("#utc-date");
const localTime = required<HTMLElement>("#local-time");
const localZone = required<HTMLElement>("#local-zone");
const cityStrip = required<HTMLDivElement>("#city-strip");
const cityPins = required<HTMLDivElement>("#city-pins");
const cityToggles = required<HTMLDivElement>("#city-toggles");
const layerPanel = required<HTMLElement>("#layer-panel");
const layersBtn = required<HTMLButtonElement>("#layers-btn");
const closePanel = required<HTMLButtonElement>("#close-panel");
const fullscreenBtn = required<HTMLButtonElement>("#fullscreen-btn");
const tvBtn = required<HTMLButtonElement>("#tv-btn");
const zoomInBtn = required<HTMLButtonElement>("#zoom-in");
const zoomOutBtn = required<HTMLButtonElement>("#zoom-out");
const zoomResetBtn = required<HTMLButtonElement>("#zoom-reset");
const radarOpacity = required<HTMLInputElement>("#radar-opacity");
const radarControls = required<HTMLDivElement>("#radar-controls");
const radarPlayBtn = required<HTMLButtonElement>("#radar-play");
const radarStamp = required<HTMLElement>("#radar-stamp");
const popup = required<HTMLDivElement>("#popup");
const popupBody = required<HTMLDivElement>("#popup-body");
const popupClose = required<HTMLButtonElement>("#popup-close");
const boot = required<HTMLDivElement>("#boot");
const issChip = required<HTMLElement>("#iss-chip");
const issSummary = required<HTMLElement>("#iss-summary");
const launchChip = required<HTMLElement>("#launch-chip");
const launchCountdown = required<HTMLElement>("#launch-countdown");
const launchSummary = required<HTMLElement>("#launch-summary");
const sunChipLabel = required<HTMLElement>("#sun-chip .label");
const sunTimesEl = required<HTMLElement>("#sun-times");
const sunSummary = required<HTMLElement>("#sun-summary");
const kpChip = required<HTMLElement>("#kp-chip");
const kpValue = required<HTMLElement>("#kp-value");
const kpSummary = required<HTMLElement>("#kp-summary");
const issAos = required<HTMLElement>("#iss-aos");
const hfChip = required<HTMLButtonElement>("#hf-chip");
const hfSummary = required<HTMLElement>("#hf-summary");
const hfScales = required<HTMLElement>("#hf-scales");
const hfPopover = required<HTMLDivElement>("#hf-popover");
const hfBody = required<HTMLDivElement>("#hf-body");
const hfClose = required<HTMLButtonElement>("#hf-close");
const dxCard = required<HTMLDivElement>("#dx-card");
const dxBody = required<HTMLDivElement>("#dx-body");
const dxClear = required<HTMLButtonElement>("#dx-clear");
const currentTip = required<HTMLDivElement>("#current-tip");
const qthForm = required<HTMLFormElement>("#qth-form");
const qthCall = required<HTMLInputElement>("#qth-call");
const qthLat = required<HTMLInputElement>("#qth-lat");
const qthLon = required<HTMLInputElement>("#qth-lon");
const searchBtn = required<HTMLButtonElement>("#search-btn");
const searchPanel = required<HTMLDivElement>("#search-panel");
const searchInput = required<HTMLInputElement>("#search-input");
const searchResults = required<HTMLDivElement>("#search-results");
const clockModal = required<HTMLDivElement>("#clock-modal");
const clockModalList = required<HTMLDivElement>("#clock-modal-list");
const clockModalClose = required<HTMLButtonElement>("#clock-modal-close");
const clockAddForm = required<HTMLFormElement>("#clock-add-form");
const clockAddName = required<HTMLInputElement>("#clock-add-name");
const editClocksBtn = required<HTMLButtonElement>("#edit-clocks-btn");

const renderer = new MapRenderer(canvas);
const detailLayers = new DetailLayers();
const storedSettings = localStorage.getItem(STORAGE_KEY);
const settings = loadSettings();
persistClearedCallsign(storedSettings);

let quakes: Quake[] = [];
let storms: StormTrack[] = [];
let alerts: AlertShape[] = [];
let launches: SpaceXLaunch[] = [];
let wildfires: Wildfire[] = [];
let aircraft: Aircraft[] = [];
let hydroMap: HydroMap | null = null;
let floodGauges: RiverGauge[] = [];
let localGauges: RiverGauge[] = [];
let lastGaugeBox = "";
let radarFrames: RadarFrame[] = [];
let radarWarped: HTMLCanvasElement | null = null;
let radarFramePath = "";
let radarPlaying = true;
let radarTimer = 0;
let satrec: SatRec | null = null;
let issFix: IssFix | null = null;
let orbit: LonLat[] = [];
let kpReading: KpReading | null = null;
let solarFlux: SolarFlux | null = null;
let noaaScales: NoaaScales | null = null;
let dxPath: DxPath | null = null;
let lastClickShift = false;
let lastTerminatorMinute = -1;
let openLaunchId: string | null = null;
let camera: Camera = createCamera();
let flyFrame = 0;
let searchTimer = 0;
let tvMode = false;
let tvIdleTimer = 0;
let lastAircraftKey = "";

const feedUpdated: Record<string, number | null> = {
  quakes: null,
  iss: null,
  storms: null,
  radar: null,
  alerts: null,
  spacex: null,
  clouds: null,
  aurora: null,
  wildfires: null,
  aircraft: null,
  hydro: null,
  solarHf: null,
};

initCityToggles();
bindUi();
applySettingsToUi();
resize();
window.addEventListener("resize", resize);

void start();
requestAnimationFrame(frame);

async function start(): Promise<void> {
  try {
    await renderer.loadBaseMaps(ASSET("maps/earth-day.jpg"), ASSET("maps/earth-night.jpg"));
    boot.hidden = true;
    setStatus("daynight", "ok", "Computed locally from solar position");
  } catch (error) {
    boot.textContent = "Earth maps failed to load";
    setStatus("daynight", "error", error instanceof Error ? error.message : "Map load failed");
  }

  renderer.setDayNight(settings.layers.daynight);
  renderer.setSky(settings.layers.sky);
  renderer.setCities(selectedCities());
  syncDetailEnabled();
  setStatus("borders", settings.layers.borders ? "ok" : "idle", "Esri boundaries, places, and roads");
  setStatus("sky", settings.layers.sky ? "ok" : "idle", "Subsolar and sublunar points");
  setStatus("clouds", settings.layers.clouds ? "loading" : "idle", "NASA GIBS satellite clouds");
  setStatus("currents", settings.layers.currents ? "ok" : "idle", "Warm coral and cold cyan surface currents");
  setStatus("qth", settings.layers.qth ? "ok" : "idle", qthMeta());
  applyQthForm();
  refreshTerminator(true);
  scheduleDetailRefresh(true);

  void refreshQuakes();
  void refreshIss();
  void refreshStorms();
  void refreshRadar();
  void refreshAlerts();
  void refreshSpaceX();
  void refreshAurora();
  void refreshWildfires();
  void refreshAircraft();
  void refreshHydro();
  void refreshSolarHf();

  window.setInterval(() => void refreshQuakes(), 60_000);
  window.setInterval(() => void refreshIss(), 15_000);
  window.setInterval(() => void refreshStorms(), 10 * 60_000);
  window.setInterval(() => void refreshRadar(), 5 * 60_000);
  window.setInterval(() => void refreshAlerts(), 2 * 60_000);
  window.setInterval(() => void refreshSpaceX(), 15 * 60_000);
  window.setInterval(() => void refreshAurora(), 10 * 60_000);
  window.setInterval(() => void refreshWildfires(), 15 * 60_000);
  window.setInterval(() => void refreshAircraft(), AIRCRAFT_POLL_MS);
  window.setInterval(() => void refreshHydro(), 5 * 60_000);
  window.setInterval(() => void refreshSolarHf(), 10 * 60_000);
  window.setInterval(() => refreshTerminator(false), 20_000);
  window.setInterval(() => {
    feedUpdated.clouds = Date.now();
    if (settings.layers.clouds) {
      setStatus("clouds", "ok", `GIBS VIIRS + GOES/Himawari IR · ${formatAge(feedUpdated.clouds)}`);
    }
  }, 30_000);
  startRadarLoop();
}

function frame(now: number): void {
  updateClocks(new Date());
  if (settings.layers.iss) updateIss(new Date());
  updateLaunchHud(new Date());
  renderer.setQuakes(settings.layers.quakes ? quakes : []);
  renderer.setStorms(visibleStorms());
  renderer.setAlerts(settings.layers.alerts ? alerts : []);
  renderer.setLaunches(settings.layers.spacex ? launches : []);
  renderer.setWildfires(settings.layers.wildfires ? wildfires : []);
  renderer.setAircraft(settings.layers.aircraft ? aircraft : []);
  renderer.setHydro(settings.layers.hydro ? hydroMap : null);
  renderer.setGauges(settings.layers.hydro ? visibleGauges() : []);
  renderer.setIss(settings.layers.iss ? issFix : null, settings.layers.iss ? orbit : []);
  renderer.setQth(settings.qth, settings.layers.qth);
  renderer.setGrids(settings.layers.grids);
  renderer.setGreyline(settings.layers.greyline);
  renderer.setIssFootprint(
    settings.layers.iss && settings.layers.issFootprint,
    Boolean(issFix && qthInIssRange(settings.qth, issFix, issFix.altitudeKm)),
  );
  renderer.setDxPath(dxPath);
  renderer.setCurrents(settings.layers.currents);
  renderer.setRadar(settings.layers.radar ? radarWarped : null, settings.radarOpacity);
  renderer.setCities(selectedCities());
  renderer.setCamera(camera);
  renderer.setDetail(detailLayers.snapshot());
  renderer.setSky(settings.layers.sky);
  renderer.draw(now);
  updateCityPins();
  updateHourBar();
  if (openLaunchId && !popup.hidden) refreshLaunchPopup();
  requestAnimationFrame(frame);
}

function updateClocks(now: Date): void {
  utcTime.textContent = formatUtc(now);
  utcDate.textContent = now.toUTCString().slice(0, 16);
  localTime.textContent = formatCityTime(now, Intl.DateTimeFormat().resolvedOptions().timeZone);
  localZone.textContent = Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, " ");

  const cities = selectedCities();
  const primary = cities[0] ?? defaultCities()[0];
  cityStrip.innerHTML = cities
    .map((city, index) => {
      const sun = index === 0 ? sunLine(now, city) : "";
      return `<article class="city-card">
        <div class="name">${escapeHtml(city.name)}</div>
        <div class="time">${formatCityTime(now, city.timeZone)}</div>
        <div class="date">${formatCityDate(now, city.timeZone)}</div>
        ${sun}
      </article>`;
    })
    .join("");

  if (primary) {
    const times = sunTimes(now, primary.lat, primary.lon);
    sunChipLabel.textContent = `SUN · ${primary.name.toUpperCase()}`;
    if (times.polar) {
      sunTimesEl.textContent = times.polar === "day" ? "Midnight sun" : "Polar night";
      sunSummary.textContent = "No sunrise or sunset today";
    } else {
      sunTimesEl.textContent = `${formatSunClock(times.sunrise, primary.timeZone)} / ${formatSunClock(times.sunset, primary.timeZone)}`;
      sunSummary.textContent = "Sunrise / sunset";
    }
  }

  kpChip.hidden = !settings.layers.aurora || !kpReading;
  if (kpReading) {
    kpValue.textContent = kpReading.kp.toFixed(1);
    kpSummary.textContent = kpReading.storm;
  }
  updateSolarHud();
}

function sunLine(now: Date, city: CityClock): string {
  const times = sunTimes(now, city.lat, city.lon);
  if (times.polar) return `<div class="date">${times.polar === "day" ? "Midnight sun" : "Polar night"}</div>`;
  return `<div class="date">↑ ${formatSunClock(times.sunrise, city.timeZone)} · ↓ ${formatSunClock(times.sunset, city.timeZone)}</div>`;
}

function updateCityPins(): void {
  const view = renderer.getView();
  const box = renderer.getMapBox();
  cityPins.innerHTML = selectedCities()
    .map((city) => {
      const { x, y } = project(city.lon, city.lat, view, box, camera);
      if (x < box.x || x > box.x + box.width || y < box.y || y > box.y + box.height) {
        return "";
      }
      return `<div class="city-pin-label" style="left:${x}px;top:${y}px">${escapeHtml(city.name)}</div>`;
    })
    .join("");
}

function updateHourBar(): void {
  const view = renderer.getView();
  const box = renderer.getMapBox();
  const span = renderer.getVisibleSpan();
  const step = span.lonSpan > 90 ? 15 : span.lonSpan > 20 ? 5 : 1;
  const start = Math.ceil(span.lonLeft / step) * step;
  const ticks: string[] = [];
  for (let lon = start; lon <= span.lonRight + 0.001; lon += step) {
    const { x } = project(lon, 0, view, box, camera);
    const left = (x / view.width) * 100;
    const major = Math.abs(lon % 15) < 0.001 || step === 1;
    const label = major ? formatUtcOffset(lon) : "";
    ticks.push(
      `<div class="hour-tick ${major ? "major" : "minor"}" style="left:${left}%"><span>${label}</span></div>`,
    );
  }
  hourTicks.innerHTML = ticks.join("");

  const sun = subsolarPoint(new Date());
  if (sun.lon >= span.lonLeft && sun.lon <= span.lonRight) {
    const { x } = project(sun.lon, sun.lat, view, box, camera);
    sunPip.hidden = false;
    sunPip.style.left = `${(x / view.width) * 100}%`;
  } else {
    sunPip.hidden = true;
  }
}

function refreshTerminator(force: boolean): void {
  const now = new Date();
  const minute = now.getUTCMinutes() + now.getUTCHours() * 60;
  renderer.setMoon(sublunarPoint(now));
  if (!force && minute === lastTerminatorMinute) return;
  lastTerminatorMinute = minute;
  renderer.setSun(subsolarPoint(now));
}

function updateIss(now: Date): void {
  if (satrec) {
    const propagated = propagateIss(satrec, now);
    if (propagated) {
      issFix = propagated;
      if (orbit.length === 0 || now.getSeconds() % 20 === 0) {
        orbit = issOrbitTrack(satrec, now);
      }
    }
  }
  if (issFix) {
    issChip.hidden = !settings.layers.iss;
    issSummary.textContent = `${issFix.altitudeKm.toFixed(0)} km · ${Math.round(issFix.velocityKmh).toLocaleString()} km/h · ${issFix.visibility}`;
    const inRange = qthInIssRange(settings.qth, issFix, issFix.altitudeKm);
    issAos.hidden = !settings.layers.iss || !inRange;
    issChip.classList.toggle("aos", inRange);
  } else {
    issAos.hidden = true;
  }
}

function updateLaunchHud(now: Date): void {
  const upcoming = settings.layers.spacex ? nextLaunch(launches, now.getTime()) : null;
  launchChip.hidden = !upcoming;
  if (!upcoming) return;
  launchCountdown.textContent = formatTMinus(upcoming, now.getTime());
  launchSummary.textContent = `${upcoming.name} · ${upcoming.padName}`;
}

async function refreshQuakes(): Promise<void> {
  setStatus("quakes", "loading", "Refreshing USGS feed…");
  try {
    quakes = await loadEarthquakes(settings.quakeMinMag);
    feedUpdated.quakes = Date.now();
    setStatus("quakes", "ok", `${quakes.length} events · M${settings.quakeMinMag}+ · ${formatAge(feedUpdated.quakes)}`);
  } catch (error) {
    const stale = quakes.length > 0;
    setStatus(
      "quakes",
      stale ? "stale" : "error",
      stale
        ? `USGS unavailable, showing last ${quakes.length} events`
        : `USGS unavailable (${error instanceof Error ? error.message : "error"})`,
    );
  }
}

async function refreshIss(): Promise<void> {
  setStatus("iss", "loading", "Refreshing ISS orbit…");
  try {
    if (!satrec) {
      const tle = await loadIssTle();
      satrec = satrecFromTle(tle);
    }
    const now = new Date();
    const propagated = satrec ? propagateIss(satrec, now) : null;
    if (propagated) {
      issFix = propagated;
      orbit = satrec ? issOrbitTrack(satrec, now) : [];
    } else {
      issFix = await loadIssLive();
    }
    feedUpdated.iss = Date.now();
    setStatus(
      "iss",
      "ok",
      `${issFix?.lat.toFixed(1)}°, ${issFix?.lon.toFixed(1)}° · ${issFix?.visibility} · ${formatAge(feedUpdated.iss)}`,
    );
  } catch {
    try {
      issFix = await loadIssLive();
      feedUpdated.iss = Date.now();
      setStatus("iss", "ok", `WhereTheISS fallback · ${formatAge(feedUpdated.iss)}`);
    } catch (error) {
      setStatus(
        "iss",
        issFix ? "stale" : "error",
        `ISS feed unavailable (${error instanceof Error ? error.message : "error"})`,
      );
    }
  }
}

async function refreshStorms(): Promise<void> {
  setStatus("storms", "loading", "Refreshing tropical cyclones…");
  try {
    storms = await loadStorms();
    feedUpdated.storms = Date.now();
    const count = storms.length;
    setStatus(
      "storms",
      "ok",
      `${count} active · ${formatAge(feedUpdated.storms)}${count === 0 ? " · basins quiet" : ""}`,
    );
  } catch (error) {
    setStatus(
      "storms",
      storms.length ? "stale" : "error",
      `Storm feeds unavailable (${error instanceof Error ? error.message : "error"})`,
    );
  }
}

async function refreshRadar(): Promise<void> {
  setStatus("radar", "loading", "Refreshing RainViewer radar…");
  try {
    radarFrames = await loadRadarFrames();
    detailLayers.setRadarFrames(radarFrames);
    const latest = radarFrames[radarFrames.length - 1];
    if (radarFramePath !== latest.path) {
      const mercator = await compositeRadar(latest);
      radarWarped = warpRadarToEquirectangular(mercator, 2048, 1024);
      radarFramePath = latest.path;
    }
    feedUpdated.radar = Date.now();
    updateRadarHud();
    setStatus(
      "radar",
      "ok",
      `${radarFrames.length} frames · loop · ${formatAge(feedUpdated.radar)}`,
    );
    scheduleDetailRefresh(true);
  } catch (error) {
    setStatus(
      "radar",
      radarWarped ? "stale" : "error",
      `Radar unavailable (${error instanceof Error ? error.message : "error"})`,
    );
  }
}

async function refreshAlerts(): Promise<void> {
  setStatus("alerts", "loading", "Refreshing NWS alerts…");
  try {
    alerts = await loadSevereAlerts();
    feedUpdated.alerts = Date.now();
    setStatus("alerts", "ok", `${alerts.length} mapped severe/extreme alerts · ${formatAge(feedUpdated.alerts)}`);
  } catch (error) {
    setStatus(
      "alerts",
      alerts.length ? "stale" : "error",
      `NWS unavailable (${error instanceof Error ? error.message : "error"})`,
    );
  }
}

async function refreshSpaceX(): Promise<void> {
  setStatus("spacex", "loading", "Refreshing Launch Library…");
  try {
    const result = await loadSpaceXLaunches();
    launches = result.launches;
    feedUpdated.spacex = result.fetchedAt;
    const source = result.fromCache ? (result.stale ? "cached fallback" : "cached") : "live";
    setStatus(
      "spacex",
      result.stale ? "stale" : "ok",
      `${launches.length} upcoming · ${source} · ${formatAge(feedUpdated.spacex)}`,
    );
  } catch (error) {
    const rateLimited = error instanceof Error && error.message.toLowerCase().includes("rate limit");
    setStatus(
      "spacex",
      launches.length ? "stale" : "error",
      rateLimited
        ? "Launch Library rate-limited; no cached launches yet"
        : `Launch Library unavailable (${error instanceof Error ? error.message : "error"})`,
    );
  }
}

async function refreshAurora(): Promise<void> {
  if (!settings.layers.aurora) {
    renderer.setAurora(null);
    setStatus("aurora", "idle", "Hidden");
    return;
  }
  setStatus("aurora", "loading", "Refreshing NOAA aurora and Kp…");
  try {
    const [grid, kp] = await Promise.all([loadAurora(), loadKpIndex()]);
    renderer.setAurora(grid);
    kpReading = kp;
    feedUpdated.aurora = Date.now();
    setStatus(
      "aurora",
      "ok",
      `Kp ${kp.kp.toFixed(1)} · ${kp.storm} · ${formatAge(feedUpdated.aurora)}`,
    );
  } catch (error) {
    setStatus(
      "aurora",
      kpReading ? "stale" : "error",
      `SWPC unavailable (${error instanceof Error ? error.message : "error"})`,
    );
  }
}

async function refreshWildfires(): Promise<void> {
  if (!settings.layers.wildfires) {
    setStatus("wildfires", "idle", "Hidden");
    return;
  }
  setStatus("wildfires", "loading", "Refreshing NASA EONET wildfires…");
  try {
    wildfires = await loadWildfires();
    feedUpdated.wildfires = Date.now();
    setStatus("wildfires", "ok", `${wildfires.length} mapped fires · ${formatAge(feedUpdated.wildfires)}`);
  } catch (error) {
    setStatus(
      "wildfires",
      wildfires.length ? "stale" : "error",
      `EONET unavailable (${error instanceof Error ? error.message : "error"})`,
    );
  }
}

async function refreshHydro(): Promise<void> {
  if (!settings.layers.hydro) {
    setStatus("hydro", "idle", "Hidden");
    return;
  }
  setStatus("hydro", "loading", "Refreshing rivers and NOAA gauges…");
  try {
    if (!hydroMap) hydroMap = await loadHydroMap();
    floodGauges = await loadFloodGauges();
    feedUpdated.hydro = Date.now();
    setStatus(
      "hydro",
      "ok",
      `${floodGauges.length} action/flood gauges · ${formatAge(feedUpdated.hydro)}`,
    );
    void refreshLocalGauges();
  } catch (error) {
    setStatus(
      "hydro",
      floodGauges.length || hydroMap ? "stale" : "error",
      `Hydro feeds unavailable (${error instanceof Error ? error.message : "error"})`,
    );
  }
}

async function refreshLocalGauges(): Promise<void> {
  if (!settings.layers.hydro || camera.zoom < 4) {
    localGauges = [];
    lastGaugeBox = "";
    return;
  }
  const span = renderer.getVisibleSpan();
  const key = `${span.lonLeft.toFixed(1)}:${span.latBottom.toFixed(1)}:${span.lonSpan.toFixed(1)}`;
  if (key === lastGaugeBox && localGauges.length) return;
  try {
    localGauges = await loadLocalGauges({
      west: span.lonLeft,
      south: span.latBottom,
      east: span.lonRight,
      north: span.latTop,
    });
    lastGaugeBox = key;
  } catch {
    // Keep flood gauges visible if the local normal-stage query fails.
  }
}

function visibleGauges(): RiverGauge[] {
  if (camera.zoom < 4) return floodGauges;
  const seen = new Set(floodGauges.map((gauge) => gauge.id));
  return [...floodGauges, ...localGauges.filter((gauge) => !seen.has(gauge.id))];
}

async function refreshAircraft(): Promise<void> {
  if (!settings.layers.aircraft) {
    aircraft = [];
    setStatus("aircraft", "idle", "Off until zoomed in · OpenSky");
    return;
  }
  if (camera.zoom < AIRCRAFT_ZOOM) {
    aircraft = [];
    setStatus("aircraft", "idle", "Zoom in to load regional traffic");
    return;
  }
  const span = renderer.getVisibleSpan();
  const key = `${span.lonLeft.toFixed(1)}:${span.latBottom.toFixed(1)}:${span.lonSpan.toFixed(1)}`;
  setStatus("aircraft", "loading", "Refreshing OpenSky traffic…");
  try {
    aircraft = await loadAircraft({
      lamin: Math.max(-85, span.latBottom),
      lomin: Math.max(-180, span.lonLeft),
      lamax: Math.min(85, span.latTop),
      lomax: Math.min(180, span.lonRight),
    });
    lastAircraftKey = key;
    feedUpdated.aircraft = Date.now();
    setStatus("aircraft", "ok", `${aircraft.length} aircraft · ${formatAge(feedUpdated.aircraft)}`);
  } catch (error) {
    const limited = error instanceof FeedError && error.status === 429;
    setStatus(
      "aircraft",
      "stale",
      limited
        ? "OpenSky rate-limited anonymous requests; showing last traffic"
        : "OpenSky unavailable from this network",
    );
  }
}

function visibleStorms(): StormTrack[] {
  const live = settings.layers.storms ? storms : [];
  return settings.layers.sampleStorm ? [...live, SAMPLE_STORM] : live;
}

function selectedCities(): CityClock[] {
  return settings.cities.length ? settings.cities : defaultCities();
}

function bindUi(): void {
  layersBtn.addEventListener("click", () => togglePanel());
  closePanel.addEventListener("click", () => togglePanel(false));
  fullscreenBtn.addEventListener("click", () => void toggleFullscreen());
  tvBtn.addEventListener("click", () => setTvMode(!tvMode));
  popupClose.addEventListener("click", hidePopup);
  hfChip.addEventListener("click", () => {
    hfPopover.hidden = !hfPopover.hidden;
    if (!hfPopover.hidden) renderSolarPopover();
  });
  hfClose.addEventListener("click", () => {
    hfPopover.hidden = true;
  });
  dxClear.addEventListener("click", () => clearDxPath());
  qthForm.addEventListener("submit", (event) => {
    event.preventDefault();
    settings.qth = sanitizeQth({
      callsign: qthCall.value,
      lat: Number(qthLat.value),
      lon: Number(qthLon.value),
    });
    applyQthForm();
    setStatus("qth", settings.layers.qth ? "ok" : "idle", qthMeta());
    if (dxPath) setDxTarget(dxPath.target);
    saveSettings();
  });
  zoomInBtn.addEventListener("click", () => zoomAt(viewCenter(), zoomStep()));
  zoomOutBtn.addEventListener("click", () => zoomAt(viewCenter(), 1 / zoomStep()));
  zoomResetBtn.addEventListener("click", () => {
    camera = createCamera();
    renderer.setCamera(camera);
    syncPanCursor();
    scheduleDetailRefresh(true);
  });
  radarOpacity.addEventListener("input", () => {
    settings.radarOpacity = Number(radarOpacity.value);
    saveSettings();
  });
  radarPlayBtn.addEventListener("click", () => {
    radarPlaying = !radarPlaying;
    updateRadarHud();
  });
  searchBtn.addEventListener("click", () => toggleSearch());
  searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => void runSearch(searchInput.value), 380);
  });
  editClocksBtn.addEventListener("click", () => openClockModal());
  clockModalClose.addEventListener("click", () => {
    clockModal.hidden = true;
  });
  clockAddForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void addClockFromQuery(clockAddName.value);
  });

  document.querySelectorAll<HTMLInputElement>("input[data-layer]").forEach((input) => {
    input.addEventListener("change", () => {
      const id = input.dataset.layer as LayerId;
      settings.layers[id] = input.checked;
      if (id === "daynight") renderer.setDayNight(input.checked);
      if (id === "sky") renderer.setSky(input.checked);
      if (id === "borders") {
        setStatus("borders", input.checked ? "ok" : "idle", input.checked ? "Esri boundaries, places, and roads" : "Hidden");
      }
      if (id === "aurora") void refreshAurora();
      if (id === "wildfires") void refreshWildfires();
      if (id === "aircraft") void refreshAircraft();
      if (id === "hydro") void refreshHydro();
      if (id === "solarHf") void refreshSolarHf();
      if (id === "currents") {
        setStatus("currents", input.checked ? "ok" : "idle", input.checked ? "Warm coral and cold cyan surface currents" : "Hidden");
      }
      if (id === "qth") setStatus("qth", input.checked ? "ok" : "idle", input.checked ? qthMeta() : "Hidden");
      if (id === "dxPath") canvas.classList.toggle("dx-tool", input.checked);
      if (id === "radar") updateRadarHud();
      if (id === "clouds") {
        setStatus("clouds", input.checked ? "ok" : "idle", input.checked ? "NASA GIBS satellite clouds" : "Hidden");
      }
      syncDetailEnabled();
      saveSettings();
      scheduleDetailRefresh(true);
    });
  });

  document.querySelectorAll<HTMLInputElement>("input[name='quake-mag']").forEach((input) => {
    input.addEventListener("change", () => {
      if (!input.checked) return;
      settings.quakeMinMag = Number(input.value) as QuakeMagFilter;
      saveSettings();
      void refreshQuakes();
    });
  });

  bindMapGestures();
  bindTvMode();

  document.addEventListener("fullscreenchange", () => {
    fullscreenBtn.textContent = document.fullscreenElement ? "Exit full screen" : "Fullscreen";
  });

  window.addEventListener("keydown", (event) => {
    const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
    if (event.key === "Escape") {
      hidePopup();
      toggleSearch(false);
      clockModal.hidden = true;
      hfPopover.hidden = true;
      currentTip.hidden = true;
      return;
    }
    if (typing) return;
    if (event.key === "/") {
      event.preventDefault();
      toggleSearch(true);
    }
    if (event.key === "t" || event.key === "T") setTvMode(!tvMode);
    if (event.key === "l" || event.key === "L") togglePanel();
    if (event.key === "f" || event.key === "F") void toggleFullscreen();
    if (event.key === "+" || event.key === "=") zoomAt(viewCenter(), zoomStep());
    if (event.key === "-" || event.key === "_") zoomAt(viewCenter(), 1 / zoomStep());
    if (event.key === "0") {
      camera = createCamera();
      renderer.setCamera(camera);
      syncPanCursor();
      scheduleDetailRefresh(true);
    }
  });
}

function bindTvMode(): void {
  const wake = () => {
    if (!tvMode) return;
    document.body.classList.remove("tv-idle");
    window.clearTimeout(tvIdleTimer);
    tvIdleTimer = window.setTimeout(() => {
      if (tvMode) document.body.classList.add("tv-idle");
    }, TV_IDLE_MS);
  };
  window.addEventListener("pointermove", wake);
  window.addEventListener("pointerdown", wake);
  window.addEventListener("keydown", wake);
  window.addEventListener("wheel", wake, { passive: true });
}

function setTvMode(enabled: boolean): void {
  tvMode = enabled;
  document.body.classList.toggle("tv-mode", enabled);
  document.body.classList.remove("tv-idle");
  tvBtn.setAttribute("aria-pressed", String(enabled));
  tvBtn.textContent = enabled ? "Exit TV" : "TV Mode";
  window.clearTimeout(tvIdleTimer);
  if (!enabled) return;
  togglePanel(false);
  toggleSearch(false);
  hidePopup();
  hfPopover.hidden = true;
  currentTip.hidden = true;
  clockModal.hidden = true;
  tvIdleTimer = window.setTimeout(() => {
    if (tvMode) document.body.classList.add("tv-idle");
  }, TV_IDLE_MS);
}

function bindMapGestures(): void {
  let dragging = false;
  let moved = false;
  let lastX = 0;
  let lastY = 0;
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let lastTap = 0;

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const point = eventPoint(event.clientX, event.clientY);
      const factor = Math.exp(-event.deltaY * 0.0018);
      zoomAt(point, factor);
    },
    { passive: false },
  );

  canvas.addEventListener("dblclick", (event) => {
    event.preventDefault();
    zoomAt(eventPoint(event.clientX, event.clientY), 1.8);
  });

  canvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch" && event.isPrimary === false) return;
    dragging = true;
    moved = false;
    lastClickShift = event.shiftKey;
    lastX = event.clientX;
    lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add("dragging");
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!dragging) {
      updateCurrentHover(event.clientX, event.clientY);
      return;
    }
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    if (Math.hypot(dx, dy) > 3) moved = true;
    if (camera.zoom > MIN_ZOOM) panBy(dx, dy);
    lastX = event.clientX;
    lastY = event.clientY;
  });

  const endPointer = (event: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    canvas.classList.remove("dragging");
    if (moved) return;
    const now = Date.now();
    if (event.pointerType === "touch" && now - lastTap < 320) {
      zoomAt(eventPoint(event.clientX, event.clientY), 1.8);
      lastTap = 0;
      return;
    }
    lastTap = now;
    handleMapClick(event.clientX, event.clientY, lastClickShift || event.shiftKey);
  };

  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", () => {
    dragging = false;
    canvas.classList.remove("dragging");
  });

  canvas.addEventListener(
    "touchstart",
    (event) => {
      if (event.touches.length === 2) {
        pinchStartDist = touchDistance(event.touches);
        pinchStartZoom = camera.zoom;
        const mid = touchMidpoint(event.touches);
        lastX = mid.x;
        lastY = mid.y;
      }
    },
    { passive: true },
  );

  canvas.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length !== 2 || pinchStartDist <= 0) return;
      event.preventDefault();
      const dist = touchDistance(event.touches);
      const mid = touchMidpoint(event.touches);
      const targetZoom = pinchStartZoom * (dist / pinchStartDist);
      zoomTo(eventPoint(mid.x, mid.y), targetZoom);
      const panX = mid.x - lastX;
      const panY = mid.y - lastY;
      if (camera.zoom > MIN_ZOOM) panBy(panX, panY);
      lastX = mid.x;
      lastY = mid.y;
    },
    { passive: false },
  );

  canvas.addEventListener("touchend", () => {
    pinchStartDist = 0;
  });
}

function handleMapClick(clientX: number, clientY: number, shiftKey = false): void {
  const point = eventPoint(clientX, clientY);
  if (!renderer.pointInMap(point.x, point.y)) {
    hidePopup();
    return;
  }
  if (shiftKey || settings.layers.dxPath) {
    setDxTarget(renderer.screenToLonLat(point.x, point.y));
    hidePopup();
    return;
  }
  const hit = nearestHit(renderer.getHits(), point.x, point.y);
  if (hit) {
    showPopup(hit, clientX, clientY);
    return;
  }
  const current = settings.layers.currents ? renderer.hitCurrent(point.x, point.y) : null;
  if (current) {
    popup.hidden = false;
    popup.style.left = `${Math.min(window.innerWidth - 340, Math.max(12, clientX + 12))}px`;
    popup.style.top = `${Math.min(window.innerHeight - 220, Math.max(56, clientY + 12))}px`;
    popupBody.innerHTML = `<h2>${escapeHtml(current.name)}</h2>
      <p>${current.kind === "warm" ? "Warm current" : "Cold current"}</p>`;
    return;
  }
  hidePopup();
}

function eventPoint(clientX: number, clientY: number): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

function viewCenter(): { x: number; y: number } {
  const box = renderer.getMapBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function zoomStep(): number {
  return camera.zoom > 40 ? 1.7 : 1.35;
}

function zoomAt(point: { x: number; y: number }, factor: number): void {
  zoomTo(point, camera.zoom * factor);
}

function zoomTo(point: { x: number; y: number }, nextZoom: number): void {
  const view = renderer.getView();
  const hit = renderer.pointInMap(point.x, point.y) ? point : viewCenter();
  const before = renderer.screenToLonLat(hit.x, hit.y);
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom));
  const nextCamera = { zoom, centerLon: camera.centerLon, centerLat: camera.centerLat };
  const nextBox = rendererBoxFor(view, nextCamera);
  const span = visibleSpan(nextCamera, nextBox);
  const fx = (hit.x - nextBox.x) / nextBox.width;
  const fy = (hit.y - nextBox.y) / nextBox.height;
  camera = clampCamera(
    {
      zoom,
      centerLon: before.lon + span.lonSpan / 2 - fx * span.lonSpan,
      centerLat: before.lat - span.latSpan / 2 + fy * span.latSpan,
    },
    nextBox,
  );
  renderer.setCamera(camera);
  syncPanCursor();
  scheduleDetailRefresh();
  if (settings.layers.hydro) void refreshLocalGauges();
  if (settings.layers.aircraft && camera.zoom >= AIRCRAFT_ZOOM) {
    const spanNow = renderer.getVisibleSpan();
    const key = `${spanNow.lonLeft.toFixed(1)}:${spanNow.latBottom.toFixed(1)}:${spanNow.lonSpan.toFixed(1)}`;
    if (key !== lastAircraftKey) void refreshAircraft();
  }
}

function panBy(dx: number, dy: number): void {
  const box = renderer.getMapBox();
  const span = visibleSpan(camera, box);
  camera = clampCamera(
    {
      zoom: camera.zoom,
      centerLon: camera.centerLon - (dx / box.width) * span.lonSpan,
      centerLat: camera.centerLat + (dy / box.height) * span.latSpan,
    },
    box,
  );
  renderer.setCamera(camera);
  scheduleDetailRefresh();
  if (settings.layers.hydro) void refreshLocalGauges();
}

function flyTo(lon: number, lat: number, zoom: number): void {
  const start = { ...camera };
  const target = clampCamera({ zoom, centerLon: lon, centerLat: lat }, renderer.getMapBox());
  const started = performance.now();
  window.cancelAnimationFrame(flyFrame);
  const step = (now: number) => {
    const t = Math.min(1, (now - started) / 900);
    const eased = t * t * (3 - 2 * t);
    camera = clampCamera(
      {
        zoom: start.zoom + (target.zoom - start.zoom) * eased,
        centerLon: start.centerLon + shortestLonDelta(start.centerLon, target.centerLon) * eased,
        centerLat: start.centerLat + (target.centerLat - start.centerLat) * eased,
      },
      renderer.getMapBox(),
    );
    renderer.setCamera(camera);
    syncPanCursor();
    if (t < 1) flyFrame = window.requestAnimationFrame(step);
    else {
      scheduleDetailRefresh(true);
      if (settings.layers.hydro) void refreshLocalGauges();
      if (settings.layers.aircraft) void refreshAircraft();
    }
  };
  flyFrame = window.requestAnimationFrame(step);
}

function shortestLonDelta(from: number, to: number): number {
  let delta = to - from;
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;
  return delta;
}

function rendererBoxFor(view: { width: number; height: number }, next: Camera) {
  return mapBoxForView(view, next);
}

function syncPanCursor(): void {
  canvas.classList.toggle("pannable", camera.zoom > MIN_ZOOM);
}

function touchDistance(touches: TouchList): number {
  const a = touches[0];
  const b = touches[1];
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

function touchMidpoint(touches: TouchList): { x: number; y: number } {
  return {
    x: (touches[0].clientX + touches[1].clientX) / 2,
    y: (touches[0].clientY + touches[1].clientY) / 2,
  };
}

function togglePanel(force?: boolean): void {
  const open = force ?? layerPanel.hidden;
  layerPanel.hidden = !open;
  layersBtn.setAttribute("aria-expanded", String(open));
}

function toggleSearch(force?: boolean): void {
  const open = force ?? searchPanel.hidden;
  searchPanel.hidden = !open;
  searchBtn.setAttribute("aria-expanded", String(open));
  if (open) searchInput.focus();
}

async function runSearch(query: string): Promise<void> {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    searchResults.innerHTML = "";
    return;
  }
  try {
    const hits = await searchPlaces(trimmed);
    searchResults.innerHTML = hits
      .map(
        (hit) =>
          `<button type="button" data-hit="${hit.id}">${escapeHtml(hit.name)}<br><span>${escapeHtml(hit.detail)}</span></button>`,
      )
      .join("");
    searchResults.querySelectorAll<HTMLButtonElement>("button[data-hit]").forEach((button) => {
      button.addEventListener("click", () => {
        const hit = hits.find((item) => item.id === button.dataset.hit);
        if (hit) flyToHit(hit);
      });
    });
  } catch {
    searchResults.innerHTML = `<p class="meta">Search unavailable</p>`;
  }
}

function flyToHit(hit: SearchHit): void {
  const lonSpan = Math.max(0.04, Math.abs(hit.east - hit.west) * 1.35);
  const zoom = Math.min(MAX_ZOOM, Math.max(8, 360 / lonSpan));
  flyTo(hit.lon, hit.lat, zoom);
  toggleSearch(false);
}

async function addClockFromQuery(query: string): Promise<void> {
  const trimmed = query.trim();
  if (!trimmed) return;
  const catalog = CITY_CATALOG.find((city) => city.name.toLowerCase() === trimmed.toLowerCase());
  if (catalog) {
    addCity(catalog);
    clockAddName.value = "";
    return;
  }
  try {
    const hits = await searchPlaces(trimmed);
    const hit = hits[0];
    if (!hit) return;
    const timeZone = hit.timeZone || (await lookupTimeZone(hit.lat, hit.lon));
    addCity(cityFromSearch(hit.name, hit.lat, hit.lon, timeZone));
    clockAddName.value = "";
  } catch {
    clockAddName.setCustomValidity("Could not find that place");
    clockAddName.reportValidity();
    clockAddName.setCustomValidity("");
  }
}

function addCity(city: CityClock): void {
  if (settings.cities.some((item) => item.id === city.id)) return;
  if (settings.cities.length >= 8) return;
  settings.cities = [...settings.cities, city];
  settings.cityIds = settings.cities.map((item) => item.id);
  saveSettings();
  initCityToggles();
  renderClockModal();
}

function removeCity(id: string): void {
  if (settings.cities.length <= 1) return;
  settings.cities = settings.cities.filter((city) => city.id !== id);
  settings.cityIds = settings.cities.map((city) => city.id);
  saveSettings();
  initCityToggles();
  renderClockModal();
}

function openClockModal(): void {
  clockModal.hidden = false;
  renderClockModal();
}

function renderClockModal(): void {
  clockModalList.innerHTML = settings.cities
    .map(
      (city) => `<div class="clock-edit-row">
        <span>${escapeHtml(city.name)}</span>
        <button type="button" data-remove="${city.id}">Remove</button>
      </div>`,
    )
    .join("");
  clockModalList.querySelectorAll<HTMLButtonElement>("button[data-remove]").forEach((button) => {
    button.addEventListener("click", () => removeCity(button.dataset.remove ?? ""));
  });
}

async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    fullscreenBtn.textContent = "Fullscreen unavailable";
  }
}

function nearestHit(hits: HitTarget[], x: number, y: number): HitTarget | null {
  let best: HitTarget | null = null;
  let bestDist = Infinity;
  for (const hit of hits) {
    const dist = Math.hypot(hit.x - x, hit.y - y);
    if (dist <= hit.radius && dist < bestDist) {
      best = hit;
      bestDist = dist;
    }
  }
  return best;
}

function showPopup(hit: HitTarget, clientX: number, clientY: number): void {
  popup.hidden = false;
  popup.style.left = `${Math.min(window.innerWidth - 340, Math.max(12, clientX + 12))}px`;
  popup.style.top = `${Math.min(window.innerHeight - 220, Math.max(56, clientY + 12))}px`;
  openLaunchId = hit.kind === "launch" ? hit.id : null;

  if (hit.kind === "quake") {
    const quake = quakes.find((item) => item.id === hit.id);
    if (!quake) return;
    popupBody.innerHTML = `<h2>M${quake.mag.toFixed(1)} earthquake</h2>
      <p>${escapeHtml(quake.place)}</p>
      <p>Depth ${quake.depthKm.toFixed(1)} km</p>
      <p>${new Date(quake.time).toUTCString()}</p>
      <p><a href="${quake.url}" target="_blank" rel="noreferrer">USGS event page</a></p>`;
    return;
  }

  if (hit.kind === "storm") {
    const storm = visibleStorms().find((item) => item.id === hit.id);
    if (!storm) return;
    popupBody.innerHTML = `<h2>${escapeHtml(storm.name)}</h2>
      <p>${escapeHtml(storm.classification)}</p>
      <p>${escapeHtml(storm.basin)}</p>
      <p>${storm.windKt != null ? `${storm.windKt} kt` : "Wind n/a"}</p>
      <p>${storm.sample ? "Preview track for quiet basins" : storm.updated ?? "Live cyclone"}</p>`;
    return;
  }

  if (hit.kind === "iss" && issFix) {
    popupBody.innerHTML = `<h2>International Space Station</h2>
      <p>${issFix.lat.toFixed(2)}°, ${issFix.lon.toFixed(2)}°</p>
      <p>Altitude ${issFix.altitudeKm.toFixed(1)} km</p>
      <p>Speed ${Math.round(issFix.velocityKmh).toLocaleString()} km/h</p>
      <p>Status: ${issFix.visibility}</p>`;
    return;
  }

  if (hit.kind === "city") {
    const city = cityById(hit.id, settings.cities);
    if (!city) return;
    const now = new Date();
    const times = sunTimes(now, city.lat, city.lon);
    popupBody.innerHTML = `<h2>${escapeHtml(city.name)}</h2>
      <p>${formatCityTime(now, city.timeZone)} · ${escapeHtml(city.timeZone)}</p>
      <p>${formatCityDate(now, city.timeZone)}</p>
      <p>Sunrise ${formatSunClock(times.sunrise, city.timeZone)} · Sunset ${formatSunClock(times.sunset, city.timeZone)}</p>`;
    return;
  }

  if (hit.kind === "fire") {
    const fire = wildfires.find((item) => item.id === hit.id);
    if (!fire) return;
    popupBody.innerHTML = `<h2>${escapeHtml(fire.name)}</h2>
      <p>${escapeHtml(new Date(fire.date).toUTCString())}</p>
      <p>${fire.acres != null ? `${Math.round(fire.acres).toLocaleString()} acres` : "Size n/a"}</p>
      <p><a href="${escapeHtml(fire.sourceUrl)}" target="_blank" rel="noreferrer">Source report</a></p>`;
    return;
  }

  if (hit.kind === "gauge") {
    const gauge = visibleGauges().find((item) => item.id === hit.id);
    if (!gauge) return;
    const stage =
      gauge.stage == null ? "n/a" : `${gauge.stage.toFixed(2)} ${gauge.stageUnit}`;
    const flow =
      gauge.flow == null ? "" : `<p>Flow ${gauge.flow.toFixed(2)} ${escapeHtml(gauge.flowUnit)}</p>`;
    const placeBits = [];
    if (gauge.location && gauge.location !== gauge.river) placeBits.push(gauge.location);
    if (gauge.state) placeBits.push(gauge.state);
    const place = placeBits.join(", ") || "United States";
    popupBody.innerHTML = `<h2>${escapeHtml(gauge.river)}</h2>
      <p>${escapeHtml(place)}</p>
      <p>Stage ${escapeHtml(stage)}</p>
      ${flow}
      <p>${escapeHtml(floodLabel(gauge.status))}</p>
      <p>Observed ${escapeHtml(gauge.observedAt || "n/a")}</p>
      <p><a href="${escapeHtml(gauge.url)}" target="_blank" rel="noreferrer">NOAA NWPS gauge page</a></p>`;
    return;
  }

  if (hit.kind === "aircraft") {
    const plane = aircraft.find((item) => item.id === hit.id);
    if (!plane) return;
    const altitude = plane.altitudeM == null ? "n/a" : `${Math.round(plane.altitudeM).toLocaleString()} m`;
    const speed = plane.speedMs == null ? "n/a" : `${Math.round(plane.speedMs * 1.94384)} kt`;
    popupBody.innerHTML = `<h2>${escapeHtml(plane.callsign)}</h2>
      <p>${escapeHtml(plane.country)}</p>
      <p>Altitude ${altitude}</p>
      <p>Ground speed ${speed}</p>`;
    return;
  }

  if (hit.kind === "sun") {
    const sun = subsolarPoint(new Date());
    popupBody.innerHTML = `<h2>Sun</h2>
      <p>Subsolar point ${sun.lat.toFixed(2)}°, ${sun.lon.toFixed(2)}°</p>`;
    return;
  }

  if (hit.kind === "moon") {
    const moon = sublunarPoint(new Date());
    popupBody.innerHTML = `<h2>Moon</h2>
      <p>${moon.phaseName}</p>
      <p>${Math.round(moon.illumination * 100)}% illuminated</p>
      <p>Sublunar point ${moon.lat.toFixed(2)}°, ${moon.lon.toFixed(2)}°</p>`;
    return;
  }

  if (hit.kind === "qth") {
    const grid = maidenhead(settings.qth.lat, settings.qth.lon, 6);
    popupBody.innerHTML = `<h2>${escapeHtml(settings.qth.callsign || "QTH")}</h2>
      <p>QTH ${escapeHtml(grid)}</p>
      <p>${settings.qth.lat.toFixed(4)}°, ${settings.qth.lon.toFixed(4)}°</p>
      <p>Home station for DX paths and ISS AOS</p>`;
    return;
  }

  if (hit.kind === "current") {
    const current = OCEAN_CURRENTS.find((item) => item.id === hit.id);
    if (!current) return;
    popupBody.innerHTML = `<h2>${escapeHtml(current.name)}</h2>
      <p>${current.kind === "warm" ? "Warm current" : "Cold current"}</p>`;
    return;
  }

  if (hit.kind === "launch") {
    refreshLaunchPopup();
  }
}

function refreshLaunchPopup(): void {
  const launch = launches.find((item) => item.id === openLaunchId);
  if (!launch) return;
  const windowStamp = formatLaunchWindow(launch);
  const webcast = launch.webcastUrl
    ? `<p><a href="${escapeHtml(launch.webcastUrl)}" target="_blank" rel="noreferrer">${launch.webcastLive ? "Watch live webcast" : "Official webcast"}</a></p>`
    : "<p>Webcast link not posted yet</p>";
  popupBody.innerHTML = `<h2>${escapeHtml(launch.name)}</h2>
    <p>${escapeHtml(launch.vehicle)}</p>
    <p>${escapeHtml(launch.padName)} · ${escapeHtml(launch.location)}</p>
    <p>Local: ${escapeHtml(windowStamp.local)}</p>
    <p>${escapeHtml(windowStamp.utc)}</p>
    <p>${escapeHtml(formatTMinus(launch))}</p>
    <p>Status: ${escapeHtml(launch.statusAbbrev)} · ${escapeHtml(launch.statusName)}</p>
    ${webcast}`;
}

function hidePopup(): void {
  popup.hidden = true;
  openLaunchId = null;
}

function initCityToggles(): void {
  const selected = new Set(settings.cities.map((city) => city.id));
  const extras = settings.cities.filter((city) => !CITY_CATALOG.some((item) => item.id === city.id));
  cityToggles.innerHTML = [...CITY_CATALOG, ...extras]
    .map((city) => {
      const checked = selected.has(city.id) ? "checked" : "";
      return `<label><input type="checkbox" data-city="${city.id}" ${checked} /> ${escapeHtml(city.name)}</label>`;
    })
    .join("");
  cityToggles.querySelectorAll<HTMLInputElement>("input[data-city]").forEach((input) => {
    input.addEventListener("change", () => {
      const id = input.dataset.city ?? "";
      const city = cityById(id, settings.cities);
      if (!city) return;
      if (input.checked) addCity(city);
      else {
        removeCity(id);
        input.checked = settings.cities.some((item) => item.id === id);
      }
    });
  });
}

function applySettingsToUi(): void {
  document.querySelectorAll<HTMLInputElement>("input[data-layer]").forEach((input) => {
    const id = input.dataset.layer as LayerId;
    input.checked = settings.layers[id];
  });
  document.querySelectorAll<HTMLInputElement>("input[name='quake-mag']").forEach((input) => {
    input.checked = Number(input.value) === settings.quakeMinMag;
  });
  radarOpacity.value = String(settings.radarOpacity);
  applyQthForm();
  canvas.classList.toggle("dx-tool", settings.layers.dxPath);
  updateRadarHud();
}

function setStatus(id: string, status: FeedStatus, message: string): void {
  const dot = document.querySelector<HTMLElement>(`[data-status="${id}"]`);
  const meta = document.querySelector<HTMLElement>(`[data-meta="${id}"]`);
  if (dot) {
    dot.className = `dot ${status}`;
  }
  if (meta) meta.textContent = message;
}

function resize(): void {
  renderer.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio || 1, 2));
  camera = clampCamera(camera, renderer.getMapBox());
  renderer.setCamera(camera);
  scheduleDetailRefresh(true);
}

function syncDetailEnabled(): void {
  detailLayers.setEnabled({
    imagery: true,
    borders: settings.layers.borders,
    lights: settings.layers.daynight,
    radar: settings.layers.radar,
    clouds: settings.layers.clouds,
  });
}

function scheduleDetailRefresh(immediate = false): void {
  const run = () => {
    detailLayers.schedule(
      camera,
      renderer.getMapBox(),
      renderer.getVisibleSpan(),
      Math.min(window.devicePixelRatio || 1, 2),
      () => {
        renderer.setDetail(detailLayers.snapshot());
        renderer.markDirty();
        updateRadarHud();
      },
    );
  };
  if (immediate) run();
  else run();
}

function startRadarLoop(): void {
  window.clearInterval(radarTimer);
  radarTimer = window.setInterval(() => {
    if (!radarPlaying || !settings.layers.radar || radarFrames.length < 2) return;
    detailLayers.setRadarIndex(detailLayers.radarFrameIndex() + 1);
    updateRadarHud();
    void detailLayers.refreshRadarFrame(() => {
      renderer.setDetail(detailLayers.snapshot());
      updateRadarHud();
    });
  }, RADAR_STEP_MS);
}

function updateRadarHud(): void {
  radarControls.hidden = !settings.layers.radar;
  radarPlayBtn.textContent = radarPlaying ? "Pause" : "Play";
  radarPlayBtn.setAttribute("aria-label", radarPlaying ? "Pause radar loop" : "Play radar loop");
  const frameInfo = detailLayers.currentRadarFrame() ?? radarFrames.at(-1);
  if (!frameInfo) {
    radarStamp.textContent = "Radar --:-- UTC";
    return;
  }
  const stamp = new Date(frameInfo.time * 1000).toISOString().slice(11, 16);
  radarStamp.textContent = `${stamp} UTC · ${detailLayers.radarFrameIndex() + 1}/${Math.max(1, radarFrames.length)}`;
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const migrated = migrateCities(parsed);
    return {
      ...structuredClone(DEFAULT_SETTINGS),
      ...parsed,
      layers: { ...DEFAULT_SETTINGS.layers, ...(parsed.layers ?? {}) },
      cityIds: migrated.map((city) => city.id),
      cities: migrated,
      qth: sanitizeQth(parsed.qth ?? DEFAULT_SETTINGS.qth),
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

function persistClearedCallsign(raw: string | null): void {
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    if (storedCallsignRetired(parsed.qth?.callsign)) saveSettings();
  } catch {
    // Ignore unreadable storage; loadSettings already fell back to defaults.
  }
}

function migrateCities(parsed: Partial<AppSettings>): CityClock[] {
  if (parsed.cities?.length) {
    return parsed.cities.filter((city) => city?.id && city.name && city.timeZone);
  }
  const ids = parsed.cityIds?.length ? parsed.cityIds : defaultCities().map((city) => city.id);
  const cities = ids.map((id) => cityById(id)).filter((city): city is CityClock => Boolean(city));
  return cities.length ? cities : defaultCities();
}

function saveSettings(): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

async function refreshSolarHf(): Promise<void> {
  if (!settings.layers.solarHf) {
    hfChip.hidden = true;
    hfPopover.hidden = true;
    setStatus("solarHf", "idle", "Hidden");
    return;
  }
  setStatus("solarHf", "loading", "Refreshing NOAA SWPC solar flux and scales…");
  try {
    const [flux, scales, kp] = await Promise.all([
      loadSolarFlux(),
      loadNoaaScales(),
      kpReading ? Promise.resolve(kpReading) : loadKpIndex(),
    ]);
    solarFlux = flux;
    noaaScales = scales;
    kpReading = kp;
    feedUpdated.solarHf = Date.now();
    setStatus(
      "solarHf",
      "ok",
      `SFI ${Math.round(flux.flux)} · Kp ${kp.kp.toFixed(1)} · R${scales.r} S${scales.s} G${scales.g} · ${formatAge(feedUpdated.solarHf)}`,
    );
    updateSolarHud();
    if (!hfPopover.hidden) renderSolarPopover();
  } catch (error) {
    setStatus(
      "solarHf",
      solarFlux ? "stale" : "error",
      `SWPC unavailable (${error instanceof Error ? error.message : "error"})`,
    );
  }
}

function updateSolarHud(): void {
  hfChip.hidden = !settings.layers.solarHf || !solarFlux;
  if (!solarFlux) return;
  const kp = kpReading ? kpReading.kp.toFixed(1) : "--";
  hfSummary.textContent = `SFI ${Math.round(solarFlux.flux)} · Kp ${kp}`;
  hfScales.textContent = noaaScales
    ? `R${noaaScales.r} · S${noaaScales.s} · G${noaaScales.g}`
    : "Waiting for NOAA scales";
}

function renderSolarPopover(): void {
  if (!solarFlux) {
    hfBody.innerHTML = `<p>Waiting for NOAA SWPC…</p>`;
    return;
  }
  const kp = kpReading?.kp ?? 0;
  const bands = estimateHfBands(solarFlux.flux, kp, noaaScales?.r ?? 0);
  hfBody.innerHTML = `<p>SFI ${Math.round(solarFlux.flux)} · ${escapeHtml(solarFlux.time.replace("T", " "))} UTC</p>
    <p>Kp ${kpReading ? kpReading.kp.toFixed(1) : "n/a"} · ${escapeHtml(kpReading?.storm ?? "")}</p>
    <p>R${noaaScales?.r ?? "-"} ${escapeHtml(noaaScales?.rText ?? "")} · S${noaaScales?.s ?? "-"} ${escapeHtml(noaaScales?.sText ?? "")} · G${noaaScales?.g ?? "-"} ${escapeHtml(noaaScales?.gText ?? "")}</p>
    <table>
      <thead><tr><th>Band</th><th>Day</th><th>Night</th></tr></thead>
      <tbody>
        ${bands.map((band) => bandRow(band)).join("")}
      </tbody>
    </table>`;
}

function bandRow(band: HfBandOutlook): string {
  return `<tr><td>${escapeHtml(band.band)}</td><td class="${band.day.toLowerCase()}">${band.day}</td><td class="${band.night.toLowerCase()}">${band.night}</td></tr>`;
}

function setDxTarget(target: LonLat): void {
  dxPath = buildDxPath(settings.qth, target);
  dxCard.hidden = false;
  dxBody.innerHTML = `<p>${escapeHtml(qthOriginLabel(settings.qth, 6))} → ${escapeHtml(dxPath.grid)}</p>
    <p>Short path ${escapeHtml(formatAzimuth(dxPath.shortAzimuth))} · ${escapeHtml(formatDistance(dxPath.shortKm))}</p>
    <p>Long path ${escapeHtml(formatAzimuth(dxPath.longAzimuth))} · ${escapeHtml(formatDistance(dxPath.longKm))}</p>
    <p>${dxPath.target.lat.toFixed(2)}°, ${dxPath.target.lon.toFixed(2)}°</p>`;
}

function clearDxPath(): void {
  dxPath = null;
  dxCard.hidden = true;
}

function qthMeta(): string {
  return `${qthOriginLabel(settings.qth, 4)} · ${settings.qth.lat.toFixed(2)}°, ${settings.qth.lon.toFixed(2)}°`;
}

function applyQthForm(): void {
  qthCall.value = settings.qth.callsign;
  qthLat.value = String(settings.qth.lat);
  qthLon.value = String(settings.qth.lon);
}

function updateCurrentHover(clientX: number, clientY: number): void {
  if (!settings.layers.currents) {
    currentTip.hidden = true;
    return;
  }
  const point = eventPoint(clientX, clientY);
  const current = renderer.hitCurrent(point.x, point.y);
  if (!current) {
    currentTip.hidden = true;
    return;
  }
  currentTip.hidden = false;
  currentTip.textContent = `${current.name} · ${current.kind === "warm" ? "Warm" : "Cold"}`;
  currentTip.style.left = `${Math.min(window.innerWidth - 220, clientX + 14)}px`;
  currentTip.style.top = `${Math.min(window.innerHeight - 40, clientY + 14)}px`;
}

function formatUtc(date: Date): string {
  return date.toISOString().slice(11, 19);
}

function required<T extends Element>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`Missing ${selector}`);
  return node;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
