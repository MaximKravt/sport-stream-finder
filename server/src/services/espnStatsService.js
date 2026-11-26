import axios from "axios";
import "dotenv/config";
import { minutesBetween, pairingScore } from "./streamSources/nameMatching.js";

// ---------------------------------------------------------------------------
// ESPN — статистика, составы и события матча (без ключа)
// ---------------------------------------------------------------------------
//
// Бесплатный тариф football-data.org не отдаёт ни статистику, ни составы: в
// прайсе провайдера `Line-ups & Subs` входят только в старшие платные пакеты, а
// удары, владение, угловые, фолы, офсайды и сейвы продаются отдельным
// Statistic Add-On. Поэтому разделы «Статистика» и «Составы» Match Center для
// матчей `fb_` добираются из публичного JSON ESPN:
//
//   GET https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard?dates=YYYYMMDD
//   GET https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event={id}
//
// Проверено на живом матче Лиги чемпионов Galatasaray — Aston Villa:
// 28 показателей у каждой команды, составы с формацией 4-2-3-1 и 21/22
// игроками, 26 событий (голы с ассистентами, карточки, замены, перерыв, итог),
// стадион в `gameInfo.venue`. Ответ `summary` не зависит от слага лиги —
// `soccer/all/summary` отдаёт те же данные, поэтому лигу нужно знать только для
// поиска события в расписании.
//
// Источник недокументирован (внутренний API сайта ESPN), поэтому:
//   - любая неудача возвращает null, а Match Center показывает прежнее
//     поведение («данных за этот матч нет»), ошибка не роняет детали матча;
//   - обогащение можно выключить флагом ESPN_STATS=off в server/.env;
//   - поиск идёт по дате и названиям команд с оценкой похожести
//     (streamSources/nameMatching.js), а не по одному времени начала.

// ESPN хранит публичный JSON в двух API одного домена: /apis/site/v2 (расписания
// и сводки матчей) и /apis/v2 (турнирные таблицы). Первый нужен этому сервису,
// второй — espnLeagueService.js, поэтому база одна, а путь задаётся целиком.
const ESPN_SITE_BASE = "https://site.api.espn.com";
// Пути двух API ESPN относительно домена: /apis/site/v2 — расписания и сводки
// матчей, /apis/v2 — турнирные таблицы (их читает espnLeagueService.js).
const ESPN_SOCCER_PATH = "/apis/site/v2/sports/soccer";
export const ESPN_STANDINGS_PATH = "/apis/v2/sports/soccer";

const REQUEST_TIMEOUT_MS = 8000;

// Расписание дня не меняется каждые 30 секунд, а сводку живого матча нужно
// перечитывать часто — таймауты разные, как у остальных провайдеров.
const SCOREBOARD_TTL_MS = 10 * 60 * 1000;
const SUMMARY_LIVE_TTL_MS = 30 * 1000;
// Предстоящий матч держится в кэше минуту: она не даёт началу матча «залипнуть»
// в статусе «скоро» и при этом не перечитывает пустую сводку каждые 30 секунд.
const SUMMARY_PRE_TTL_MS = 60 * 1000;
const SUMMARY_TTL_MS = 5 * 60 * 1000;

// Порог похожести пары команд. Оба названия должны быть уверенно похожи:
// `pairingScore` возвращает среднее и худшее совпадение, второе защищает от
// «нашлась одна команда, вторая случайно совпала по времени».
const MATCH_MIN_SCORE = 0.7;
const MATCH_MIN_WORST = 0.6;

// Матч мог переноситься по времени, поэтому окно шире, чем у трансляций.
const MATCH_WINDOW_MINUTES = 6 * 60;

// Коды лиг проекта (те же, что у football-data.org и Flashscore) → слаг ESPN.
// Полный список десяти лиг ленты: PL, PD, SA, BL1, FL1, DED, PPL, BSA, ELC, CL.
export const ESPN_LEAGUE_SLUGS = {
  PL: "eng.1",
  PD: "esp.1",
  SA: "ita.1",
  BL1: "ger.1",
  FL1: "fra.1",
  DED: "ned.1",
  PPL: "por.1",
  BSA: "bra.1",
  ELC: "eng.2",
  CL: "uefa.champions",
};

