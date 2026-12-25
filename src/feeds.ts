export class FeedError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "FeedError";
    this.status = status;
  }
}

export async function fetchJson<T>(
  url: string,
  timeoutMs = 14000,
  headers: Record<string, string> = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers,
      cache: "no-store",
    });
    if (!response.ok) {
      throw new FeedError(`HTTP ${response.status} for ${url}`, response.status);
    }
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof FeedError) throw error;
    const message = error instanceof Error ? error.message : "Network error";
    throw new FeedError(message);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchText(
  url: string,
  timeoutMs = 14000,
  headers: Record<string, string> = {},
): Promise<string> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers,
      cache: "no-store",
    });
    if (!response.ok) {
      throw new FeedError(`HTTP ${response.status} for ${url}`, response.status);
    }
    return await response.text();
  } catch (error) {
    if (error instanceof FeedError) throw error;
    const message = error instanceof Error ? error.message : "Network error";
    throw new FeedError(message);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function loadImage(src: string, timeoutMs = 16000): Promise<HTMLImageElement> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(src, {
      signal: controller.signal,
      mode: "cors",
      cache: "force-cache",
    });
    if (!response.ok) {
      throw new FeedError(`HTTP ${response.status} for ${src}`, response.status);
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await decodeImage(objectUrl);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch (error) {
    if (error instanceof FeedError) throw error;
    const message = error instanceof Error ? error.message : "Network error";
    throw new FeedError(message);
  } finally {
    window.clearTimeout(timer);
  }
}

function decodeImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new FeedError(`Failed to decode ${src}`));
    image.src = src;
  });
}

export function formatAge(timestamp: number | null): string {
  if (!timestamp) return "never";
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return `${hours}h ago`;
}
