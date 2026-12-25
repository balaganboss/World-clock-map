import type { LonLat } from "./types";

export type CurrentKind = "warm" | "cold";

export interface OceanCurrent {
  id: string;
  name: string;
  kind: CurrentKind;
  points: LonLat[];
}

function path(coords: Array<[number, number]>): LonLat[] {
  return coords.map(([lon, lat]) => ({ lon, lat }));
}

function unwrap(points: LonLat[]): LonLat[] {
  if (points.length === 0) return [];
  const out: LonLat[] = [{ ...points[0] }];
  for (let i = 1; i < points.length; i += 1) {
    let lon = points[i].lon;
    const prev = out[i - 1].lon;
    while (lon - prev > 180) lon -= 360;
    while (lon - prev < -180) lon += 360;
    out.push({ lon, lat: points[i].lat });
  }
  return out;
}

function wrapPoint(point: LonLat): LonLat {
  let lon = point.lon;
  while (lon > 180) lon -= 360;
  while (lon < -180) lon += 360;
  return { lon, lat: point.lat };
}

function smooth(points: LonLat[], samples = 8): LonLat[] {
  if (points.length < 2) return points;
  const unwrapped = unwrap(points);
  const out: LonLat[] = [];
  for (let i = 0; i < unwrapped.length - 1; i += 1) {
    const p0 = unwrapped[Math.max(0, i - 1)];
    const p1 = unwrapped[i];
    const p2 = unwrapped[i + 1];
    const p3 = unwrapped[Math.min(unwrapped.length - 1, i + 2)];
    for (let s = 0; s < samples; s += 1) {
      const t = s / samples;
      out.push(
        wrapPoint({
          lon: catmull(p0.lon, p1.lon, p2.lon, p3.lon, t),
          lat: catmull(p0.lat, p1.lat, p2.lat, p3.lat, t),
        }),
      );
    }
  }
  out.push(wrapPoint(unwrapped[unwrapped.length - 1]));
  return out;
}

function catmull(a: number, b: number, c: number, d: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
}

function current(id: string, name: string, kind: CurrentKind, coords: Array<[number, number]>): OceanCurrent {
  return { id, name, kind, points: smooth(path(coords), 7) };
}

