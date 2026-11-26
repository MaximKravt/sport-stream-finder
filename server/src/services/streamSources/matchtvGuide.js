import axios from "axios";
import { nameScore } from "./nameMatching.js";

// ---------------------------------------------------------------------------
// Телепрограмма matchtv.ru
// ---------------------------------------------------------------------------
// Каналы холдинга нельзя подставлять к матчу «на всякий случай»: «Матч ТВ»
// показывает далеко не каждую игру, а если поставить его эфир рядом с матчем
// КХЛ, плеер откроет чужую передачу. Поэтому источник каналов — официальная
// сетка: на https://matchtv.ru/tvguide в SSR-разметке лежит расписание всех
// каналов холдинга (Матч ТВ, Матч Премьер, Матч Страна, Футбол 1–3, Матч Арена,
// Матч Игра, Матч Боец) с временем начала по Москве.
//
// Правила сопоставления:
//
//   * дата и время матча переводятся в московское время (МСК = UTC+3) и
//     сравниваются с началом передачи, допуск — ±30 минут;
//   * названия команд нормализуются: нижний регистр, ё→е, кавычки («», "", ''),
//     уточнения в скобках («Динамо» (Москва)) выбрасываются, как и возрастной
//     рейтинг [6+] в названии передачи;
//   * обе команды должны найтись в названии передачи (иначе это другая игра);
//   * ночные повторы отбрасываются: передача в 00:00–05:59 не считается живым
//     эфиром, если сам матч идёт не ночью, а слово «повтор» в заголовке —
//     достаточный повод её пропустить.
//
// Ничего не найдено — каналы холдинга к матчу не добавляются вовсе. Сайт
// опрашивается один раз на дату и кэшируется на 90 минут: расписание меняется
// редко, а отдаётся страницей на 0,5 МБ.

const GUIDE_URL = "https://matchtv.ru/tvguide";

const REQUEST_TIMEOUT_MS = 10000;
// Расписание дня меняется редко, но и сутки держать его незачем: анонс
// переноса матча появляется на сайте раньше, чем в официальных сетках.
const GUIDE_CACHE_TTL_MS = 90 * 60 * 1000;
// Неудачный ответ кэшируется ненадолго, чтобы упавший сайт не опрашивался
// при каждом открытии плеера.
const GUIDE_ERROR_TTL_MS = 5 * 60 * 1000;

const MOSCOW_OFFSET_MINUTES = 3 * 60;
const START_TOLERANCE_MINUTES = 30;
const NIGHT_END_MINUTES = 6 * 60;

const DEFAULT_MIN_SCORE = 0.7;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Каналы холдинга на странице программы. Ключ — alias из адреса
// /tvguide/<alias>, значение — название для интерфейса. Остальные блоки
// (например, «Футбол») не нужны: это тот же эфир под другим именем.
export const HOLDING_CHANNELS = {
  matchtv: "Матч ТВ",
  premier: "Матч Премьер",
  strana: "Матч Страна",
  "futbol-1": "Футбол 1",
  "futbol-2": "Футбол 2",
  "futbol-3": "Футбол 3",
  arena: "Матч Арена",
  igra: "Матч Игра",
  boec: "Матч Боец",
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

// В разметке название передачи — вложенный span, иногда с подсветкой, поэтому
// теги вырезаются, а HTML-сущности раскрываются.
const plainText = (value) =>
  decodeEntities(String(value ?? "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

const cache = new Map();
const pending = new Map();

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

// Начало блока канала: класс carcass с модификаторами (grid-col, --with-button),
// но не его внутренние элементы (carcass__image, carcass__transmissions).
const CHANNEL_START_RE = /<div class="p-tv-guide-schedule-channel-carcass(?:\s[^"]*)?">/g;
const TRANSMISSION_START_RE =
  /<div class="(?=[^"]*p-tv-guide-schedule-channel-transmission(?!__))[^"]*"[^>]*>/g;
const TRANSMISSION_TIME_RE =
  /p-tv-guide-schedule-channel-transmission__time-block-time[^>]*>\s*(\d{1,2}):(\d{2})\s*</;
const TRANSMISSION_TITLE_RE =
  /p-tv-guide-schedule-channel-transmission__title[^>]*>([\s\S]*?)<\/span>/;

const parseTransmissions = (block) => {
  const starts = [...block.matchAll(TRANSMISSION_START_RE)].map((match) => match.index);
  const transmissions = [];

  for (let index = 0; index < starts.length; index += 1) {
    const piece = block.slice(starts[index], starts[index + 1] ?? block.length);
    const time = TRANSMISSION_TIME_RE.exec(piece);
    const title = TRANSMISSION_TITLE_RE.exec(piece);

    if (!time || !title) continue;

    const titleText = plainText(title[1]);
    if (!titleText) continue;

    transmissions.push({
      minutes: Number(time[1]) * 60 + Number(time[2]),
      title: titleText,
    });
  }

  return transmissions;
};

const parseGuide = (html) => {
  const starts = [...html.matchAll(CHANNEL_START_RE)].map((match) => match.index);
  const channels = {};

  for (let index = 0; index < starts.length; index += 1) {
    const block = html.slice(starts[index], starts[index + 1] ?? html.length);
    const alias = /\/tvguide\/([a-z0-9-]+)/i.exec(block)?.[1];

    if (!alias || !(alias in HOLDING_CHANNELS)) continue;

    const transmissions = parseTransmissions(block);
    if (transmissions.length) channels[alias] = transmissions;
  }

  return channels;
};

// Сегодняшняя дата по Москве в виде "2026-11-26": страница программы живёт в
// московском времени, а сервер может стоять в любом часовом поясе.
export const moscowParts = (date) => {
  const shifted = new Date(date.getTime() + MOSCOW_OFFSET_MINUTES * 60 * 1000);

  return {
    dateKey: shifted.toISOString().slice(0, 10),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
};

const shiftDateKey = (dateKey, days) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
};

const isoFromMoscow = (dateKey, minutes) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const utcMinutes = minutes - MOSCOW_OFFSET_MINUTES;
  return new Date(Date.UTC(year, month - 1, day, 0, utcMinutes)).toISOString();
};

