import axios from "axios";
import { minutesBetween, pairingScore } from "./nameMatching.js";

// ---------------------------------------------------------------------------
// Setanta Sports (hqtv.su)
// ---------------------------------------------------------------------------
// Пятый источник — прямые эфиры каналов Setanta Sports с онлайн-телегида
// hqtv.su. Он нужен как альтернативный вид вещания для футбола: агрегаторы
// отдают страницу матча в чужом плеере, а здесь идёт обычный эфир телеканала
// (HLS .m3u8, 1080p ≈3,8 Мбит/с, `Access-Control-Allow-Origin: *`), который
// клиент играет сам через hls.js (манифест и сегменты идут через /api/hls).
//
// Каналы в сетке hqtv.su:
//
//   /setantasportshd          Setanta Sports 1 HD      (АПЛ, Бундеслига, НБА)
//   /setantasportsplushd      Setanta Sports 2 HD      (Ла Лига, Лига 1,
//                                                       теннис, Формула-1)
//   /setantasportsqazaqstan   Setanta Sports Qazaqstan (те же АПЛ и Бундеслига)
//   /setantasportgeorgia      Setanta Sports Georgia   (программы передач нет)
//
// Georgia в CATALOGUE не входит: у её страницы нет сетки, поэтому сверить эфир
// с матчем нечем, а неподтверждённый канал к матчу не подставляется (в плеере
// оказалась бы чужая передача). Хоккея в сетке Setanta нет вовсе — ни КХЛ, ни
// NHL, — поэтому источник включается только для футбола.
//
// Откуда что берётся:
//
//   * сетка каналов — страница канала: `<div class="day-program" data-day="…">`
//     с передачами `<div class="program-item" data-start-timestamp="…">`; время
//     начала — абсолютная метка Unix, поэтому пересчёт из московского времени
//     не нужен: она сравнивается со `startTime` матча напрямую;
//   * живые трансляции помечены в названии передачи символом «⋗» (U+22D7):
//     «⋗ Футбол. Англия. Премьер-лига. Эвертон – Ливерпуль». Проверено сверкой
//     с лентой: помеченные передачи начинаются ровно в свисток (12:00Z и
//     16:30Z у Эвертона и Арсенала), а непомеченные — повторы «ровными» слотами
//     (01:00, 03:00, 05:00 …). Поэтому повторы не считаются эфиром матча, даже
//     если команды в названии совпали;
//   * ссылки на потоки — iframe-страница канала (`/iframe/<slug>`): в ней лежит
//     `var streams=["https://…/index.m3u8", …]`. Страница отдаётся только с
//     `Referer` самого канала (иначе 302 на /off), а список зеркал меняется,
//     поэтому он читается на ходу и кэшируется на минуту. Пустой список — эфира
//     канала сейчас нет: источник молчит, отвечают остальные провайдеры;
//   * живость зеркала — запрос манифеста: нужны HTTP 200 и #EXTM3U (тот же
//     приём, что в matchtvSource.js: читаем начало ответа и рвём соединение).
//     В разметке hqtv.su первым обычно стоит мёртвый прокси
//     (`cproxy.azurewebsites.net`, 404), вторым — рабочее зеркало, поэтому без
//     проверки в плеер попадала бы нерабочая ссылка.
//
// Сопоставление: обе команды должны найтись в названии передачи (nameScore,
// латиница транслитерируется в кириллицу — «Everton FC» находит «Эвертон»), а
// начало передачи — совпасть с началом матча в пределах ±45 минут
// (STREAM_MATCH_WINDOW_MINUTES). Ничего не совпало — каналов Setanta в списке
// нет вовсе.

const HOST = "http://hqtv.su";

// Каналы, у которых есть и сетка, и эфир. Порядок — порядок в списке.
export const SETANTA_CHANNELS = [
  { slug: "setantasportshd", name: "Setanta Sports 1 HD" },
  { slug: "setantasportsplushd", name: "Setanta Sports 2 HD" },
  { slug: "setantasportsqazaqstan", name: "Setanta Sports Qazaqstan" },
];

// Виды спорта, для которых у каналов Setanta есть сетка (футбол; баскетбол в
// сетке тоже есть, но такого вида спорта в ленте приложения нет).
const SPORTS = { football: true };