/** Simplified major surface currents for a readable world overlay. */
export const OCEAN_CURRENTS: OceanCurrent[] = [
  current("gulf-stream", "Gulf Stream", "warm", [
    [-80.2, 24.6],
    [-79.4, 27.4],
    [-78.6, 30.2],
    [-76.8, 33.4],
    [-74.2, 36.2],
    [-70.4, 38.4],
    [-64.8, 40.2],
    [-57.5, 42.1],
    [-50.2, 43.4],
  ]),
  current("north-atlantic-drift", "North Atlantic Drift", "warm", [
    [-50.2, 43.4],
    [-42.0, 46.2],
    [-32.4, 49.1],
    [-22.6, 52.4],
    [-14.2, 55.6],
    [-8.4, 58.2],
    [-2.0, 60.4],
    [4.8, 62.6],
  ]),
  current("kuroshio", "Kuroshio", "warm", [
    [122.4, 22.6],
    [124.8, 25.4],
    [128.2, 28.6],
    [132.6, 31.4],
    [137.4, 34.2],
    [142.2, 36.4],
    [147.6, 38.2],
    [153.4, 39.6],
  ]),
  current("brazil", "Brazil Current", "warm", [
    [-34.6, -7.4],
    [-35.8, -12.6],
    [-38.4, -18.2],
    [-42.2, -23.6],
    [-46.8, -28.4],
    [-50.6, -33.2],
    [-53.4, -37.6],
  ]),
  current("agulhas", "Agulhas Current", "warm", [
    [36.8, -16.4],
    [35.2, -22.6],
    [32.6, -28.4],
    [28.4, -33.6],
    [24.2, -36.4],
    [20.4, -37.8],
    [18.2, -36.2],
  ]),
  current("north-equatorial-atlantic", "North Equatorial Current", "warm", [
    [-18.4, 14.6],
    [-28.6, 13.8],
    [-38.4, 13.2],
    [-48.2, 13.6],
    [-56.4, 14.8],
    [-62.8, 16.4],
  ]),
  current("north-equatorial-pacific", "North Equatorial Current", "warm", [
    [-118.4, 12.6],
    [-132.6, 12.2],
    [-148.4, 12.4],
    [-164.2, 13.1],
    [-178.6, 13.8],
    [168.4, 14.2],
    [154.2, 14.6],
    [140.6, 14.2],
    [128.4, 13.4],
  ]),
  current("south-equatorial-atlantic", "South Equatorial Current", "warm", [
    [8.4, -4.6],
    [-4.2, -4.2],
    [-16.8, -3.8],
    [-28.4, -4.4],
    [-36.6, -6.2],
    [-42.2, -8.4],
  ]),
  current("south-equatorial-pacific", "South Equatorial Current", "warm", [
    [-82.4, -4.8],
    [-98.6, -4.2],
    [-116.4, -3.8],
    [-134.2, -4.1],
    [-152.6, -4.6],
    [-170.4, -5.2],
    [172.8, -5.8],
    [156.4, -6.4],
    [142.2, -7.2],
  ]),
  current("east-australian", "East Australian Current", "warm", [
    [154.2, -18.4],
    [154.8, -24.2],
    [154.1, -29.6],
    [152.6, -34.4],
    [151.4, -38.6],
    [150.2, -42.2],
  ]),
  current("california", "California Current", "cold", [
    [-126.4, 48.2],
    [-125.6, 42.6],
    [-124.2, 37.4],
    [-122.4, 32.6],
    [-119.6, 28.2],
    [-116.8, 24.4],
    [-114.2, 21.6],
  ]),
  current("humboldt", "Humboldt / Peru Current", "cold", [
    [-75.4, -44.6],
    [-74.2, -38.4],
    [-73.6, -32.2],
    [-74.8, -26.4],
    [-77.2, -20.2],
    [-79.6, -14.4],
    [-81.4, -8.6],
    [-82.2, -4.2],
  ]),
  current("canary", "Canary Current", "cold", [
    [-10.2, 42.6],
    [-12.4, 36.4],
    [-14.8, 30.2],
    [-17.2, 24.6],
    [-18.6, 19.4],
    [-18.2, 15.2],
  ]),
  current("benguela", "Benguela Current", "cold", [
    [16.8, -34.6],
    [14.2, -30.2],
    [12.4, -25.4],
    [11.6, -20.2],
    [11.2, -15.4],
    [10.4, -10.6],
    [8.8, -6.2],
  ]),
  current("labrador", "Labrador Current", "cold", [
    [-58.4, 62.6],
    [-56.2, 58.4],
    [-54.6, 54.2],
    [-52.8, 50.4],
    [-51.4, 47.2],
    [-50.6, 44.6],
  ]),
  current("oyashio", "Oyashio", "cold", [
    [162.4, 54.6],
    [158.2, 50.4],
    [154.6, 46.8],
    [150.4, 43.6],
    [146.8, 41.2],
    [143.6, 39.4],
  ]),
  current("west-australian", "West Australian Current", "cold", [
    [112.4, -42.6],
    [112.8, -36.4],
    [112.2, -30.2],
    [111.6, -24.6],
    [112.4, -19.4],
    [114.2, -15.2],
  ]),
  current("acc", "Antarctic Circumpolar Current", "cold", [
    [-170, -56.4],
    [-140, -57.2],
    [-110, -56.6],
    [-80, -57.4],
    [-50, -56.2],
    [-20, -55.4],
    [10, -54.8],
    [40, -55.6],
    [70, -56.4],
    [100, -57.1],
    [130, -56.2],
    [160, -55.6],
    [179.2, -56.0],
  ]),
];

export function currentMidpoint(currentPath: OceanCurrent): LonLat {
  return currentPath.points[Math.floor(currentPath.points.length / 2)] ?? currentPath.points[0];
}
