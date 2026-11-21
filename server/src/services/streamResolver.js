import "dotenv/config";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { liveballSource } from "./streamSources/liveballSource.js";
import { sportcastSource } from "./streamSources/sportcastSource.js";

// ---------------------------------------------------------------------------
// Stream resolver
// ---------------------------------------------------------------------------
// Aggregators are scraped on demand — only when a player window is opened — and
// every answer is cached, because the client retries whenever the modal is
// reopened and the upstream listings are heavy (0.1–0.5 MB each).
//
// Sources are interchangeable: a provider gets the match from our own feed and
// answers with [{ url, title, kind, source }]. "kind: embed" can be dropped into
// <iframe>, "kind: link" only into a new tab.

const PROVIDERS = {
  liveball: liveballSource,
  sportcast: sportcastSource,
};

const DEFAULT_PROVIDERS = "sportcast,liveball";
const DEFAULT_MIN_SCORE = 0.7;
const DEFAULT_WINDOW_MINUTES = 45;

const MATCH_CACHE_TTL_MS = 2 * 60 * 1000;
const ALIAS_CACHE_TTL_MS = 60 * 1000;
const PROVIDER_TIMEOUT_MS = 15000;

const ALIASES_FILE = join(process.cwd(), "stream-aliases.json");

const matchCache = new Map();
let aliasesCache = { value: {}, expiresAt: 0 };

const toNumber = (value, fallback) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const resolverConfig = () => {
  const enabled = process.env.STREAM_RESOLVER_DISABLED !== "1";

  const providers = String(process.env.STREAM_RESOLVER_PROVIDERS ?? DEFAULT_PROVIDERS)
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id in PROVIDERS);

  return {
    enabled,
    providers: providers.length ? providers : Object.keys(PROVIDERS),
    minScore: toNumber(process.env.STREAM_MATCH_MIN_SCORE, DEFAULT_MIN_SCORE),
    windowMinutes: toNumber(process.env.STREAM_MATCH_WINDOW_MINUTES, DEFAULT_WINDOW_MINUTES),
  };
};

// Manual pins: {"<matchId>": {"liveball": "/hockey/match/444956",
// "sportcast": "siti_fulhem_epl_11_tur_211126", "url": "<any iframe url>"}}.
// Re-read once a minute so the file can be edited without a restart.
const readAliases = async () => {
  if (aliasesCache.expiresAt > Date.now()) return aliasesCache.value;

  try {
    // BOM has to go: the file is edited by hand and PowerShell/Notepad write
    // UTF-8 with a byte-order mark, which JSON.parse rejects.
    const raw = await readFile(ALIASES_FILE, "utf8");
    aliasesCache = {
      value: JSON.parse(raw.replace(/^\uFEFF/, "")),
      expiresAt: Date.now() + ALIAS_CACHE_TTL_MS,
    };
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error("[streamResolver] cannot read stream-aliases.json:", error.message);
    }
    aliasesCache = { value: {}, expiresAt: Date.now() + ALIAS_CACHE_TTL_MS };
  }

  return aliasesCache.value;
};

const readCache = (key) => {
  const entry = matchCache.get(key);

  if (!entry) return null;

  if (entry.expiresAt <= Date.now()) {
    matchCache.delete(key);
    return null;
  }

  return entry.value;
};

const writeCache = (key, value) => {
  matchCache.set(key, { value, expiresAt: Date.now() + MATCH_CACHE_TTL_MS });
  return value;
};

// One dead aggregator must not delay the others: the race resolves with an empty
// list and the slow request is simply dropped.
const resolveWithProvider = async (provider, match, options) => {
  const timeout = new Promise((resolve) => setTimeout(() => resolve([]), PROVIDER_TIMEOUT_MS));

  try {
    const streams = await Promise.race([provider.resolve(match, options), timeout]);
    return Array.isArray(streams) ? streams : [];
  } catch (error) {
    console.error(`[streamResolver] ${provider.id} failed for ${match.id}:`, error.message);
    return [];
  }
};

export const resolveStreams = async (match, overrides = {}) => {
  const config = { ...resolverConfig(), ...overrides };
  if (!config.enabled) return { streams: [], providers: [], cached: false };

  const key = [match.id, match.homeTeam, match.awayTeam, match.startTime].join("|");
  const cached = readCache(key);
  if (cached) return { ...cached, cached: true };

  const aliases = await readAliases();
  const alias = aliases[match.id] ?? {};

  const results = await Promise.all(
    config.providers.map((id) =>
      resolveWithProvider(PROVIDERS[id], match, {
        minScore: config.minScore,
        windowMinutes: config.windowMinutes,
        alias: alias[id],
      }),
    ),
  );

  const streams = [];

  // A forced url beats everything: it is the user's explicit choice.
  if (alias.url) {
    streams.push({
      id: `alias:${match.id}`,
      url: alias.url,
      title: alias.title ?? "Трансляция (вручную)",
      kind: "embed",
      source: "manual",
      sourceUrl: alias.url,
      match: 1,
    });
  }

  for (const stream of results.flat()) {
    if (!stream?.url || streams.some((existing) => existing.url === stream.url)) continue;
    streams.push(stream);
  }

  const payload = { streams, providers: config.providers, cached: false };

  // Negatives are cached too: an unlisted match must not be re-scraped on every
  // modal open.
  return writeCache(key, payload);
};

export const clearResolverCache = () => {
  matchCache.clear();
};
