import { FeedError, fetchJson } from "./feeds";
import type { SpaceXLaunch } from "./types";

const CACHE_KEY = "geochron-spacex-launches-v1";
const CACHE_TTL_MS = 15 * 60 * 1000;
const FEED_URL =
  "https://ll.thespacedevs.com/2.2.0/launch/upcoming/?lsp__name=SpaceX&limit=10&mode=detailed";

interface LaunchLibraryResponse {
  results: LaunchLibraryItem[];
}

interface LaunchLibraryItem {
  id: string;
  name: string;
  net: string | null;
  window_start: string | null;
  window_end: string | null;
  webcast_live?: boolean;
  status?: { name?: string; abbrev?: string };
  rocket?: { configuration?: { full_name?: string; name?: string } };
  mission?: { name?: string } | null;
  pad?: {
    name?: string;
    latitude?: number | string | null;
    longitude?: number | string | null;
    location?: { name?: string } | null;
  } | null;
  vidURLs?: Array<{ url?: string; type?: { name?: string } }>;
}

interface LaunchCache {
  fetchedAt: number;
  launches: SpaceXLaunch[];
}

export interface SpaceXLoadResult {
  launches: SpaceXLaunch[];
  fetchedAt: number;
  fromCache: boolean;
  stale: boolean;
}

export async function loadSpaceXLaunches(force = false): Promise<SpaceXLoadResult> {
  const cached = readCache();
  if (!force && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return { launches: cached.launches, fetchedAt: cached.fetchedAt, fromCache: true, stale: false };
  }

  try {
    const data = await fetchJson<LaunchLibraryResponse>(FEED_URL, 16000);
    const launches = data.results.map(parseLaunch).filter((launch) => launch !== null);
    const fetchedAt = Date.now();
    writeCache({ fetchedAt, launches });
    return { launches, fetchedAt, fromCache: false, stale: false };
  } catch (error) {
    if (cached) {
      return {
        launches: cached.launches,
        fetchedAt: cached.fetchedAt,
        fromCache: true,
        stale: true,
      };
    }
    if (error instanceof FeedError && error.status === 429) {
      throw new FeedError("Launch Library rate limit reached", 429);
    }
    throw error;
  }
}

export function nextLaunch(launches: SpaceXLaunch[], now = Date.now()): SpaceXLaunch | null {
  const ranked = [...launches].sort((a, b) => launchTime(a) - launchTime(b));
  return (
    ranked.find((launch) => launch.statusAbbrev === "In Flight") ??
    ranked.find((launch) => launchTime(launch) >= now - 30 * 60_000) ??
    ranked[0] ??
    null
  );
}

export function isHighlighted(launch: SpaceXLaunch, now = Date.now()): boolean {
  if (launch.statusAbbrev === "In Flight") return true;
  const t = launchTime(launch);
  return Number.isFinite(t) && t - now <= 60 * 60_000 && t - now >= -30 * 60_000;
}

export function formatTMinus(launch: SpaceXLaunch, now = Date.now()): string {
  if (launch.statusAbbrev === "In Flight") return "In Flight";
  const delta = launchTime(launch) - now;
  if (!Number.isFinite(delta)) return "TBD";
  const sign = delta >= 0 ? "-" : "+";
  const abs = Math.abs(delta);
  const days = Math.floor(abs / 86_400_000);
  const hours = Math.floor((abs % 86_400_000) / 3_600_000);
  const minutes = Math.floor((abs % 3_600_000) / 60_000);
  const seconds = Math.floor((abs % 60_000) / 1000);
  const clock = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return days > 0 ? `T${sign}${days}d ${clock}` : `T${sign}${clock}`;
}

export function formatLaunchWindow(launch: SpaceXLaunch): { local: string; utc: string } {
  const start = launch.windowStart ?? launch.net;
  const end = launch.windowEnd;
  if (!start) return { local: "Window TBD", utc: "Window TBD" };
  const startDate = new Date(start);
  const endDate = end ? new Date(end) : null;
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const local = `${formatStamp(startDate, localZone)}${endDate ? ` – ${formatStamp(endDate, localZone)}` : ""}`;
  const utc = `${formatStamp(startDate, "UTC")} – ${endDate ? formatStamp(endDate, "UTC") : "TBD"} UTC`;
  return { local, utc };
}

function parseLaunch(item: LaunchLibraryItem): SpaceXLaunch | null {
  const lat = Number(item.pad?.latitude);
  const lon = Number(item.pad?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const webcast =
    item.vidURLs?.find((video) => video.type?.name === "Official Webcast")?.url ??
    item.vidURLs?.find((video) => Boolean(video.url))?.url ??
    null;
  return {
    id: item.id,
    name: item.mission?.name || item.name,
    vehicle: item.rocket?.configuration?.full_name || item.rocket?.configuration?.name || "SpaceX vehicle",
    padName: item.pad?.name || "Unknown pad",
    location: item.pad?.location?.name || "Unknown location",
    lat,
    lon,
    net: item.net,
    windowStart: item.window_start,
    windowEnd: item.window_end,
    statusName: item.status?.name || "Unknown",
    statusAbbrev: item.status?.abbrev || "TBD",
    webcastUrl: webcast,
    webcastLive: Boolean(item.webcast_live),
  };
}

function launchTime(launch: SpaceXLaunch): number {
  return Date.parse(launch.net ?? launch.windowStart ?? "");
}

function formatStamp(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function readCache(): LaunchCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LaunchCache;
    if (!Array.isArray(parsed.launches) || typeof parsed.fetchedAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(cache: LaunchCache): void {
  localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
}
