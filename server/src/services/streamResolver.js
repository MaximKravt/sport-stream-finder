import "dotenv/config";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { liveballSource } from "./streamSources/liveballSource.js";
import { matchtvSource } from "./streamSources/matchtvSource.js";
import { setantaSource } from "./streamSources/setantaSource.js";
import { sportcastSource } from "./streamSources/sportcastSource.js";
import { sporttvSource } from "./streamSources/sporttvSource.js";
import { liveballEmbedUrl } from "./embedProxy.js";
import { hlsProxyEnabled, hlsProxyPath, isHlsStreamUrl } from "./hlsProxy.js";

// ---------------------------------------------------------------------------
// Stream resolver
// ---------------------------------------------------------------------------
// Aggregators are scraped on demand — only when a player window is opened — and
// every answer is cached, because the client retries whenever the modal is
// reopened and the upstream listings are heavy (0.1–0.5 MB each).
//
// Sources are interchangeable: a provider gets the match from our own feed and
// answers with [{ url, title, kind, source }]. "kind: embed" can be dropped into
// <iframe> or played as HLS, "kind: link" only into a new tab.

const PROVIDERS = {
  liveball: liveballSource,
  matchtv: matchtvSource,
  setanta: setantaSource,
  sportcast: sportcastSource,
  sporttv: sporttvSource,
};

// Порядок задаёт порядок в списке «Доступные трансляции», а плеер запускает
// первый поток автоматически. Sport-TV стоит первым: у него каналы холдинга
// «Матч ТВ» и КХЛ ТВ идут с CDN, а открытые зеркала из CATALOGUE отдают
// 1,5–2 Мбит/с и живой эфир на них захлёбывается. За ним идёт Setanta: это
// тоже прямой эфир канала, но 1080p (~3,8 Мбит/с), сверенный с программой
// передач hqtv.su. Соцсети из списка убраны совсем: эфиры YouTube и VK — это
// чужие рестримы, которые открываются «по ссылке в чате» и живут до первой
// жалобы, тогда как Sportcast, LiveBall, Sport-TV, телеканалы «Матч ТВ» и
// Setanta отдают поток сами.
const DEFAULT_PROVIDERS = "sporttv,setanta,sportcast,liveball,matchtv";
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

  // Порядок в списке: сначала эфир телеканала, который прямо сейчас показывает
  // именно этот матч (провайдер Матч ТВ сверяет поток с программой передач),
  // затем потоки остальных провайдеров в их порядке, в самом конце — внешние
  // страницы (kind: "link" — их нельзя открыть внутри плеера). Плеер запускает
  // первый поток сам, поэтому им не должна оказаться ссылка в новую вкладку.
  const rank = (stream) => {
    if (stream.kind === "link") return 3;
    if (stream.confirmed) return 0;
    return 1;
  };
  const ordered = [...streams].sort((a, b) => rank(a) - rank(b));

  // Ссылка для встраивания: у LiveBall это наш прокси, который отдаёт в плеер
  // только матч (ручные привязки в stream-aliases.json тоже попадают сюда).
  const embeddable = ordered.map((stream) => {
    const embedUrl = stream.embedUrl ?? liveballEmbedUrl(stream.url);
    return embedUrl ? { ...stream, embedUrl } : stream;
  });

  // HLS играет сам клиент, но манифест и сегменты идут через наш прокси:
  // часть зеркал не отдаёт CORS, проверяет Referer или живёт по http://
  // (на https-странице браузер такие запросы блокирует). playUrl — адрес
  // прокси; url остаётся прямым и служит запасным вариантом в плеере.
  const playable = embeddable.map((stream) =>
    hlsProxyEnabled() && isHlsStreamUrl(stream.url)
      ? { ...stream, playUrl: hlsProxyPath(stream.url) }
      : stream,
  );

  const payload = { streams: playable, providers: config.providers, cached: false };

  // Negatives are cached too: an unlisted match must not be re-scraped on every
  // modal open.
  return writeCache(key, payload);
};

export const clearResolverCache = () => {
  matchCache.clear();
};

// Прогрев на старте сервера: провайдеры, у которых есть тяжёлые каталоги, сами
// скачивают их заранее (см. warmUp в matchtvSource). Ошибки глушим: сервер не
// должен падать из-за недоступного чужого сайта — резолвер их и так переживает.
export const warmUpStreamProviders = () => {
  const { providers } = resolverConfig();

  for (const id of providers) {
    const provider = PROVIDERS[id];
    if (typeof provider?.warmUp !== "function") continue;

    Promise.resolve()
      .then(() => provider.warmUp())
      .catch((error) => console.error(`[streamResolver] ${id} warm-up failed:`, error.message));
  }
};
