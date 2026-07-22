import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import type { ProbeResult } from "./probe.ts";
import { probeAll, readUrlList } from "./runner.ts";

export type CliOptions = {
  file: string;
  method: string;
  concurrency: number;
  timeoutMs: number;
  json: boolean;
};

const USAGE = [
  "usage: cacheprobe urls.txt [options]",
  "",
  "options:",
  "  --method <verb>     request method (default HEAD)",
  "  --concurrency <n>   parallel requests, 1-16 (default 4)",
  "  --timeout <ms>      per request timeout (default 5000)",
  "  --json              emit one JSON object per line",
  "  -h, --help          print this text",
].join("\n");

function need(argv: string[], index: number, flag: string): string {
  const value = argv[index];
  if (value === undefined || value.startsWith("-")) throw new Error(`${flag} needs a value`);
  return value;
}

export function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    file: "",
    method: "HEAD",
    concurrency: 4,
    timeoutMs: 5000,
    json: false,
  };
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") throw new Error("help");
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg === "--method") {
      options.method = need(argv, i + 1, arg).toUpperCase();
      i += 1;
      continue;
    }
    if (arg === "--concurrency") {
      const value = Number.parseInt(need(argv, i + 1, arg), 10);
      if (!Number.isFinite(value) || value < 1 || value > 16) {
        throw new Error("--concurrency must be 1-16");
      }
      options.concurrency = value;
      i += 1;
      continue;
    }
    if (arg === "--timeout") {
      const value = Number.parseInt(need(argv, i + 1, arg), 10);
      if (!Number.isFinite(value) || value < 100) {
        throw new Error("--timeout must be at least 100");
      }
      options.timeoutMs = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) throw new Error(`unknown flag ${arg}`);
    rest.push(arg);
  }
  if (rest.length !== 1) throw new Error("expected exactly one urls file");
  options.file = rest[0];
  return options;
}

function pad(value: string, width: number): string {
  return value.length >= width ? value.slice(0, width) : value.padEnd(width, " ");
}

export function formatRow(result: ProbeResult): string {
  const code = result.status === null ? "err" : String(result.status);
  const ttl = result.ttlSeconds === null ? "-" : String(result.ttlSeconds);
  const validator = result.etag ?? result.lastModified ?? "-";
  const cells = [
    pad(result.url, 44),
    pad(code, 4),
    pad(result.maxAge === null ? "-" : String(result.maxAge), 8),
    pad(ttl, 7),
    pad(validator, 18),
    result.verdict,
  ];
  return cells.join(" ").trimEnd();
}

export function formatTable(results: ProbeResult[]): string {
  const header = ["url", "code", "max-age", "ttl", "validator", "verdict"].join(" ");
  return [header, ...results.map(formatRow)].join("\n");
}

async function main(argv: string[]): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(argv);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "help") {
      process.stdout.write(`${USAGE}\n`);
      return 0;
    }
    process.stderr.write(`cacheprobe: ${message}\n${USAGE}\n`);
    return 2;
  }
  const text = await readFile(options.file, "utf8");
  const urls = readUrlList(text);
  if (urls.length === 0) {
    process.stderr.write("cacheprobe: no urls found in file\n");
    return 2;
  }
  const results = await probeAll(urls, {
    method: options.method,
    timeoutMs: options.timeoutMs,
    concurrency: options.concurrency,
  });
  if (options.json) {
    for (const result of results) process.stdout.write(`${JSON.stringify(result)}\n`);
  } else {
    process.stdout.write(`${formatTable(results)}\n`);
  }
  const failed = results.filter((result) => result.error !== null).length;
  process.stderr.write(`cacheprobe: ${results.length - failed} ok, ${failed} failed\n`);
  return failed === results.length ? 1 : 0;
}

if (process.argv[1] !== undefined && basename(process.argv[1]) === "cli.ts") {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