const DISABLED_VALUES = new Set(["0", "off", "false", "no", "disabled"]);

// Флаг читается на каждый вызов: сервер перезапускать не нужно, а тесты и
// smoke-скрипты могут выставить его в process.env до импорта.
export const isEspnStatsEnabled = () =>
  !DISABLED_VALUES.has(String(process.env.ESPN_STATS ?? "").trim().toLowerCase());

// ---------------------------------------------------------------------------
// HTTP layer
// ---------------------------------------------------------------------------

// Кэш расписаний: ключ — слаг лиги и дата, значение — массив событий. Пустой
// ответ тоже кэшируется, иначе «нет матчей в этот день» будет запрашиваться
// заново при каждом открытии карточки.
const scoreboardCache = new Map();
const summaryCache = new Map();

// Экспортируется, потому что так же ходят запросы к таблицам ESPN
// (espnLeagueService.js): у обоих API один домен, таймаут и User-Agent.
export const requestEspn = async (path, params) => {
  const response = await axios.get(`${ESPN_SITE_BASE}${path}`, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: {
      Accept: "application/json",
      // ESPN отвечает 403 без внятного User-Agent на части эндпоинтов.
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
    },
    params,
  });

  return response.data;
};

const requestJson = (path, params) =>
  requestEspn(`${ESPN_SOCCER_PATH}${path}`, params);

// YYYYMMDD — формат даты в параметре `dates` у ESPN.
const toEspnDate = (isoDate) => String(isoDate).replace(/-/g, "");

export const shiftIsoDate = (isoDate, days) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

// Матч в UTC может попасть на соседний день по времени США/локального пояса,
// поэтому проверяются три даты — но только пока событие не найдено.
const datesAround = (isoDate) => [
  isoDate,
  shiftIsoDate(isoDate, -1),
  shiftIsoDate(isoDate, 1),
];

// maxAgeMs — сколько запись кэша считается свежей для конкретного вызова.
// Обогащению деталей хватает десяти минут, а лента ESPN-турниров
// (espnLeagueService.js) показывает счёт живых матчей, поэтому просит данные не
// старше минуты: запись пишется всегда с общим TTL, а читатель сам решает,
// устраивает ли его её возраст.
export const fetchScoreboard = async (slug, isoDate, { maxAgeMs = SCOREBOARD_TTL_MS } = {}) => {
  const key = `${slug}|${isoDate}`;
  const cached = scoreboardCache.get(key);

  if (
    cached &&
    cached.expiresAt > Date.now() &&
    Date.now() - cached.writtenAt <= maxAgeMs
  ) {
    return cached.value;
  }

  try {
    const data = await requestJson(`/${slug}/scoreboard`, {
      dates: toEspnDate(isoDate),
    });
    const events = Array.isArray(data?.events) ? data.events : [];

    scoreboardCache.set(key, {
      writtenAt: Date.now(),
      expiresAt: Date.now() + SCOREBOARD_TTL_MS,
      value: events,
    });

    return events;
  } catch (error) {
    // Сбой одной даты не должен останавливать поиск по остальным.
    console.warn(
      `[ESPN] scoreboard ${slug} ${isoDate}: ${error.message} — раздел пропущен.`,
    );
    scoreboardCache.set(key, {
      writtenAt: Date.now(),
      expiresAt: Date.now() + SCOREBOARD_TTL_MS,
      value: [],
    });

    return [];
  }
};

export const fetchSummary = async (eventId, { live = false } = {}) => {
  const cached = summaryCache.get(eventId);

  if (cached && cached.expiresAt > Date.now()) return cached.value;

  // Слаг `all` работает для любого события и избавляет от необходимости
  // протаскивать лигу через весь поиск.
  const data = await requestJson("/all/summary", { event: eventId });

  // Несуществующий id (404 → пустое тело) отличается от матча, у которого
  // пока нет наполнения: у второго есть шапка с командами. По ней Match Center
  // турниров ESPN рисует карточку, а разделы помечаются пустыми.
  const hasBody = Boolean(data?.boxscore || data?.rosters || data?.keyEvents);
  const hasHeader = Boolean(data?.header?.competitions?.length);

  if (!data || (!hasBody && !hasHeader)) return null;

  // Живой матч перечитывается каждые 30 секунд, предстоящий — раз в минуту,
  // завершённый можно держать дольше: его счёт и события уже не меняются.
  const state = String(
    data?.header?.competitions?.[0]?.status?.type?.state ?? "",
  );
  const ttl =
    live || state === "in"
      ? SUMMARY_LIVE_TTL_MS
      : state === "pre"
        ? SUMMARY_PRE_TTL_MS
        : SUMMARY_TTL_MS;

  summaryCache.set(eventId, {
    expiresAt: Date.now() + ttl,
    value: data,
  });

  return data;
};

