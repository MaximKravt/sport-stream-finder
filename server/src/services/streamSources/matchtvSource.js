import axios from "axios";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { findBroadcasts, warmUpGuide } from "./matchtvGuide.js";

// ---------------------------------------------------------------------------
// Телеканалы «Матч ТВ»
// ---------------------------------------------------------------------------
// Четвёртый источник — прямые эфиры спортивных телеканалов холдинга «Матч ТВ»
// (Матч ТВ, Матч! Игра, Матч! Арена, Матч! Премьер, Матч! Страна, Матч! Боец,
// Матч! Футбол 1–3). Он нужен там, где страница матча
// агрегатора не играет, а Sportcast матч вообще не ведёт: матчей КХЛ в его
// ленте нет. Канал холдинга показывает те же матчи как обычный прямой эфир,
// поэтому здесь не нужно ни чужое плеерное окно, ни игра в «успей до
// закрытия»: поток отдаётся как HLS (.m3u8), который клиент играет сам
// через hls.js (манифест и сегменты идут через наш /api/hls).
//
// КХЛ ТВ из списка каналов убран, а КХЛ Прайм остался только ради ручной
// привязки в tv-channels.json: открытых зеркал, пригодных для живого эфира, у
// этих каналов нет. Адрес КХЛ ТВ из CATALOGUE отвечал манифестом, но отдавал
// 1,6 Мбит/с при потоке 6,2 Мбит/с, и плеер стоял на буферизации, а второе
// зеркало не отвечало вовсе. С CDN оба канала отдаёт Sport-TV
// (sporttvSource.js), поэтому здесь остаются только каналы холдинга, сверенные
// с программой передач.
//
// Официальный плеер канала (video.matchtv.ru) для этого не годится: он привязан
// к стране зрителя и отвечает «на территории вашей страны видео недоступно».
// Поэтому берутся открытые интернет-зеркала каналов, а список зеркал собирается
// из трёх частей:
//
//   * CATALOGUE — проверенные руками адреса; они же задают имена каналов;
//   * server/tv-channels.json — ручные привязки: файл читается на ходу, поэтому
//     мёртвое зеркало можно заменить, не перезапуская сервер;
//   * каталог iptv-org (GET /iptv/countries/ru.m3u) — публичный список зеркал,
//     который обновляет сообщество; из него берутся потоки только тех каналов,
//     чьи id перечислены в поле feeds.
//
// Мёртвых зеркал в интернете заметно больше, чем живых, и адреса меняются, так
// что каждый берётся не на веру: перед выдачей сервер запрашивает у него
// манифест (нужны HTTP 200 и #EXTM3U), а результат проверки кэшируется.
//
// Главное правило — канал попадает в список только тогда, когда он в эту минуту
// действительно показывает наш матч. Программа берётся с сайта matchtv.ru
// (matchtvGuide.js): матч сопоставляется по названиям команд и времени начала
// с допуском ±30 минут. Совпадения нет — каналов холдинга в списке нет вовсе:
// «Матч ТВ» показывает далеко не каждую игру, и подставлять его эфир к любому
// матчу нельзя (в плеере оказалась бы чужая передача).

const IPTV_URL = "https://iptv-org.github.io/iptv/countries/ru.m3u";
const OVERRIDES_FILE = join(process.cwd(), "tv-channels.json");

const IPTV_CACHE_TTL_MS = 60 * 60 * 1000;
const OVERRIDES_CACHE_TTL_MS = 60 * 1000;
// Живость зеркала меняется нечасто, а проверка стоит запроса к чужому серверу.
const HEALTH_CACHE_TTL_MS = 5 * 60 * 1000;

const REQUEST_TIMEOUT_MS = 8000;
// Живое зеркало отвечает манифестом за 0,1–0,4 с, так что 3,5 с — уже с запасом.
// Держать больше незачем: каждый мёртвый адрес отнимает это время у открытия
// плеера, а мёртвых адресов в публичных списках большинство.
const HEALTH_TIMEOUT_MS = 3500;

// Сколько зеркал проверять у одного канала и сколько потоков отдавать в списке.
const MAX_PROBES_PER_CHANNEL = 4;
const DEFAULT_MAX_STREAMS = 3;
const DEFAULT_MIN_SCORE = 0.7;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Зеркала отдают манифест обычному браузерному клиенту, а CORS у панелей вещания
// открыт (Access-Control-Allow-Origin: *), поэтому hls.js тянет поток напрямую —
// прокси, как для LiveBall, тут не нужен.

