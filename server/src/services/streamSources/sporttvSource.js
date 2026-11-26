import axios from "axios";
import { minutesBetween, nameScore } from "./nameMatching.js";

// ---------------------------------------------------------------------------
// Sport-TV.by
// ---------------------------------------------------------------------------
// Белорусский телегид спортивных трансляций. На странице раздела (/hokkey/,
// /futbol/) лежит расписание эфиров текущего дня: время начала трансляции по
// Минску, названия команд и ссылка на страницу передачи. На самой странице
// передачи стоит плеер Playerjs с прямой ссылкой на HLS:
//
//   https://live1.sport-tv.by/live/<канал>/playlist.m3u8?wmsAuthSign=…
//
// Подпись живёт 180 минут, а плеер появляется в разметке только тогда, когда
// эфир уже доступен: у прошедших и ещё не начавшихся передач блока file: нет.
// Поэтому источник не отдаёт мёртвую ссылку — он либо находит живой эфир, либо
// молчит, и остальные провайдеры отвечают сами.
//
// Ценность источника в том, чего нет у остальных: каналы холдинга «Матч ТВ» и
// КХЛ ТВ с КХЛ Прайм идут отсюда с CDN (десятки Мбит/с), тогда как открытые
// зеркала из CATALOGUE отдают 1,5–2 Мбит/с, и живой эфир на них захлёбывается.
//
// Сопоставление: время трансляции сравнивается с началом матча с допуском
// ±45 минут (телегид пишет начало эфира, а не свисток — обычно это на 10 минут
// раньше), а названия обеих команд должны найтись в заголовке передачи.
// Расписание у всех разделов одно, но страница берётся по виду спорта.

const HOST = "https://sport-tv.by";

// Раздел телегида по виду спорта.
const LISTINGS = {
  khl: "/hokkey/",
  nhl: "/hokkey/",
  football: "/futbol/",
};

const LISTING_CACHE_TTL_MS = 3 * 60 * 1000;
// Подпись потока живёт 180 минут, поэтому страницу можно держать в кэше
// недолго: плеер всё равно получает свежую ссылку при каждом открытии матча.
const PAGE_CACHE_TTL_MS = 60 * 1000;

const REQUEST_TIMEOUT_MS = 15000;
const DEFAULT_MIN_SCORE = 0.7;
const DEFAULT_WINDOW_MINUTES = 45;
// Сколько страниц перебрать, пока не найдётся та, где эфир уже идёт: один матч
// может лежать в расписании дважды (показ на двух каналах).
const MAX_PAGE_PROBES = 3;

// Минск живёт по UTC+3 круглый год — то же время, что и в Москве, поэтому
// расписание не нужно пересчитывать из другого пояса.
const MINSK_OFFSET_MINUTES = 3 * 60;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Канал виден только в адресе потока, поэтому в подписи кнопки он берётся
// отсюда; неизвестный канал просто не подписывается.
const CHANNELS = {
  khl_tv: "КХЛ ТВ",
  khl_prime_hd_360: "КХЛ Прайм",
  khl_prime_hd: "КХЛ Прайм",
  khl_prime: "КХЛ Прайм",
  planeta: "Матч Планета",
  match_tv: "Матч ТВ",
  match_igra: "Матч Игра",
  match_arena: "Матч Арена",
  match_premier: "Матч Премьер",
  match_strana: "Матч Страна",
  match_boec: "Матч Боец",
};

const cache = new Map();