// ---------------------------------------------------------------------------
// Поиск события
// ---------------------------------------------------------------------------

export const competitorsOf = (event) => event?.competitions?.[0]?.competitors ?? [];

export const sideOfEvent = (event, homeAway) =>
  competitorsOf(event).find((item) => item?.homeAway === homeAway) ?? null;

export const teamName = (competitor) =>
  competitor?.team?.displayName ||
  competitor?.team?.name ||
  competitor?.team?.shortDisplayName ||
  "";

const scoreEvent = (event, { homeTeam, awayTeam, utcDate }) => {
  const home = sideOfEvent(event, "home");
  const away = sideOfEvent(event, "away");

  if (!home || !away) return null;

  const pairing = pairingScore(
    homeTeam,
    awayTeam,
    teamName(home),
    teamName(away),
  );
  const diff = minutesBetween(utcDate, event.date);

  if (!Number.isFinite(diff) || diff > MATCH_WINDOW_MINUTES) return null;
  if (pairing.score < MATCH_MIN_SCORE || pairing.worst < MATCH_MIN_WORST) {
    return null;
  }

  return { event, swapped: pairing.swapped, score: pairing.score, diff };
};

const bestMatch = (events, target) => {
  let best = null;

  for (const event of events) {
    const candidate = scoreEvent(event, target);
    if (!candidate) continue;

    if (
      !best ||
      candidate.score > best.score ||
      (candidate.score === best.score && candidate.diff < best.diff)
    ) {
      best = candidate;
    }
  }

  return best;
};

// Сначала расписание нужной лиги (небольшой ответ), затем, если матч там не
// нашёлся, общее расписание всех турниров за те же даты — так находятся кубки,
// которые не входят в десятку лиг ленты.
const findEspnEvent = async ({
  leagueCode,
  isoDate,
  homeTeam,
  awayTeam,
  utcDate,
}) => {
  const target = { homeTeam, awayTeam, utcDate };
  const slug =
    ESPN_LEAGUE_SLUGS[String(leagueCode ?? "").toUpperCase()] ?? null;

  if (slug) {
    for (const date of datesAround(isoDate)) {
      const events = await fetchScoreboard(slug, date);
      const found = bestMatch(events, target);
      if (found) return found;
    }
  }

  for (const date of datesAround(isoDate)) {
    const events = await fetchScoreboard("all", date);
    const found = bestMatch(events, target);
    if (found) return found;
  }

  return null;
};

// ---------------------------------------------------------------------------
// Статистика
// ---------------------------------------------------------------------------

// Порядок как на сайте: сначала владение и удары, затем передачи/отборы.
// Незнакомые метрики не выводятся, иначе в интерфейсе появились бы английские
// подписи — контракт Match Center русскоязычный.
const STAT_ORDER = [
  "possessionPct",
  "totalShots",
  "shotsOnTarget",
  "shotPct",
  "wonCorners",
  "offsides",
  "foulsCommitted",
  "yellowCards",
  "redCards",
  "saves",
  "totalPasses",
  "accuratePasses",
  "passPct",
  "totalCrosses",
  "accurateCrosses",
  "crossPct",
  "totalLongBalls",
  "accurateLongBalls",
  "longballPct",
  "totalTackles",
  "effectiveTackles",
  "tacklePct",
  "interceptions",
  "totalClearance",
  "effectiveClearance",
  "blockedShots",
  "penaltyKickShots",
  "penaltyKickGoals",
];

