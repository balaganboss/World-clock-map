export const MIN_ZOOM = 1;
/** High enough for Esri z18 street imagery on desktop and HiDPI phones. */
export const MAX_ZOOM = 60000;
export const DETAIL_ZOOM = 1.45;
export const AIRCRAFT_ZOOM = 3.2;
export const STREET_ZOOM = 900;

export interface Camera {
  zoom: number;
  centerLon: number;
  centerLat: number;
}

export interface VisibleSpan {
  lonLeft: number;
  lonRight: number;
  latTop: number;
  latBottom: number;
  lonSpan: number;
  latSpan: number;
}

export interface SpanBox {
  width: number;
  height: number;
}

export function createCamera(): Camera {
  return { zoom: 1, centerLon: 0, centerLat: 0 };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function visibleSpan(camera: Camera, box: SpanBox = { width: 2, height: 1 }): VisibleSpan {
  if (camera.zoom <= MIN_ZOOM + 1e-6) {
    return {
      lonLeft: -180,
      lonRight: 180,
      latTop: 90,
      latBottom: -90,
      lonSpan: 360,
      latSpan: 180,
    };
  }

  const lonSpan = Math.min(360, 360 / camera.zoom);
  const aspect = box.width > 0 ? box.height / box.width : 0.5;
  const latSpan = Math.min(180, lonSpan * aspect);
  return {
    lonLeft: camera.centerLon - lonSpan / 2,
    lonRight: camera.centerLon + lonSpan / 2,
    latTop: camera.centerLat + latSpan / 2,
    latBottom: camera.centerLat - latSpan / 2,
    lonSpan,
    latSpan,
  };
}

export function clampCamera(camera: Camera, box: SpanBox = { width: 2, height: 1 }): Camera {
  const zoom = clamp(camera.zoom, MIN_ZOOM, MAX_ZOOM);
  const span = visibleSpan({ ...camera, zoom }, box);
  const halfLon = span.lonSpan / 2;
  const halfLat = span.latSpan / 2;
  return {
    zoom,
    centerLon: zoom <= MIN_ZOOM ? 0 : clamp(camera.centerLon, -180 + halfLon, 180 - halfLon),
    centerLat: zoom <= MIN_ZOOM || span.latSpan >= 180 ? 0 : clamp(camera.centerLat, -90 + halfLat, 90 - halfLat),
  };
}

export function resetCamera(): Camera {
  return createCamera();
}

export function expandSpan(span: VisibleSpan, pad = 0.22): VisibleSpan {
  const lonPad = span.lonSpan * pad;
  const latPad = span.latSpan * pad;
  const lonLeft = Math.max(-180, span.lonLeft - lonPad);
  const lonRight = Math.min(180, span.lonRight + lonPad);
  const latTop = Math.min(90, span.latTop + latPad);
  const latBottom = Math.max(-90, span.latBottom - latPad);
  return {
    lonLeft,
    lonRight,
    latTop,
    latBottom,
    lonSpan: lonRight - lonLeft,
    latSpan: latTop - latBottom,
  };
}

export function spanContains(outer: VisibleSpan, inner: VisibleSpan, slack = 0.4): boolean {
  return (
    inner.lonLeft >= outer.lonLeft - slack &&
    inner.lonRight <= outer.lonRight + slack &&
    inner.latTop <= outer.latTop + slack &&
    inner.latBottom >= outer.latBottom - slack
  );
}
