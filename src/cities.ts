import type { CityClock } from "./types";

export const CITY_CATALOG: CityClock[] = [
  { id: "elpaso", name: "El Paso", timeZone: "America/Denver", lat: 31.7619, lon: -106.485 },
  { id: "nyc", name: "New York", timeZone: "America/New_York", lat: 40.7128, lon: -74.006 },
  { id: "london", name: "London", timeZone: "Europe/London", lat: 51.5074, lon: -0.1278 },
  { id: "tokyo", name: "Tokyo", timeZone: "Asia/Tokyo", lat: 35.6762, lon: 139.6503 },
  { id: "la", name: "Los Angeles", timeZone: "America/Los_Angeles", lat: 34.0522, lon: -118.2437 },
  { id: "chicago", name: "Chicago", timeZone: "America/Chicago", lat: 41.8781, lon: -87.6298 },
  { id: "denver", name: "Denver", timeZone: "America/Denver", lat: 39.7392, lon: -104.9903 },
  { id: "sydney", name: "Sydney", timeZone: "Australia/Sydney", lat: -33.8688, lon: 151.2093 },
  { id: "dubai", name: "Dubai", timeZone: "Asia/Dubai", lat: 25.2048, lon: 55.2708 },
  { id: "saopaulo", name: "São Paulo", timeZone: "America/Sao_Paulo", lat: -23.5558, lon: -46.6396 },
];

export const DEFAULT_CITY_IDS = ["elpaso", "nyc", "london", "tokyo"];

export function cityById(id: string, cities: CityClock[] = CITY_CATALOG): CityClock | undefined {
  return cities.find((city) => city.id === id) ?? CITY_CATALOG.find((city) => city.id === id);
}

export function defaultCities(): CityClock[] {
  return DEFAULT_CITY_IDS.map((id) => cityById(id)).filter((city): city is CityClock => Boolean(city));
}

export function cityFromSearch(name: string, lat: number, lon: number, timeZone: string): CityClock {
  const id = `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${lat.toFixed(2)}-${lon.toFixed(2)}`;
  return { id, name, timeZone, lat, lon };
}

export function formatCityTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatCityDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
}