const STAT_LABELS = {
  possessionPct: "Владение мячом",
  totalShots: "Удары",
  shotsOnTarget: "Удары в створ",
  shotPct: "Точность ударов",
  wonCorners: "Угловые",
  offsides: "Офсайды",
  foulsCommitted: "Фолы",
  yellowCards: "Жёлтые карточки",
  redCards: "Красные карточки",
  saves: "Сейвы",
  totalPasses: "Передачи",
  accuratePasses: "Точные передачи",
  passPct: "Точность передач",
  totalCrosses: "Навесы",
  accurateCrosses: "Точные навесы",
  crossPct: "Точность навесов",
  totalLongBalls: "Длинные передачи",
  accurateLongBalls: "Точные длинные передачи",
  longballPct: "Точность длинных передач",
  totalTackles: "Отборы",
  effectiveTackles: "Удачные отборы",
  tacklePct: "Успешность отборов",
  interceptions: "Перехваты",
  totalClearance: "Выносы",
  effectiveClearance: "Удачные выносы",
  blockedShots: "Заблокированные удары",
  penaltyKickShots: "Удары с пенальти",
  penaltyKickGoals: "Голы с пенальти",
};

const statMapOf = (team) => {
  const map = new Map();

  for (const stat of team?.statistics ?? []) {
    if (stat?.name) map.set(stat.name, stat);
  }

  return map;
};

// ESPN отдаёт и число (`value`), и подпись (`displayValue`). В интерфейсе
// показывается подпись, потому что проценты приходят строкой «45.5».
// Исключение — Pct-метрики: possessionPct уже в процентах, а passPct,
// crossPct, shotPct, longballPct и tacklePct приходят долей (0.6 = 60%).
const percentOf = (name, stat) => {
  // У ESPN `value` может отсутствовать или приходить пустой строкой — тогда
  // единственный источник числа это `displayValue`.
  const rawValue = stat?.value;
  const source =
    rawValue === "" || rawValue === null || rawValue === undefined
      ? stat?.displayValue
      : rawValue;
  const raw = Number(source);

  if (!Number.isFinite(raw)) return null;
  if (name === "possessionPct") return raw;

  return raw <= 1 ? raw * 100 : raw;
};

const formatPercent = (value) => `${Math.round(value * 10) / 10}%`;

const statValue = (name, stat) => {
  const display = String(stat?.displayValue ?? "").trim();
  const number = Number(stat?.value);

  if (name.endsWith("Pct")) {
    const percent = percentOf(name, stat);

    if (percent !== null) return formatPercent(percent);

    return display ? `${display}%` : "";
  }

  if (display) return display;

  return Number.isFinite(number) ? String(number) : "";
};

const statNumber = (name, stat) => {
  if (name.endsWith("Pct")) return percentOf(name, stat) ?? 0;

  const rawValue = stat?.value;
  const source =
    rawValue === "" || rawValue === null || rawValue === undefined
      ? stat?.displayValue
      : rawValue;
  const value = Number(source);

  return Number.isFinite(value) ? value : 0;
};

export const buildStats = (summary) => {
  const teams = summary?.boxscore?.teams ?? [];
  const home = teams.find((team) => team?.homeAway === "home") ?? teams[0];
  const away = teams.find((team) => team?.homeAway === "away") ?? teams[1];

  if (!home || !away) return [];

  const homeStats = statMapOf(home);
  const awayStats = statMapOf(away);
  const rows = [];

  for (const name of STAT_ORDER) {
    const homeStat = homeStats.get(name);
    const awayStat = awayStats.get(name);

    if (!homeStat && !awayStat) continue;

    rows.push({
      label: STAT_LABELS[name] ?? name,
      home: statValue(name, homeStat),
      away: statValue(name, awayStat),
      homeNum: statNumber(name, homeStat),
      awayNum: statNumber(name, awayStat),
    });
  }

  return rows;
};

// ---------------------------------------------------------------------------
// Составы
// ---------------------------------------------------------------------------