// Сетка дня меняется редко, но и сутки держать её незачем: анонс переноса
// матча появляется на сайте раньше, чем в эфирной сетке.
const PROGRAMME_CACHE_TTL_MS = 15 * 60 * 1000;
const PROGRAMME_ERROR_TTL_MS = 5 * 60 * 1000;
// Ссылки на потоки в iframe-странице меняются, поэтому кэш короткий.
const STREAMS_CACHE_TTL_MS = 60 * 1000;
// Живость зеркала меняется нечасто, а проверка стоит запроса к чужому серверу.
const HEALTH_CACHE_TTL_MS = 5 * 60 * 1000;

const REQUEST_TIMEOUT_MS = 10000;
// Живое зеркало отдаёт манифест за 0,1–0,4 с, так что 3,5 с — уже с запасом.
const HEALTH_TIMEOUT_MS = 3500;

const DEFAULT_MIN_SCORE = 0.7;
const DEFAULT_WINDOW_MINUTES = 45;
const DEFAULT_MAX_STREAMS = 3;
// Больше двух зеркал hqtv.su не отдаёт; проверяем все, но не бесконечно.
const MAX_MIRRORS = 3;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const cache = new Map();

const toNumber = (value, fallback) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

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

const ENTITIES = {
  "&quot;": '"',
  "&#34;": '"',
  "&#x27;": "'",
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
    /&(?:quot|#34|#x27|#39|laquo|raquo|mdash|ndash|nbsp|amp|lt|gt);/g,
    (entity) => ENTITIES[entity] ?? entity,
  );

// Название передачи лежит в <span itemprop="name">, иногда с подсветкой, поэтому
// теги вырезаются, а HTML-сущности раскрываются.
const plainText = (value) =>
  decodeEntities(String(value ?? "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

// Метка прямой трансляции: непомеченные передачи — повторы.
const LIVE_MARK = "\u22D7";

// Название передачи лежит в <span itemprop="name">…</span>. Внутри бывает
// подсветка (<span class="live">⋗</span>), поэтому закрывающий тег ищется
// счётчиком вложенности, а не первой попавшейся регуляркой: иначе от названия
// осталась бы одна метка эфира.
const nameSpan = (part) => {
  const open = '<span itemprop="name">';
  const from = part.indexOf(open);
  if (from < 0) return null;

  let depth = 1;
  let at = from + open.length;

  while (at < part.length) {
    const nextOpen = part.indexOf("<span", at);
    const nextClose = part.indexOf("</span>", at);
    if (nextClose < 0) return null;

    if (nextOpen >= 0 && nextOpen < nextClose) {
      depth += 1;
      at = nextOpen + 5;
      continue;
    }

    depth -= 1;
    if (depth === 0) return part.slice(from + open.length, nextClose);
    at = nextClose + 7;
  }

  return null;
};

// Страница канала: каждая передача — `<div class="program-item …"
// data-start-timestamp="…" data-stop-timestamp="…">` с названием внутри. Делим
// разметку по началу передачи, поэтому у каждой части ровно одна передача и
// совпадение регулярки не «перепрыгнет» в соседнюю.
export const parseProgramme = (html) => {
  const items = [];

  for (const part of String(html ?? "").split(/<div class="program-item/).slice(1)) {
    const start = /data-start-timestamp="(\d+)"/.exec(part);
    const stop = /data-stop-timestamp="(\d+)"/.exec(part);
    const name = nameSpan(part);

    if (!start || name === null) continue;

    const startAt = new Date(Number(start[1]) * 1000);
    if (Number.isNaN(startAt.getTime())) continue;

    const raw = plainText(name);

    items.push({
      startAt: startAt.toISOString(),
      endAt: stop ? new Date(Number(stop[1]) * 1000).toISOString() : null,
      title: raw.split(LIVE_MARK).join("").replace(/\s+/g, " ").trim(),
      live: raw.includes(LIVE_MARK),
    });
  }

  return items;
};

// Сетка канала. Ошибка кэшируется ненадолго: упавший сайт не должен
// опрашиваться при каждом открытии плеера.
const fetchProgramme = async (slug) => {
  const key = `programme:${slug}`;
  const cached = readCache(key);
  if (cached) return cached;

  try {
    const response = await axios.get(`${HOST}/${slug}`, {
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "ru-RU,ru;q=0.9",
        Referer: `${HOST}/`,
      },
      // Страница нужна текстом: axios иначе попытается разобрать её как JSON.
      transformResponse: [(data) => data],
    });

    return writeCache(key, parseProgramme(response.data), PROGRAMME_CACHE_TTL_MS);
  } catch (error) {
    console.error(`[setanta] programme ${slug} failed:`, error.message);
    return writeCache(key, [], PROGRAMME_ERROR_TTL_MS);
  }
};

// Ссылки на эфир канала: в iframe-странице лежит `var streams=["…", …]`.
// Referer обязателен — без него сайт отвечает 302 на /off, даже когда канал
// вещает. Пустой список означает, что эфира сейчас нет.
const fetchStreams = async (slug) => {
  const key = `streams:${slug}`;
  const cached = readCache(key);
  if (cached) return cached;

  try {
    const response = await axios.get(`${HOST}/iframe/${slug}`, {
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "ru-RU,ru;q=0.9",
        Referer: `${HOST}/${slug}`,
      },
      transformResponse: [(data) => data],
    });

    const list = /var streams=\[([^\]]*)\]/.exec(String(response.data ?? ""))?.[1] ?? "";
    const urls = [
      ...new Set(
        [...list.matchAll(/"([^"]+)"/g)]
          .map((match) => match[1].trim())
          .filter((url) => /^https?:\/\//i.test(url)),
      ),
    ];

    return writeCache(key, urls, STREAMS_CACHE_TTL_MS);
  } catch (error) {
    console.error(`[setanta] streams ${slug} failed:`, error.message);
    return writeCache(key, [], STREAMS_CACHE_TTL_MS);
  }
};

// Зеркало годится, если отвечает манифестом плейлиста. Читаем только начало
// ответа и сразу рвём соединение: живой эфир отдаётся бесконечно, а
// axios-таймаут в Node считается по простою сокета и на медленно текущем потоке
// не срабатывает вовсе — отсюда жёсткий дедлайн через AbortController. Оба
// ответа (живой и мёртвый) кэшируются, чтобы мёртвый адрес не проверялся на
// каждом матче.
const isMirrorAlive = async (url) => {
  const key = `alive:${url}`;
  const cached = readCache(key);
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

// Зеркала проверяются параллельно, а берётся первое живое по порядку списка.
const firstLiveMirror = async (urls) => {
  const probes = await Promise.all(
    urls
      .slice(0, MAX_MIRRORS)
      .map(async (url, index) => ({ url, index, alive: await isMirrorAlive(url) })),
  );

  const live = probes.filter((probe) => probe.alive).sort((a, b) => a.index - b.index);
  return live[0]?.url ?? null;
};

// Названия передач длинные («Футбол. Англия. Премьер-лига. Брайтон энд Хоув
// Альбион – Ньюкасл Юнайтед»), а в списке одна строка.
const trimTitle = (value, max = 70) => {
  const text = String(value).trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

const toStream = (channel, url, broadcast) => ({
  id: `setanta:${channel.slug}`,
  // Поток отдаётся как HLS: клиент играет его сам (манифест и сегменты идут
  // через /api/hls, так что CORS зеркала и mixed content не важны).
  url,
  title: broadcast
    ? `${channel.name} · ${trimTitle(broadcast.title)}`
    : `${channel.name} · прямой эфир канала`,
  kind: "embed",
  source: "setanta",
  sourceUrl: url,
  channel: channel.name,
  // Совпала ли передача канала с матчем; null — только у ручной привязки
  // (ссылка или slug канала из stream-aliases.json), где сетки нет.
  match: broadcast?.score ?? null,
  // Признак для streamResolver: этот поток показывает именно наш матч.
  confirmed: Boolean(broadcast),
});

// «Футбол. Англия. Премьер-лига. Эвертон – Ливерпуль» → { home: "Эвертон",
// away: "Ливерпуль" }. Приставка «вид спорта. страна. турнир.» отбрасывается по
// последней точке: в пару команд она не входит, а в сравнении только мешает.
// Передачи без пары команд (обзоры, теннис, Формула-1) пары не дают.
export const splitTitle = (title) => {
  const parts = String(title ?? "").split(/\s+[–—−-]\s+/);
  if (parts.length !== 2) return null;

  const home = parts[0].replace(/^.*\.\s*/, "").trim();
  const away = parts[1].trim();

  return home && away ? { home, away } : null;
};

// Каналы, которые действительно показывают этот матч:
// [{ slug, name, title, score, startAt }, …] — самые точные совпадения первыми.
export const findBroadcasts = async (
  match,
  { minScore = DEFAULT_MIN_SCORE, windowMinutes = DEFAULT_WINDOW_MINUTES } = {},
) => {
  const start = new Date(match?.startTime ?? "");
  if (Number.isNaN(start.getTime())) return [];

  const programmes = await Promise.all(
    SETANTA_CHANNELS.map(async (channel) => ({
      channel,
      items: await fetchProgramme(channel.slug),
    })),
  );

  const found = [];

  for (const { channel, items } of programmes) {
    let best = null;

    for (const item of items) {
      // Повтор чужой игры тоже содержит названия команд, но эфиром матча не
      // является: сайт помечает прямые трансляции символом «⋗».
      if (!item.live) continue;
      if (minutesBetween(item.startAt, match.startTime) > windowMinutes) continue;

      const teams = splitTitle(item.title);
      if (!teams) continue;

      // Пара команд сверяется в обе стороны (в сетке команды иногда стоят в
      // обратном порядке), а `worst` требует, чтобы похожими были обе:
      // случайное совпадение одного названия матчем не считается.
      const { score, worst } = pairingScore(
        match.homeTeam,
        match.awayTeam,
        teams.home,
        teams.away,
      );

      if (score < minScore || worst < minScore) continue;
      if (!best || score > best.score) best = { ...item, score: Number(score.toFixed(3)) };
    }

    if (!best) continue;

    found.push({ slug: channel.slug, name: channel.name, ...best });
  }

  return found.sort((a, b) => b.score - a.score);
};

export const setantaSource = {
  id: "setanta",
  label: "Setanta",
  supports: (sport) => Boolean(SPORTS[sport]),

  // Прогрев на старте сервера: сетки всех каналов качаются сразу, а не при
  // первом открытии плеера — три страницы по ~200 КБ в параллель.
  async warmUp() {
    await Promise.all(SETANTA_CHANNELS.map((channel) => fetchProgramme(channel.slug)));
  },

  async resolve(
    match,
    { minScore = DEFAULT_MIN_SCORE, windowMinutes = DEFAULT_WINDOW_MINUTES, alias } = {},
  ) {
    // В сетке Setanta только футбол: для хоккея источник молчит и не тратит
    // запросы к чужому сайту.
    if (!SPORTS[match?.sport]) return [];

    // Ручная привязка из stream-aliases.json: своя ссылка на поток или slug
    // канала. Slug пригодится и для Georgia: сетки у неё на сайте нет, поэтому
    // автоматически сверить эфир нечем, а привязать канал руками можно.
    const forced = String(alias ?? "").trim();
    if (/^https?:\/\//i.test(forced)) {
      return [toStream({ slug: "manual", name: "Трансляция (вручную)" }, forced, null)];
    }

    const forcedChannel = forced
      ? SETANTA_CHANNELS.find((channel) => channel.slug === forced)
      : null;
    if (forced && !forcedChannel) return [];

    const broadcasts = forcedChannel
      ? [{ ...forcedChannel, title: null, score: null }]
      : await findBroadcasts(match, { minScore, windowMinutes });

    if (!broadcasts.length) return [];

    const resolved = await Promise.all(
      broadcasts.map(async (broadcast) => ({
        broadcast,
        url: await firstLiveMirror(await fetchStreams(broadcast.slug)),
      })),
    );

    return resolved
      .filter((entry) => entry.url)
      .map((entry) =>
        toStream(entry.broadcast, entry.url, entry.broadcast.title ? entry.broadcast : null),
      )
      .sort((a, b) => (b.match ?? 0) - (a.match ?? 0))
      .slice(0, toNumber(process.env.STREAM_SETANTA_MAX, DEFAULT_MAX_STREAMS));
  },
};