// Каналы. `feeds` — id канала в каталоге iptv-org, откуда подтягиваются свежие
// зеркала; `mirrors` — адреса, проверенные вручную. Порядок здесь не важен:
// какие каналы показывать, решает программа передач (matchtvGuide.js). Канала
// КХЛ ТВ в списке нет — его отдаёт Sport-TV (sporttvSource.js), — а «КХЛ Прайм»
// остался ради ручной привязки в tv-channels.json.
const CATALOGUE = [
  {
    id: "khl-prime",
    name: "КХЛ Прайм",
    feeds: ["KHLPrime.ru"],
    // Живого зеркала сейчас нет: канал остаётся ради ручной привязки
    // в tv-channels.json.
    mirrors: [],
  },
  {
    id: "matchtv",
    name: "Матч ТВ",
    feeds: ["Match.ru", "MatchUltra.ru"],
    mirrors: [
      "http://tv.tuva.ru/machtv/index.m3u8",
      "http://45.132.87.69:8080/match/index.m3u8",
      "http://31.148.5.241/kanal_3/index.m3u8",
    ],
  },
  {
    id: "igra",
    name: "Матч! Игра",
    feeds: ["MatchIgra.ru"],
    mirrors: ["http://31.148.48.15/Match_Igra_HD/index.m3u8"],
  },
  {
    id: "arena",
    name: "Матч! Арена",
    feeds: ["MatchArena.ru"],
    mirrors: ["http://31.148.48.15/Match_Arena_HD/index.m3u8"],
  },
  {
    id: "premier",
    name: "Матч! Премьер",
    feeds: ["MatchPremier.ru"],
    mirrors: ["http://185.23.80.23:8080/MATCH_PREMIER/index.m3u8"],
  },
  {
    id: "strana",
    name: "Матч! Страна",
    feeds: ["MatchStrana.ru"],
    mirrors: ["http://31.148.48.15/Match_Strana/index.m3u8"],
  },
  {
    id: "boec",
    name: "Матч! Боец",
    feeds: ["MatchBoets.ru"],
    mirrors: ["http://stream.mcquack.net/112/index.m3u8"],
  },
  {
    id: "futbol-1",
    name: "Матч! Футбол 1",
    feeds: ["MatchFutbol1.ru"],
    mirrors: [],
  },
  {
    id: "futbol-2",
    name: "Матч! Футбол 2",
    feeds: ["MatchFutbol2.ru"],
    mirrors: [],
  },
  {
    id: "futbol-3",
    name: "Матч! Футбол 3",
    feeds: ["MatchFutbol3.ru"],
    mirrors: [],
  },
];

// Виды спорта, для которых имеет смысл искать канал в сетке matchtv.ru.
const HOLDING_SPORTS = {
  football: true,
  khl: true,
  nhl: true,
};

const cache = new Map();

const toNumber = (value, fallback) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const readCache = (key, ttl) => {
  const entry = cache.get(key);

  if (!entry) return null;

  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }

  return entry.value;
};

const writeCache = (key, value, ttl) => {
  cache.set(key, { value, expiresAt: Date.now() + ttl });
  return value;
};

const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []);

// Публичный плейлист страны: пары «#EXTINF с tvg-id» + адрес зеркала. id в
// каталоге пишут с уровнем качества («KHL.ru@SD»), поэтому суффикс отбрасываем
// и группируем по чистому id — ровно тому, что указан в поле feeds.
const parsePlaylist = (text) => {
  const byChannel = {};
  const lines = String(text).split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.startsWith("#EXTINF")) continue;

    const id = /tvg-id="([^"]+)"/i.exec(line)?.[1]?.split("@")[0];
    const url = (lines[index + 1] ?? "").trim();

    // Каналы без адреса и адреса, которые плеер не откроет (multicast udp,
    // rtmp, mms), пропускаем: проверка живости на них всё равно не ответит.
    if (!id || !/^https?:\/\//i.test(url)) continue;

    byChannel[id] ??= [];
    if (!byChannel[id].includes(url)) byChannel[id].push(url);
  }

  return byChannel;
};

