export type Verdict = "fresh" | "revalidate" | "uncacheable" | "unknown";

export type Validators = {
  etag: string | null;
  lastModified: string | null;
  weak: boolean;
};

export type CacheControl = {
  directives: Map<string, string | true>;
  maxAge: number | null;
  sMaxAge: number | null;
  noStore: boolean;
  noCache: boolean;
  immutable: boolean;
};

export type ProbeResult = {
  url: string;
  method: string;
  status: number | null;
  maxAge: number | null;
  sMaxAge: number | null;
  ageSeconds: number | null;
  ttlSeconds: number | null;
  etag: string | null;
  lastModified: string | null;
  verdict: Verdict;
  error: string | null;
};

const TOKEN = /^[a-z0-9_-]+$/i;

function readSeconds(directives: Map<string, string | true>, name: string): number | null {
  const value = directives.get(name);
  if (typeof value !== "string") return null;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export function parseCacheControl(header: string | null | undefined): CacheControl {
  const directives = new Map<string, string | true>();
  if (header) {
    for (const raw of header.split(",")) {
      const part = raw.trim();
      if (part.length === 0) continue;
      const eq = part.indexOf("=");
      if (eq === -1) {
        const flag = part.toLowerCase();
        if (TOKEN.test(flag)) directives.set(flag, true);
        continue;
      }
      const key = part.slice(0, eq).trim().toLowerCase();
      if (!TOKEN.test(key)) continue;
      let value = part.slice(eq + 1).trim();
      if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
        value = value.slice(1, -1);
      }
      directives.set(key, value);
    }
  }
  return {
    directives,
    maxAge: readSeconds(directives, "max-age"),
    sMaxAge: readSeconds(directives, "s-maxage"),
    noStore: directives.has("no-store"),
    noCache: directives.has("no-cache"),
    immutable: directives.has("immutable"),
  };
}

export function parseValidators(headers: Headers): Validators {
  const etag = headers.get("etag");
  const lastModified = headers.get("last-modified");
  const cleanEtag = etag !== null && etag.trim().length > 0 ? etag.trim() : null;
  const cleanModified =
    lastModified !== null && lastModified.trim().length > 0 ? lastModified.trim() : null;
  return {
    etag: cleanEtag,
    lastModified: cleanModified,
    weak: cleanEtag !== null && cleanEtag.startsWith("W/"),
  };
}

export function ageFromHeader(header: string | null | undefined): number | null {
  if (!header) return null;
  const parsed = Number.parseInt(header, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export function pickVerdict(
  control: CacheControl,
  ttlSeconds: number | null,
  hasValidator: boolean,
): Verdict {
  if (control.noStore) return "uncacheable";
  if (control.noCache) return "revalidate";
  if (ttlSeconds !== null && ttlSeconds > 0) return "fresh";
  if (ttlSeconds !== null) return "revalidate";
  if (hasValidator) return "revalidate";
  return "unknown";
}
