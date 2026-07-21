import { ageFromHeader, parseCacheControl, parseValidators, pickVerdict } from "./probe.ts";
import type { ProbeResult } from "./probe.ts";

export type ProbeOptions = {
  method?: string;
  timeoutMs?: number;
};

export type BatchOptions = ProbeOptions & {
  concurrency?: number;
};

const DEFAULT_TIMEOUT_MS = 5000;
const USER_AGENT = "cacheprobe/0.1";

export function readUrlList(text: string): string[] {
  const urls: string[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    urls.push(trimmed);
  }
  return urls;
}

export async function probeUrl(url: string, options: ProbeOptions = {}): Promise<ProbeResult> {
  const method = (options.method ?? "HEAD").toUpperCase();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  try {
    const response = await fetch(url, {
      method,
      redirect: "follow",
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const control = parseCacheControl(response.headers.get("cache-control"));
    const validators = parseValidators(response.headers);
    const ageSeconds = ageFromHeader(response.headers.get("age"));
    const ttlSeconds = control.maxAge === null ? null : control.maxAge - (ageSeconds ?? 0);
    const hasValidator = validators.etag !== null || validators.lastModified !== null;
    return {
      url,
      method,
      status: response.status,
      maxAge: control.maxAge,
      sMaxAge: control.sMaxAge,
      ageSeconds,
      ttlSeconds,
      etag: validators.etag,
      lastModified: validators.lastModified,
      verdict: pickVerdict(control, ttlSeconds, hasValidator),
      error: null,
    };
  } catch (error) {
    return {
      url,
      method,
      status: null,
      maxAge: null,
      sMaxAge: null,
      ageSeconds: null,
      ttlSeconds: null,
      etag: null,
      lastModified: null,
      verdict: "unknown",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function probeAll(urls: string[], options: BatchOptions = {}): Promise<ProbeResult[]> {
  const limit = Math.max(1, Math.min(options.concurrency ?? 4, 16));
  const results: ProbeResult[] = [];
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < urls.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await probeUrl(urls[index], options);
    }
  };
  const size = Math.min(limit, urls.length);
  const workers: Promise<void>[] = [];
  for (let i = 0; i < size; i += 1) workers.push(worker());
  await Promise.all(workers);
  return results;
}