// Публичный каталог зеркал: {"KHL.ru": ["http://…/KHL/index.m3u8", …]}.
// Отключается переменной STREAM_MATCHTV_DISCOVERY=0 — тогда остаются только
// адреса из CATALOGUE и tv-channels.json.
const fetchIptvMirrors = async () => {
  if (process.env.STREAM_MATCHTV_DISCOVERY === "0") return {};

  const cached = readCache(IPTV_URL, IPTV_CACHE_TTL_MS);
  if (cached) return cached;

  try {
    const response = await axios.get(IPTV_URL, {
      timeout: REQUEST_TIMEOUT_MS,
      headers: { "User-Agent": BROWSER_UA, Accept: "application/x-mpegURL, text/plain, */*" },
      // Плейлист нужен текстом: axios иначе попытается разобрать его как JSON.
      transformResponse: [(data) => data],
    });

    return writeCache(IPTV_URL, parsePlaylist(response.data), IPTV_CACHE_TTL_MS);
  } catch (error) {
    console.error("[matchtv] iptv-org playlist failed:", error.message);
    return writeCache(IPTV_URL, {}, IPTV_CACHE_TTL_MS);
  }
};

// Ручные привязки: {"khl": ["http://…"], "matchtv": "http://…"}. Файл читается
// на ходу, поэтому мёртвое зеркало лечится правкой, а не перезапуском сервера.
const readOverrides = async () => {
  const cached = readCache(OVERRIDES_FILE, OVERRIDES_CACHE_TTL_MS);
  if (cached) return cached;

  try {
    // BOM отбрасываем: файл правят вручную, а PowerShell пишет его с меткой.
    const raw = await readFile(OVERRIDES_FILE, "utf8");
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
    return writeCache(
      OVERRIDES_FILE,
      parsed && typeof parsed === "object" ? parsed : {},
      OVERRIDES_CACHE_TTL_MS,
    );
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error("[matchtv] cannot read tv-channels.json:", error.message);
    }

    return writeCache(OVERRIDES_FILE, {}, OVERRIDES_CACHE_TTL_MS);
  }
};


// Зеркало годится, если оно отвечает манифестом плейлиста. Читаем только начало
// ответа и сразу рвём соединение: живой эфир отдаётся бесконечно, поэтому
// «дочитать ответ» здесь нельзя, а axios-таймаут в Node считается по простою
// сокета и на медленно текущем потоке не срабатывает вовсе. Отсюда жёсткий
// дедлайн через AbortController — иначе одно зеркало держало весь провайдер
// дольше, чем резолвер готов ждать (проверено: 50 с вместо 15).
// Отрицательный ответ тоже кэшируется: мёртвый адрес не должен проверяться на
// каждый матч.
const isMirrorAlive = async (url) => {
  const key = `alive:${url}`;
  const cached = readCache(key, HEALTH_CACHE_TTL_MS);
  if (cached !== null) return cached;

  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  let response;

  try {
    response = await axios.get(url, {
      timeout: HEALTH_TIMEOUT_MS,
      signal: controller.signal,
      responseType: "stream",
      headers: { "User-Agent": BROWSER_UA, Accept: "*/*" },
      validateStatus: () => true,
    });

    if (response.status !== 200) {
      response.data?.destroy?.();
      return writeCache(key, false, HEALTH_CACHE_TTL_MS);
    }

    const alive = await new Promise((resolve) => {
      let seen = "";
      let settled = false;

      const finish = (value) => {
        if (settled) return;
        settled = true;
        response.data?.destroy?.();
        resolve(value);
      };

      // Манифест начинается с #EXTM3U: как только он виден, поток больше не нужен.
      response.data.on("data", (chunk) => {
        seen += chunk.toString("utf8");
        if (seen.includes("#EXTM3U")) finish(true);
        else if (seen.length > 4096) finish(false);
      });
      response.data.on("end", () => finish(seen.includes("#EXTM3U")));
      response.data.on("error", () => finish(false));
      response.data.on("aborted", () => finish(false));
    });

    return writeCache(key, alive, HEALTH_CACHE_TTL_MS);
  } catch {
    response?.data?.destroy?.();
    return writeCache(key, false, HEALTH_CACHE_TTL_MS);
  } finally {
    clearTimeout(deadline);
  }
};

// Зеркала канала проверяются параллельно, а берётся первое живое по порядку
// списка: так адрес в CATALOGUE означает «основной», следующий — «запасной».
const firstLiveMirror = async (urls) => {
  const probes = await Promise.all(
    urls.slice(0, MAX_PROBES_PER_CHANNEL).map(async (url, index) => ({
      url,
      index,
      alive: await isMirrorAlive(url),
    })),
  );

  const live = probes.filter((probe) => probe.alive).sort((a, b) => a.index - b.index);
  return live[0]?.url ?? null;
};

const unique = (list) =>
  [...new Set(list.map((url) => String(url).trim()).filter(Boolean))];

