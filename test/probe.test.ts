import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { ageFromHeader, parseCacheControl, parseValidators, pickVerdict } from "../src/probe.ts";
import { probeAll, probeUrl, readUrlList } from "../src/runner.ts";
import { formatRow, parseArgs } from "../src/cli.ts";

test("parseCacheControl keeps flags and numbers", () => {
  const control = parseCacheControl("public, max-age=600, s-maxage=120, no-cache");
  assert.equal(control.maxAge, 600);
  assert.equal(control.sMaxAge, 120);
  assert.equal(control.noCache, true);
  assert.equal(control.noStore, false);
  assert.equal(control.directives.get("public"), true);
});

test("parseCacheControl handles quoted values and junk", () => {
  const control = parseCacheControl('max-age="90", private="set-cookie"');
  assert.equal(control.maxAge, 90);
  assert.equal(control.directives.get("private"), "set-cookie");
  assert.equal(parseCacheControl("max-age=oops").maxAge, null);
  assert.equal(parseCacheControl("").maxAge, null);
  assert.equal(parseCacheControl(null).maxAge, null);
});

test("parseValidators flags weak etags", () => {
  const headers = new Headers({
    etag: 'W/"v7"',
    "last-modified": "Tue, 01 Apr 2025 10:00:00 GMT",
  });
  const validators = parseValidators(headers);
  assert.equal(validators.etag, 'W/"v7"');
  assert.equal(validators.weak, true);
  assert.equal(validators.lastModified, "Tue, 01 Apr 2025 10:00:00 GMT");
  assert.equal(parseValidators(new Headers()).etag, null);
});

test("pickVerdict puts no-store first", () => {
  assert.equal(pickVerdict(parseCacheControl("no-store, max-age=600"), 600, true), "uncacheable");
  assert.equal(pickVerdict(parseCacheControl("max-age=600"), 600, false), "fresh");
  assert.equal(pickVerdict(parseCacheControl("max-age=600"), -5, true), "revalidate");
  assert.equal(pickVerdict(parseCacheControl("max-age=600"), 0, true), "revalidate");
  assert.equal(pickVerdict(parseCacheControl(null), null, false), "unknown");
});

test("ageFromHeader ignores junk", () => {
  assert.equal(ageFromHeader("120"), 120);
  assert.equal(ageFromHeader("0"), 0);
  assert.equal(ageFromHeader("-3"), null);
  assert.equal(ageFromHeader("soon"), null);
  assert.equal(ageFromHeader(null), null);
});

test("readUrlList skips blanks and comments", () => {
  const urls = readUrlList("# header\n\nhttps://a.test/1\n  https://b.test/2  \n");
  assert.deepEqual(urls, ["https://a.test/1", "https://b.test/2"]);
});

test("parseArgs reads flags and rejects junk", () => {
  const options = parseArgs(["urls.txt", "--method", "get", "--concurrency", "8", "--json"]);
  assert.equal(options.file, "urls.txt");
  assert.equal(options.method, "GET");
  assert.equal(options.concurrency, 8);
  assert.equal(options.timeoutMs, 5000);
  assert.equal(options.json, true);
  assert.throws(() => parseArgs(["--method"]), /needs a value/);
  assert.throws(() => parseArgs(["a.txt", "b.txt"]), /exactly one/);
  assert.throws(() => parseArgs(["--concurrency", "99"]), /1-16/);
});

test("formatRow ends with the verdict", () => {
  const line = formatRow({
    url: "https://a.test/x",
    method: "HEAD",
    status: 200,
    maxAge: 60,
    sMaxAge: null,
    ageSeconds: 0,
    ttlSeconds: 60,
    etag: '"1"',
    lastModified: null,
    verdict: "fresh",
    error: null,
  });
  assert.ok(line.includes("https://a.test/x"));
  assert.ok(line.endsWith("fresh"));
});

test("probeUrl reads cache headers from a live server", async () => {
  const server = createServer((_request, response) => {
    response.setHeader("cache-control", "public, max-age=600");
    response.setHeader("etag", '"abc123"');
    response.setHeader("age", "60");
    response.statusCode = 200;
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  try {
    const result = await probeUrl(`http://127.0.0.1:${address.port}/thing`);
    assert.equal(result.status, 200);
    assert.equal(result.maxAge, 600);
    assert.equal(result.ttlSeconds, 540);
    assert.equal(result.etag, '"abc123"');
    assert.equal(result.verdict, "fresh");
    assert.equal(result.error, null);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("probeAll keeps input order", async () => {
  const server = createServer((request, response) => {
    const path = request.url ?? "/";
    response.setHeader("cache-control", path === "/slow" ? "max-age=10" : "max-age=20");
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  try {
    const base = `http://127.0.0.1:${address.port}`;
    const results = await probeAll([`${base}/slow`, `${base}/fast`], { concurrency: 2 });
    assert.equal(results.length, 2);
    assert.equal(results[0].maxAge, 10);
    assert.equal(results[1].maxAge, 20);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("probeUrl reports refused connections", async () => {
  const result = await probeUrl("http://127.0.0.1:1/nope", { timeoutMs: 500 });
  assert.equal(result.status, null);
  assert.equal(result.verdict, "unknown");
  assert.ok(result.error !== null);
});