const readCache = (key) => {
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

// Строка расписания:
//   <div class="item">
//     <a href="/hokkey/khokkey-kkhl-2026-2027-amur-ak-bars/">11:50</a>
//     <img src="…" alt="">
//     <a href="/hokkey/khokkey-kkhl-2026-2027-amur-ak-bars/">Амур - Ак Барс</a>
//   </div>
const ITEM_RE =
  /<div class="item">\s*<a href="([^"]+)">([^<]+)<\/a>\s*<img[^>]*>\s*<a href="([^"]+)">([^<]+)<\/a>/g;

// Плеер передачи: new Playerjs({…, file:"https://…m3u8?wmsAuthSign=…"});
const STREAM_RE = /file:\s*["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i;
// Канал в адресе потока: /live/<канал>/playlist.m3u8.
const CHANNEL_RE = /\/live\/([^/]+)\//;

const ENTITIES = {
  "&quot;": '"',
  "&#34;": '"',
  "&#39;": "'",
  "&laquo;": "«",
  "&raquo;": "»",
  "&mdash;": "—",
  "&ndash;": "–",
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
};

const decodeEntities = (value) =>
  String(value ?? "").replace(
    /&(?:quot|#34|#39|laquo|raquo|mdash|ndash|nbsp|amp|lt|gt);/g,
    (entity) => ENTITIES[entity] ?? entity,
  );

const plainText = (value) =>
  decodeEntities(String(value ?? "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

export const parseSchedule = (html) => {
  const items = [];

  for (const row of String(html).matchAll(ITEM_RE)) {
    const [, , time, href, title] = row;
    const clock = time.trim();
    if (!/^\d{1,2}:\d{2}$/.test(clock)) continue;

    items.push({ href: href.trim(), time: clock, title: plainText(title) });
  }

  return items;
};

// Время из расписания — сегодняшнее по Минску: сутки у телегида одни, поэтому
// дата берётся от текущего момента, а не с самой страницы (её там нет).
export const broadcastStart = (time, now = new Date()) => {
  const [hours, minutes] = time.split(":").map(Number);
  const minsk = new Date(now.getTime() + MINSK_OFFSET_MINUTES * 60 * 1000);

  // Часы минус смещение: 01:00 по Минску — это 22:00 UTC прошлых суток.
  return new Date(
    Date.UTC(
      minsk.getUTCFullYear(),
      minsk.getUTCMonth(),
      minsk.getUTCDate(),
      hours - MINSK_OFFSET_MINUTES / 60,
      minutes,
      0,
      0,
    ),
  );
};

const fetchListing = async (listing) => {
  const cached = readCache(listing);
  if (cached) return cached;

  const response = await axios.get(`${HOST}${listing}`, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: {
      "User-Agent": BROWSER_UA,
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "ru-RU,ru;q=0.9",
    },
  });

  return writeCache(listing, parseSchedule(String(response.data ?? "")), LISTING_CACHE_TTL_MS);
};

// Страница передачи → подписанная ссылка на поток и имя канала. Пусто, если
// эфир ещё не начался или уже закончился: плеера в разметке нет.
const readPage = async (href) => {
  const cached = readCache(href);
  if (cached) return cached;

  const response = await axios.get(`${HOST}${href}`, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: {
      "User-Agent": BROWSER_UA,
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "ru-RU,ru;q=0.9",
      Referer: `${HOST}/`,
    },
  });

  const html = String(response.data ?? "");
  const url = STREAM_RE.exec(html)?.[1] ?? null;
  const channel = url ? CHANNELS[CHANNEL_RE.exec(url)?.[1]?.toLowerCase()] ?? null : null;

  return writeCache(href, { url, channel }, PAGE_CACHE_TTL_MS);
};

const toStream = (match, href, page, score) => ({
  id: `sporttv:${href}`,
  // Поток отдаётся как HLS: манифест и сегменты идут через /api/hls, который
  // подставляет нужные Referer и Origin.
  url: page.url,
  title: page.channel
    ? `Sport-TV (${page.channel}) · ${match.homeTeam} – ${match.awayTeam}`
    : `Sport-TV · ${match.homeTeam} – ${match.awayTeam}`,
  kind: "embed",
  source: "sporttv",
  sourceUrl: `${HOST}${href}`,
  match: Number(score.toFixed(3)),
  // Страница передачи посвящена этому матчу, а поток в ней — его эфир, поэтому
  // для резолвера он подтверждённый и идёт раньше остальных.
  confirmed: true,
});

export const sporttvSource = {
  id: "sporttv",
  label: "Sport-TV",
  supports: (sport) => Boolean(LISTINGS[sport]),

  // Прогрев на старте сервера: расписание дня скачивается сразу, а не при
  // первом открытии плеера. Разделов два — хоккей и футбол.
  async warmUp() {
    await Promise.all([...new Set(Object.values(LISTINGS))].map((listing) => fetchListing(listing)));
  },

  async resolve(match, { minScore = DEFAULT_MIN_SCORE, windowMinutes = DEFAULT_WINDOW_MINUTES, alias } = {}) {
    const listing = LISTINGS[match.sport];
    if (!listing) return [];

    // Ручная привязка из stream-aliases.json: адрес страницы передачи или её
    // путь на сайте.
    const forced = String(alias ?? "").trim();
    if (forced) {
      const href = forced.replace(/^https?:\/\/[^/]+/i, "");
      if (!href.startsWith("/")) return [];

      const page = await readPage(href);
      return page.url ? [toStream(match, href, page, 1)] : [];
    }

    const start = new Date(match?.startTime ?? "");
    if (Number.isNaN(start.getTime())) return [];

    const items = await fetchListing(listing);

    const candidates = items
      .filter((item) => minutesBetween(broadcastStart(item.time).toISOString(), match.startTime) <= windowMinutes)
      .map((item) => ({
        ...item,
        // Обе команды должны найтись в заголовке передачи: одно случайное
        // совпадение названия ещё не значит, что это тот же матч.
        score: Math.min(nameScore(match.homeTeam, item.title), nameScore(match.awayTeam, item.title)),
      }))
      .filter((item) => item.score >= minScore)
      .sort((a, b) => b.score - a.score);

    for (const candidate of candidates.slice(0, MAX_PAGE_PROBES)) {
      const page = await readPage(candidate.href);
      if (page.url) return [toStream(match, candidate.href, page, candidate.score)];
    }

    return [];
  },
};