// Бюджет проверки делится между адресами, проверенными руками, и свежими из
// публичного каталога: половина каждому. Иначе устаревший CATALOGUE (четыре
// адреса на канал) занимал бы весь бюджет, и зеркало-замена из каталога никогда
// бы не проверялось — а мёртвые адреса как раз и живут в статическом списке.
const mirrorsFor = (channel, overrides, iptv) => {
  const manual = unique([...asList(overrides[channel.id]), ...channel.mirrors]);
  // Совпадения с ручным списком не нужны: адрес уже в первой половине бюджета.
  const discovered = unique(channel.feeds.flatMap((feed) => asList(iptv[feed]))).filter(
    (url) => !manual.includes(url),
  );

  const half = Math.ceil(MAX_PROBES_PER_CHANNEL / 2);
  const picked = [...manual.slice(0, half), ...discovered];

  // Если каталог ничего нового не знает, добор идёт из хвоста ручного списка.
  for (const url of manual.slice(half)) {
    if (picked.length >= MAX_PROBES_PER_CHANNEL) break;
    picked.push(url);
  }

  return picked.slice(0, MAX_PROBES_PER_CHANNEL);
};

// Названия передач длинные («Волейбол. Чемпионат России. Суперлига. Женщины.
// "Динамо" (Москва) - "Динамо-Ак Барс" (Казань) [6+]»), а в списке одна строка.
const trimTitle = (value, max = 70) => {
  const text = String(value).trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

const toStream = (channel, url, broadcast) => ({
  id: `matchtv:${channel.id}`,
  // Поток отдаётся как HLS: клиент играет его сам (манифест и сегменты идут
  // через /api/hls — часть зеркал не пускает браузер напрямую).
  url,
  title: broadcast
    ? `${channel.name} · ${trimTitle(broadcast.title)}`
    : `${channel.name} · прямой эфир канала`,
  kind: "embed",
  source: "matchtv",
  sourceUrl: url,
  channel: channel.name,
  // Совпала ли передача канала с матчем; null — только у ручной привязки
  // (ссылка или id канала из stream-aliases.json), где телепрограммы нет.
  match: broadcast?.score ?? null,
  // Признак для streamResolver: этот поток показывает именно наш матч.
  confirmed: Boolean(broadcast),
});

export const matchtvSource = {
  id: "matchtv",
  label: "Матч ТВ",
  supports: (sport) => Boolean(HOLDING_SPORTS[sport]),

  // Прогрев на старте сервера: программа передач и плейлист страны качаются
  // сразу, а не при первом открытии плеера. Само по себе это дешёво (два
  // запроса в параллель), зато первое открытие матча не ждёт лишние секунды.
  async warmUp() {
    await Promise.all([warmUpGuide(), fetchIptvMirrors(), readOverrides()]);
  },

  async resolve(match, { minScore = DEFAULT_MIN_SCORE, alias } = {}) {
    // Ручная привязка из stream-aliases.json: своя ссылка на поток или id
    // канала, если у матча есть только один запасной эфир.
    const forced = String(alias ?? "").trim();
    if (/^https?:\/\//i.test(forced)) {
      return [toStream({ id: "manual", name: "Трансляция (вручную)" }, forced, null)];
    }

    // Каналы холдинга — только те, что по сетке matchtv.ru показывают именно
    // этот матч. Ничего не нашлось — каналов холдинга в списке нет вовсе.
    const broadcasts = HOLDING_SPORTS[match.sport] ? await findBroadcasts(match, { minScore }) : [];
    const programme = new Map(broadcasts.map((broadcast) => [broadcast.alias, broadcast]));

    const ids =
      forced && CATALOGUE.some((channel) => channel.id === forced)
        ? [forced]
        : [...new Set(programme.keys())];

    if (!ids.length) return [];

    const [iptv, overrides] = await Promise.all([fetchIptvMirrors(), readOverrides()]);

    const channels = CATALOGUE.filter((channel) => ids.includes(channel.id));
    const broadcast = (
      await Promise.all(
        channels.map(async (channel) => ({
          channel,
          url: await firstLiveMirror(mirrorsFor(channel, overrides, iptv)),
        })),
      )
    ).filter((entry) => entry.url);

    const streams = broadcast.map(({ channel, url }) =>
      toStream(channel, url, programme.get(channel.id) ?? null),
    );

    // Сверенный с программой эфир идёт первым, привязанный вручную — после
    // него. Плеер запускает первый поток сам.
    return streams
      .sort((a, b) => Number(b.confirmed) - Number(a.confirmed))
      .slice(0, toNumber(process.env.STREAM_MATCHTV_MAX, DEFAULT_MAX_STREAMS));
  },
};