// Программа дня: { "matchtv": [{ minutes, title }, …], … }.
// Запрос — один на дату; параллельные вызовы ждут уже начатую загрузку.
export const fetchGuide = async (dateKey) => {
  const cached = readCache(dateKey);
  if (cached) return cached;

  const inFlight = pending.get(dateKey);
  if (inFlight) return inFlight;

  const task = (async () => {
    try {
      const response = await axios.get(GUIDE_URL, {
        timeout: REQUEST_TIMEOUT_MS,
        params: { date: dateKey },
        // Без браузерного UA сайт показывает заглушку «браузер устарел»,
        // и расписания в разметке не будет вовсе.
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "ru-RU,ru;q=0.9",
        },
        responseType: "text",
        transformResponse: [(data) => data],
        validateStatus: () => true,
      });

      if (response.status !== 200) {
        throw new Error(`HTTP ${response.status}`);
      }

      const channels = parseGuide(String(response.data ?? ""));

      if (!Object.keys(channels).length) {
        throw new Error("расписание не найдено в разметке");
      }

      return writeCache(dateKey, channels, GUIDE_CACHE_TTL_MS);
    } catch (error) {
      console.error(`[matchtvGuide] ${dateKey} failed:`, error.message);
      return writeCache(dateKey, {}, GUIDE_ERROR_TTL_MS);
    } finally {
      pending.delete(dateKey);
    }
  })();

  pending.set(dateKey, task);
  return task;
};

// ---------------------------------------------------------------------------
// Сопоставление с матчем
// ---------------------------------------------------------------------------

// «"Динамо" (Москва)» и «Динамо Москва» — одно и то же название; кавычки,
// скобки, дефисы и прочая пунктуация при сравнении не участвуют.
export const normalizeTeamName = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[«»"'`´’”“„]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[^0-9a-zа-я]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const REPEAT_RE = /\bповтор\b|\bповторы\b/i;

// Ночной эфир (00:00–05:59) — это, как правило, повтор дневной трансляции.
// Исключение — матчи, которые действительно идут ночью (NHL): тогда ночная
// передача как раз и есть живой эфир.
const isNightRepeat = (startMinutes, matchMinutes) =>
  startMinutes < NIGHT_END_MINUTES && matchMinutes >= NIGHT_END_MINUTES;

const teamMatchesTitle = (title, home, away, minScore) => {
  const normalizedTitle = normalizeTeamName(title);
  const score = Math.min(
    nameScore(normalizeTeamName(home), normalizedTitle),
    nameScore(normalizeTeamName(away), normalizedTitle),
  );

  return score >= minScore ? Number(score.toFixed(3)) : 0;
};

// Каналы, которые действительно показывают этот матч:
// [{ alias, name, title, score, startAt }, …] — самые точные совпадения первыми.
export const findBroadcasts = async (
  match,
  { minScore = DEFAULT_MIN_SCORE, toleranceMinutes = START_TOLERANCE_MINUTES } = {},
) => {
  const start = new Date(match?.startTime ?? "");
  if (Number.isNaN(start.getTime())) return [];

  const { dateKey, minutes } = moscowParts(start);

  // Начало передачи может оказаться вчерашним (матч сразу после полуночи) или
  // завтрашним (матч поздно вечером) — тогда нужен соседний день программы.
  const days = [{ dateKey, offset: 0 }];
  if (minutes < toleranceMinutes) days.push({ dateKey: shiftDateKey(dateKey, -1), offset: -1 });
  if (minutes > 24 * 60 - toleranceMinutes) {
    days.push({ dateKey: shiftDateKey(dateKey, 1), offset: 1 });
  }

  const guides = await Promise.all(
    days.map(async (day) => ({ ...day, channels: await fetchGuide(day.dateKey) })),
  );

  const found = [];

  for (const day of guides) {
    for (const [alias, transmissions] of Object.entries(day.channels)) {
      let best = null;

      for (const transmission of transmissions) {
        const absoluteMinutes = day.offset * 24 * 60 + transmission.minutes;
        if (Math.abs(absoluteMinutes - minutes) > toleranceMinutes) continue;
        if (isNightRepeat(transmission.minutes, minutes)) continue;
        if (REPEAT_RE.test(transmission.title)) continue;

        const score = teamMatchesTitle(
          transmission.title,
          match.homeTeam,
          match.awayTeam,
          minScore,
        );
        if (!score) continue;
        if (!best || score > best.score) best = { ...transmission, score };
      }

      if (!best) continue;

      found.push({
        alias,
        name: HOLDING_CHANNELS[alias],
        title: best.title,
        score: best.score,
        startAt: isoFromMoscow(day.dateKey, best.minutes),
      });
    }
  }

  return found.sort((a, b) => b.score - a.score);
};

// Прогрев на старте сервера: кэш заполняется заранее, чтобы первое открытие
// плеера не ждало загрузку страницы программы.
export const warmUpGuide = async () => {
  const { dateKey } = moscowParts(new Date());
  await fetchGuide(dateKey);
};