// Контракт клиента (LineupColumn.vue): { team, formation, groups: [{ title,
// players: [{ number, name }] }] }. Стартовые и запасные разведены по группам,
// поэтому флаг `starter` в строках не нужен — бейдж «старт» был бы у всех.
const lineupSide = (roster, team) => {
  const players = (roster?.roster ?? [])
    .filter((player) => player?.athlete?.displayName)
    .map((player) => ({
      number: player.jersey ?? null,
      name: player.athlete.displayName,
      starter: Boolean(player.starter),
    }));

  if (!players.length) return null;

  const groups = [];
  const starters = players.filter((player) => player.starter);
  const bench = players.filter((player) => !player.starter);

  if (starters.length) {
    groups.push({
      title: "Стартовый состав",
      players: starters.map(({ number, name }) => ({ number, name })),
    });
  }

  if (bench.length) {
    groups.push({
      title: "Запасные",
      players: bench.map(({ number, name }) => ({ number, name })),
    });
  }

  return {
    team,
    formation: roster?.formation ?? null,
    groups,
  };
};

export const buildLineups = (summary, { homeTeam, awayTeam, swapped }) => {
  const rosters = summary?.rosters ?? [];
  if (!rosters.length) return null;

  const sideOf = (homeAway) =>
    rosters.find((roster) => roster?.homeAway === homeAway) ?? null;

  // `swapped` означает, что провайдеры перечислили команды наоборот — тогда
  // стороны меняются, чтобы подписи совпадали с шапкой Match Center.
  const home = lineupSide(swapped ? sideOf("away") : sideOf("home"), homeTeam);
  const away = lineupSide(swapped ? sideOf("home") : sideOf("away"), awayTeam);

  if (!home && !away) return null;

  return { home, away };
};

// ---------------------------------------------------------------------------
// События матча
// ---------------------------------------------------------------------------

const PERIOD_LABELS = {
  1: "1-й тайм",
  2: "2-й тайм",
  3: "1-й дополнительный",
  4: "2-й дополнительный",
  5: "Серия пенальти",
};

// ESPN отдаёт минуту со штрихами («90'+2'»), а клиент печатает её как есть —
// приводим к виду «90+2'».
const toMinute = (value) => {
  const raw = String(value ?? "").trim();

  if (!raw) return "";

  const cleaned = raw.replace(/'/g, "").replace(/\s+/g, "").trim();

  return cleaned ? `${cleaned}'` : "";
};

const periodOf = (event, fallback) => {
  const number = Number(event?.period?.number);

  return Number.isFinite(number) && number > 0 ? number : fallback;
};

export const buildTimeline = (summary, { homeTeamId, awayTeamId, swapped }) => {
  const keyEvents = summary?.keyEvents ?? [];

  if (!keyEvents.length) return [];

  const espnHomeId = String(homeTeamId ?? "");
  const espnAwayId = String(awayTeamId ?? "");

  const sideOf = (teamId) => {
    const id = String(teamId ?? "");

    if (!id) return null;
    if (id === espnHomeId) return swapped ? "away" : "home";
    if (id === espnAwayId) return swapped ? "home" : "away";

    return null;
  };

  // Счёт считается по ходу событий в нашей ориентации: так он не зависит от
  // того, как ESPN подписывает голы и автоголы.
  let homeScore = 0;
  let awayScore = 0;

  const events = [];

  for (const item of keyEvents) {
    const type = String(item?.type?.type ?? "");
    const typeText = String(item?.type?.text ?? "");
    const side = sideOf(item?.team?.id);
    const shootout = Boolean(item?.shootout);

    if (item?.scoringPlay && !shootout) {
      if (side === "home") homeScore += 1;
      if (side === "away") awayScore += 1;
    }

    // Голы, включая пенальти и автоголы.
    if (type === "goal" || /goal/i.test(typeText)) {
      const [scorer, assistant] = item.participants ?? [];
      const penalty = /penalt/i.test(typeText);
      const own = /own goal/i.test(typeText);
      const period = shootout ? 5 : periodOf(item, 1);

      events.push({
        period,
        periodLabel: PERIOD_LABELS[period] ?? "Матч",
        minute: toMinute(item?.clock?.displayValue),
        type: penalty ? "penalty" : "goal",
        side,
        player: scorer?.athlete?.displayName ?? "",
        assist: own ? "" : assistant?.athlete?.displayName ?? "",
        detail: own ? "Автогол" : penalty ? "Пенальти" : "",
        score: shootout ? "" : `${homeScore}:${awayScore}`,
      });
      continue;
    }

    // Карточки. «Second Yellow» ESPN помечает как отдельный тип, но по смыслу
    // это удаление, поэтому подпись и цвет берутся из текста.
    if (type === "yellow-card" || type === "red-card" || /card/i.test(typeText)) {
      const red =
        type === "red-card" || /red card|second yellow/i.test(typeText);
      const period = periodOf(item, 1);

      events.push({
        period,
        periodLabel: PERIOD_LABELS[period] ?? "Матч",
        minute: toMinute(item?.clock?.displayValue),
        type: red ? "red" : "yellow",
        side,
        player: item.participants?.[0]?.athlete?.displayName ?? "",
        assist: "",
        detail: red ? "Красная карточка" : "Жёлтая карточка",
        score: "",
      });
      continue;
    }

    // Замены: первый участник вышел, второй ушёл.
    if (type === "substitution") {
      const [playerIn, playerOut] = item.participants ?? [];
      const period = periodOf(item, 1);

      events.push({
        period,
        periodLabel: PERIOD_LABELS[period] ?? "Матч",
        minute: toMinute(item?.clock?.displayValue),
        type: "substitution",
        side,
        player: playerIn?.athlete?.displayName ?? "",
        assist: playerOut?.athlete?.displayName ?? "",
        detail: "Замена",
        score: "",
      });
      continue;
    }

    // Перерыв и итог — те же строки, что раньше рисовал footballService.
    if (type === "halftime") {
      events.push({
        period: 1,
        periodLabel: PERIOD_LABELS[1],
        minute: "45'",
        type: "info",
        side: null,
        player: "Перерыв",
        assist: "",
        detail: "",
        score: `${homeScore}:${awayScore}`,
      });
      continue;
    }

    if (type === "end-regular-time" || type === "full-time") {
      events.push({
        period: 2,
        periodLabel: PERIOD_LABELS[2],
        minute: "90'",
        type: "info",
        side: null,
        player: "Итог",
        assist: "",
        detail: "",
        score: `${homeScore}:${awayScore}`,
      });
    }
  }

  return events;
};

// ---------------------------------------------------------------------------
// Публичный вход
// ---------------------------------------------------------------------------

// Возвращает { eventId, matched, stats, lineups, timeline, venue } или null,
// если ESPN выключен, матч не нашёлся или у события нет данных. Ошибки запросов
// гасятся внутри: детали матча из football-data.org важнее обогащения.
export const getEspnFootballExtras = async ({
  leagueCode,
  utcDate,
  homeTeam,
  awayTeam,
  status,
}) => {
  if (!isEspnStatsEnabled()) return null;

  const isoDate = String(utcDate ?? "").slice(0, 10);

  if (!isoDate || !homeTeam || !awayTeam) return null;

  const found = await findEspnEvent({
    leagueCode,
    isoDate,
    homeTeam,
    awayTeam,
    utcDate,
  });

  if (!found) return null;

  const summary = await fetchSummary(found.event.id, {
    live: status === "LIVE",
  }).catch((error) => {
    console.warn(
      `[ESPN] summary ${found.event.id}: ${error.message} — раздел пропущен.`,
    );
    return null;
  });

  if (!summary) return null;

  const competitors = competitorsOf(found.event);
  const timeline = buildTimeline(summary, {
    homeTeamId: sideOfEvent(found.event, "home")?.team?.id,
    awayTeamId: sideOfEvent(found.event, "away")?.team?.id,
    swapped: found.swapped,
  });
  const stats = buildStats(summary);
  const lineups = buildLineups(summary, {
    homeTeam,
    awayTeam,
    swapped: found.swapped,
  });
  const venue = summary.gameInfo?.venue?.fullName ?? null;

  if (!stats.length && !lineups && !timeline.length && !venue) return null;

  return {
    eventId: found.event.id,
    // `matched` не используется клиентом, но пригодится в smoke-скриптах: по
    // нему видно, какое событие ESPN сопоставилось с матчем.
    matched: competitors.map((competitor) => ({
      side: competitor?.homeAway ?? null,
      team: teamName(competitor),
      score: competitor?.score ?? null,
    })),
    stats,
    lineups,
    timeline,
    venue,
  };
};