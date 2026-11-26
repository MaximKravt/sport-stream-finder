import axios from "axios";
import "dotenv/config";
import { getEspnFootballExtras, isEspnStatsEnabled } from "./espnStatsService.js";
import { footballLeagueLogo } from "./leagueLogos.js";

// football-data.org v4 is the single source for football matches and standings.
// The free TIER_ONE plan covers the top competitions (PL, PD, SA, BL1, FL1, CL,
// DED, PPL, ELC, BSA, EC, WC) and allows 10 requests per minute.
const FOOTBALL_API_BASE = "https://api.football-data.org/v4";

// Backup source for the UEFA Nations League: it is not part of the football-data.org
// free feed, so its matches are pulled from footballdata.io (free plan: 1000
// requests per month, authenticated with "Authorization: Bearer").
const FOOTBALL_DATA_IO_BASE = "https://footballdata.io/api/v1";

// YYYY-MM-DD — the calendar day the API filters by (UTC).
const toDateString = (date) => date.toISOString().split("T")[0];

const todayString = () => toDateString(new Date());

// Date arithmetic is done in UTC so the value never drifts with the local offset.
const shiftDate = (isoDate, days) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return toDateString(date);
};

const toInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

// ---------------------------------------------------------------------------
// HTTP layer
// ---------------------------------------------------------------------------

// The API authenticates with the X-Auth-Token header — "Authorization: Bearer"
// is answered with HTTP 401 missing_api_key.
const requestApi = (apiKey, path, params) =>
  axios.get(`${FOOTBALL_API_BASE}${path}`, {
    timeout: 10000,
    headers: { "X-Auth-Token": apiKey, Accept: "application/json" },
    params,
  });

const readApiKey = () => {
  const apiKey = process.env.FOOTBALL_DATA_KEY?.trim();

  if (!apiKey) {
    console.warn(
      "[Football] FOOTBALL_DATA_KEY is not set — football data will be skipped. Add it to server/.env",
    );
    return null;
  }

  return apiKey;
};

// footballdata.io authenticates with "Authorization: Bearer" and is a backup: a
// missing key only skips its feed instead of failing the request.
const requestIoApi = (apiKey, path) =>
  axios.get(`${FOOTBALL_DATA_IO_BASE}${path}`, {
    timeout: 15000,
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  });

const readIoApiKey = () => process.env.FOOTBALL_DATA_IO_KEY?.trim() || null;

// v4 reports failures as { message, errorCode } (older payloads use error.code).
const describeError = (error) => {
  const data = error.response?.data;

  return {
    status: error.response?.status,
    message: data?.message || data?.error?.message || error.message,
    code: data?.errorCode ?? data?.error?.code,
  };
};

const logApiError = (scope, error, requestedWindow) => {
  const { status, message, code } = describeError(error);
  const suffix = code ? ` ${code}` : "";
  const where = requestedWindow ? ` for ${requestedWindow}` : "";

  if (status === 400 || status === 401) {
    console.error(
      `[Football] ${scope}: API token rejected (HTTP ${status}${suffix})${where}: ${message}`,
    );
    console.error(
      "[Football] Проверьте FOOTBALL_DATA_KEY в server/.env — токен невалиден или отозван.",
    );
  } else if (status === 403) {
    console.error(
      `[Football] ${scope}: not part of your plan (HTTP 403${suffix})${where}: ${message}`,
    );
  } else if (status === 429) {
    console.error(
      `[Football] ${scope}: request limit reached (HTTP 429${suffix})${where}: ${message}`,
    );
    console.error(
      "[Football] Бесплатный тариф football-data.org — 10 запросов в минуту.",
    );
  } else if (status) {
    console.error(
      `[Football] ${scope}: request failed (HTTP ${status}${suffix})${where}: ${message}`,
    );
  } else {
    console.error(`[Football] ${scope}: request failed${where}: ${message}`);
  }
};

// Errors carry the upstream status so callers (e.g. the standings route) can map
// them onto their own HTTP codes.
const apiFailure = (message, status) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

// Some records arrive double-encoded: "MÃ¡laga CF" instead of "Málaga CF" (raw
// bytes C3 83 C2 A1 for "á"). Repair them only when the mojibake signature is
// present, so correct strings are left untouched.
const MOJIBAKE_RE =
  /Ã[\u0080-\u00BF]|Â[\u0080-\u00BF]|â€|Ð[\u0080-\u00BF]|Ñ[\u0080-\u00BF]/;

export const fixEncoding = (value) => {
  if (typeof value !== "string" || !MOJIBAKE_RE.test(value)) return value;

  const repaired = Buffer.from(value, "latin1").toString("utf8");
  // Drop the repair if it produced invalid characters
  return repaired.includes("\uFFFD") ? value : repaired;
};

// ---------------------------------------------------------------------------
// Matches — GET /matches?competitions=&dateFrom=&dateTo=
// ---------------------------------------------------------------------------

// Competitions of the football feed. The request is filtered by them, because the
// free plan answers the unfiltered /matches with a single competition only.
const FOOTBALL_MATCH_COMPETITIONS = [
  "PL",
  "PD",
  "SA",
  "BL1",
  "FL1",
  "DED",
  "PPL",
  "BSA",
  "ELC",
  "CL",
];

// The client polls /api/matches every 30 seconds and the live poller asks every
// two minutes, while the free plan allows only 10 requests per minute — so an
// identical request inside the same 30 second window is served from memory.
const MATCHES_CACHE_TTL_MS = 30 * 1000;

let matchesCache = { key: null, expiresAt: 0, value: null };

const readMatchesCache = (key) =>
  matchesCache.key === key && matchesCache.expiresAt > Date.now()
    ? matchesCache.value
    : null;

const writeMatchesCache = (key, value) => {
  matchesCache = { key, expiresAt: Date.now() + MATCHES_CACHE_TTL_MS, value };
  return value;
};

// v4 statuses → the three states the UI understands. IN_PLAY / PAUSED mean "on
// the pitch right now", FINISHED / AWARDED are over (AWARDED is a result granted
// after the fact, so it must not be shown as an upcoming match).
const normalizeStatus = (match) => {
  const raw = String(match.status ?? "").toUpperCase();

  if (raw === "IN_PLAY" || raw === "PAUSED") return "LIVE";
  if (raw === "FINISHED" || raw === "AWARDED") return "FINISHED";

  return "UPCOMING";
};

// Id команды для профиля клуба (GET /api/teams/:id): это числовой id
// football-data.org, тот же, что в /teams/{id}.
const toFootballTeamId = (teamId) =>
  teamId === null || teamId === undefined || teamId === ""
    ? null
    : `fb_${teamId}`;

const mapMatch = (match, index) => {
  const status = normalizeStatus(match);

  return {
    id: `fb_${match.id ?? index}`,
    sport: "football",
    league: fixEncoding(match.competition?.name || "Футбол"),
    // Эмблему турнира v4 отдаёт вместе с соревнованием; если её нет, берётся
    // картинка по коду лиги (клиент без картинки рисует кружок с инициалами).
    leagueLogo:
      match.competition?.emblem ?? footballLeagueLogo(match.competition?.code),
    homeTeam: fixEncoding(
      match.homeTeam?.name || match.homeTeam?.shortName || "Хозяева",
    ),
    awayTeam: fixEncoding(
      match.awayTeam?.name || match.awayTeam?.shortName || "Гости",
    ),
    // v4 exposes a three-letter abbreviation (tla) next to the name; the stream
    // sites use the same kind of code in their logo paths.
    homeTeamCode: match.homeTeam?.tla ?? null,
    awayTeamCode: match.awayTeam?.tla ?? null,
    // Эмблемы клубов v4 отдаёт вместе с командой — карточка матча их показывает
    // (без картинки клиент рисует кружок с инициалами).
    homeTeamLogo: match.homeTeam?.crest ?? null,
    awayTeamLogo: match.awayTeam?.crest ?? null,
    homeTeamId: toFootballTeamId(match.homeTeam?.id),
    awayTeamId: toFootballTeamId(match.awayTeam?.id),
    homeScore: match.score?.fullTime?.home ?? 0,
    awayScore: match.score?.fullTime?.away ?? 0,
    status,
    // v4 exposes the running minute for live matches; the label is the fallback.
    period:
      status === "LIVE" ? (match.minute ? `${match.minute}'` : "1st/2nd Half") : "",
    startTime: match.utcDate ?? null,
  };
};

// The window always spans two days (today + tomorrow): the free plan answers a
// single-day window (dateFrom = dateTo) with an empty list, and the extra day
// also covers the UTC offset case where a late fixture is already filed under
// tomorrow's date.
const MATCHES_WINDOW_DAYS = 1;

const requestMatches = async (apiKey, dateFrom, dateTo) => {
  const response = await requestApi(apiKey, "/matches", {
    competitions: FOOTBALL_MATCH_COMPETITIONS.join(","),
    dateFrom,
    dateTo,
  });

  return Array.isArray(response.data?.matches) ? response.data.matches : [];
};

// `forDate` (YYYY-MM-DD) exists so the tests can ask for a known matchday;
// production calls always leave it empty and get the current UTC day.
export const getFootballMatches = async (forDate) => {
  const apiKey = readApiKey();
  if (!apiKey) return [];

  const today = forDate ? String(forDate).slice(0, 10) : todayString();
  const cached = readMatchesCache(today);
  if (cached) return cached;

  const until = shiftDate(today, MATCHES_WINDOW_DAYS);

  try {
    const matches = await requestMatches(apiKey, today, until);

    if (matches.length === 0) {
      console.info(
        `[Football] football-data.org has no matches for ${today}..${until}.`,
      );
    }

    // Cached even when empty, so a quiet day does not hit the API on every poll.
    return writeMatchesCache(today, matches.map(mapMatch));
  } catch (error) {
    logApiError("Matches", error, `${today}..${until}`);
    return [];
  }
};

// ---------------------------------------------------------------------------
// Nations League — GET /matches/date/{date} (backup source: footballdata.io)

// The footballdata.io day feed is documented as /fixtures/date/{date}, but on the
// live deployment that path (and /fixtures?date=) answers HTTP 404 while
// /matches/date/{date} works. The candidates are tried in order, and a 404 means
// "alias missing" rather than "no matches": a day without fixtures still answers
// HTTP 200 with an empty list.
const IO_DATE_PATHS = [
  (date) => `/matches/date/${date}`,
  (date) => `/fixtures/date/${date}`,
  (date) => `/fixtures/results?date=${date}`,
];

// Without a date the feed is asked for "today"; the dated route backs it up.
const IO_TODAY_PATHS = [
  () => "/fixtures/today",
  (date) => `/matches/date/${date}`,
];

// One feed mixes every competition the provider covers, so the Nations League
// matches have to be picked out by name ("UEFA Nations League" / "Лига наций").
const NATIONS_LEAGUE_RE = /nations\s*league|лига\s*наций/i;

const NATIONS_LEAGUE_FALLBACK_LABEL = "Лига наций УЕФА";

// The free plan allows 1000 requests per month while /api/matches polls every 30
// seconds, so this feed is cached for an hour; only a live match of the feed
// shortens the window, where the score is worth the extra requests.
const IO_CACHE_TTL_MS = 60 * 60 * 1000;
const IO_CACHE_LIVE_TTL_MS = 5 * 60 * 1000;

let ioCache = { key: null, expiresAt: 0, value: null };

const readIoCache = (key) =>
  ioCache.key === key && ioCache.expiresAt > Date.now() ? ioCache.value : null;

const writeIoCache = (key, value, ttlMs) => {
  ioCache = { key, expiresAt: Date.now() + ttlMs, value };
  return value;
};

// Provider statuses: complete / incomplete / suspended / canceled (plus a live
// value while a match is being played). The patterns are anchored, so the
// scheduled state ("incomplete") cannot read as "complete".
const IO_FINISHED_RE =
  /^(complete|completed|finished|final|played|aet|after_?penalt\w*)$/;
const IO_LIVE_RE = /^(live|in_?play|in_?progress|1h|2h|ht|et|pen|penalties)$/;

const normalizeIoStatus = (match) => {
  const raw = String(match?.status ?? "")
    .trim()
    .toLowerCase();

  if (IO_FINISHED_RE.test(raw)) return "FINISHED";
  if (IO_LIVE_RE.test(raw)) return "LIVE";

  // The localized label is the last resort for an unknown machine value
  // ("Scheduled" is the scheduled state and matches nothing here). Anything
  // unclear — suspended / canceled — stays UPCOMING, like a postponed match of
  // the primary feed.
  const localized = String(match?.status_localized ?? "")
    .trim()
    .toLowerCase();

  if (/finish|заверш|законч/.test(localized)) return "FINISHED";
  if (/live|progress|идёт|идет/.test(localized)) return "LIVE";

  return "UPCOMING";
};

// `date_unix` is the absolute kick-off in UTC seconds; `match_date` is written in
// the league's local time zone, so it is only the fallback.
const ioStartTime = (match) => {
  const seconds = Number(match?.date_unix);
  if (Number.isFinite(seconds) && seconds > 0) {
    return new Date(seconds * 1000).toISOString();
  }

  const raw =
    typeof match?.match_date === "string" ? match.match_date.trim() : "";
  if (!raw) return null;

  const parsed = new Date(`${raw.replace(" ", "T")}Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

const isNationsLeague = (match) => {
  const league = match?.league ?? {};

  return NATIONS_LEAGUE_RE.test(
    `${league.name ?? ""} ${league.competition_name ?? ""} ${match?.league_name ?? ""}`,
  );
};

// The provider has no running minute: it is used when present, the localized
// label ("1st Half") otherwise.
const ioLiveLabel = (match) => {
  const minute = Number(match?.minute ?? match?.elapsed);
  if (Number.isFinite(minute) && minute > 0) return `${minute}'`;

  const localized = String(match?.status_localized ?? "").trim();
  return localized && !/^live$/i.test(localized) ? localized : "В эфире";
};

// Standings — GET /competitions/{code}/standings
// ---------------------------------------------------------------------------

// Competition codes this project asks for standings.
export const FOOTBALL_STANDINGS_CODES = [
  "PL",
  "PD",
  "SA",
  "BL1",
  "FL1",
  "DED",
  "PPL",
  "BSA",
  "ELC",
  "CL",
];

const resolveStandingsCode = (leagueCode) => {
  const code = String(leagueCode ?? "")
    .trim()
    .toUpperCase();

  if (!FOOTBALL_STANDINGS_CODES.includes(code)) {
    throw apiFailure(
      `Неизвестный код лиги: ${leagueCode || "—"}. Доступны: ${FOOTBALL_STANDINGS_CODES.join(", ")}.`,
      400,
    );
  }

  return code;
};

// v4 answers one block per table type (TOTAL / HOME / AWAY); only the overall
// table is needed.
const pickTotalTable = (payload) =>
  payload?.standings?.find((block) => block.type === "TOTAL")?.table ??
  payload?.standings?.[0]?.table ??
  [];

// One request per competition: the flat getStandings() list and the richer table
// built by standingsService (which caches it for 20 minutes) both use this
// payload, so the 10 requests/minute limit is not an issue.
export const fetchCompetitionStandings = async (leagueCode) => {
  const code = resolveStandingsCode(leagueCode);
  const apiKey = readApiKey();

  if (!apiKey) {
    throw apiFailure(
      "FOOTBALL_DATA_KEY не задан — добавьте токен football-data.org в server/.env.",
      500,
    );
  }

  const path = `/competitions/${code}/standings`;
  let response;

  try {
    response = await requestApi(apiKey, path);
  } catch (error) {
    logApiError(`Standings ${code}`, error);
    const { status } = describeError(error);

    if (status === 404) {
      throw apiFailure(`Турнир ${code} не найден в football-data.org.`, 404);
    }

    if (status === 403) {
      throw apiFailure(
        `Лига ${code} недоступна на текущем тарифе football-data.org.`,
        403,
      );
    }

    if (status === 400 || status === 401) {
      throw apiFailure(
        "Токен FOOTBALL_DATA_KEY отклонён football-data.org (HTTP 400/401).",
        502,
      );
    }

    if (status === 429) {
      throw apiFailure(
        "Исчерпан лимит запросов football-data.org (10 в минуту). Попробуйте через минуту.",
        429,
      );
    }

    throw apiFailure(
      `Не удалось получить таблицу ${code}. Попробуйте позже.`,
      502,
    );
  }

  const payload = response.data ?? {};
  const table = pickTotalTable(payload);

  if (table.length === 0) {
    throw apiFailure(
      `football-data.org вернул пустую таблицу для ${code}.`,
      502,
    );
  }

  return {
    code,
    source: `${FOOTBALL_API_BASE}${path}`,
    competition: payload.competition ?? null,
    area: payload.area ?? null,
    season: payload.season ?? null,
    table,
  };
};

// Flat table: one row per club, the shape the module exposes to its callers.
export const getStandings = async (leagueCode) => {
  const { table } = await fetchCompetitionStandings(leagueCode);

  return table.map((entry, index) => ({
    position: toInt(entry.position) || index + 1,
    team: fixEncoding(entry.team?.name || entry.team?.shortName || "—"),
    playedGames: toInt(entry.playedGames),
    won: toInt(entry.won),
    draw: toInt(entry.draw),
    lost: toInt(entry.lost),
    goalsFor: toInt(entry.goalsFor),
    goalsAgainst: toInt(entry.goalsAgainst),
    points: toInt(entry.points),
    // Kept next to the fields above so the standings UI can show club crests.
    teamId: entry.team?.id ?? null,
    crest: entry.team?.crest ?? null,
  }));
};
// ---------------------------------------------------------------------------
// Match Center — детали одного матча
// ---------------------------------------------------------------------------
//
// Бесплатный тариф football-data.org отдаёт по матчу только счёт и служебные
// поля: статистики и составов в v4 нет, событий (голы, карточки, замены) — тоже.
// Поэтому эти разделы добираются из публичного JSON ESPN (espnStatsService.js):
// если событие нашлось, клиент показывает статистику, составы и ход матча.
// Флаг ESPN_STATS=off в server/.env возвращает прежнее поведение — разделы
// помечаются unsupported («провайдер не отдаёт»).
//
//   /matches/{id}                                — счёт, стадион, арбитры, тур
//   /matches/{id}/head2head?limit=10             — очные встречи
//   /teams/{id}/matches?status=FINISHED&limit=5  — форма
//
// Одна загрузка деталей — 4 запроса при лимите 10 в минуту, поэтому результат
// кэшируется на 5 минут. ESPN кэшируется отдельно: расписание дня — 10 минут,
// сводка живого матча — 30 секунд.

const FOOTBALL_DETAIL_TTL_MS = 5 * 60 * 1000;
const footballDetailsCache = new Map();

const STAGE_LABELS = {
  REGULAR_SEASON: "Регулярный сезон",
  GROUP_STAGE: "Групповой этап",
  PLAYOFFS: "Плей-офф",
  LEAGUE_PHASE: "Общий этап",
  QUALIFICATION: "Квалификация",
};

// «2026/27» из season.startDate / season.endDate.
const seasonLabel = (season) => {
  const start = String(season?.startDate ?? "").slice(0, 4);
  const end = String(season?.endDate ?? "").slice(2, 4);
  return start && end ? `${start}/${end}` : "";
};

const stageLabel = (match) => {
  const stage = STAGE_LABELS[match.stage] ?? "";
  const matchday = match.matchday ? `Тур ${match.matchday}` : "";

  return [stage, matchday].filter(Boolean).join(" · ");
};

const scoreOf = (match) => {
  const fullTime = match?.score?.fullTime ?? {};

  return typeof fullTime.home === "number" && typeof fullTime.away === "number"
    ? { home: fullTime.home, away: fullTime.away }
    : null;
};

// Счёт по таймам — единственное «событие», которое отдаёт бесплатный тариф.
const buildFootballTimeline = (match, status) => {
  const halfTime = match.score?.halfTime ?? {};
  const fullTime = match.score?.fullTime ?? {};
  const events = [];

  if (typeof halfTime.home === "number" && typeof halfTime.away === "number") {
    events.push({
      period: 1,
      periodLabel: "1-й тайм",
      minute: "45'",
      type: "info",
      side: null,
      player: "Перерыв",
      assist: "",
      detail: "",
      score: `${halfTime.home}:${halfTime.away}`,
    });
  }

  if (typeof fullTime.home === "number" && typeof fullTime.away === "number") {
    events.push({
      period: 2,
      periodLabel: "2-й тайм",
      minute: status === "FINISHED" ? "90'" : "",
      type: "info",
      side: null,
      player: status === "FINISHED" ? "Итог" : "Текущий счёт",
      assist: "",
      detail: "",
      score: `${fullTime.home}:${fullTime.away}`,
    });
  }

  return events;
};
// Форма: последние завершённые матчи команды, счёт — в её пользу. Текущий матч
// исключаем — он и так показан в шапке Match Center.
const toFootballForm = (matches, teamId, currentMatchId) =>
  (matches ?? [])
    .filter((match) => match.id !== currentMatchId)
    .map((match) => {
      const score = scoreOf(match);
      if (!score) return null;

      const isHome = match.homeTeam?.id === teamId;
      const own = isHome ? score.home : score.away;
      const opponentScore = isHome ? score.away : score.home;
      const opponent = isHome ? match.awayTeam : match.homeTeam;

      return {
        result: own > opponentScore ? "W" : own === opponentScore ? "D" : "L",
        opponent: fixEncoding(opponent?.shortName || opponent?.name || ""),
        opponentLogo: opponent?.crest ?? null,
        score: `${own}:${opponentScore}`,
        venue: isHome ? "home" : "away",
        date: String(match.utcDate ?? "").slice(0, 10) || null,
        note: null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 5);

// Очные встречи: сводка считается в пользу команд текущего матча (aggregates
// провайдера приходят для этого запроса нулевыми, поэтому не используются).
const toFootballH2h = (payload, { homeId, awayId, currentMatchId }) => {
  const summary = {
    total: 0,
    homeWins: 0,
    draws: 0,
    awayWins: 0,
    homeGoals: 0,
    awayGoals: 0,
  };
  const meetings = [];

  for (const match of payload?.matches ?? []) {
    if (match.id === currentMatchId) continue;

    const score = scoreOf(match);
    if (!score) continue;

    const homeIsCurrentHome = match.homeTeam?.id === homeId;
    summary.total += 1;
    summary.homeGoals += homeIsCurrentHome ? score.home : score.away;
    summary.awayGoals += homeIsCurrentHome ? score.away : score.home;

    if (score.home === score.away) {
      summary.draws += 1;
    } else {
      const winnerId =
        score.home > score.away ? match.homeTeam?.id : match.awayTeam?.id;
      if (winnerId === homeId) summary.homeWins += 1;
      if (winnerId === awayId) summary.awayWins += 1;
    }

    meetings.push({
      date: String(match.utcDate ?? "").slice(0, 10) || null,
      homeTeam: fixEncoding(
        match.homeTeam?.shortName || match.homeTeam?.name || "",
      ),
      awayTeam: fixEncoding(
        match.awayTeam?.shortName || match.awayTeam?.name || "",
      ),
      homeLogo: match.homeTeam?.crest ?? null,
      awayLogo: match.awayTeam?.crest ?? null,
      homeScore: score.home,
      awayScore: score.away,
      note: fixEncoding(match.competition?.name ?? "") || null,
    });
  }

  meetings.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  return {
    title: "Очные встречи",
    summary,
    meetings: meetings.slice(0, 8),
  };
};

// Публичный вход Match Center для футбола. force — кнопка «Обновить» на
// клиенте: значение минует собственный кэш деталей (у football-data.org лимит
// 10 запросов в минуту, поэтому обновление инициирует только пользователь).
export const getFootballMatchDetails = async (matchId, { force = false } = {}) => {
  const id = String(matchId ?? "").trim();

  if (!/^\d+$/.test(id)) {
    throw Object.assign(new Error(`Некорректный id матча: ${id}`), {
      providerStatus: 400,
    });
  }

  const cached = footballDetailsCache.get(id);
  if (!force && cached && cached.expiresAt > Date.now()) return cached.value;

  const apiKey = readApiKey();
  if (!apiKey) {
    throw Object.assign(new Error("FOOTBALL_DATA_KEY is not set"), {
      providerStatus: 500,
    });
  }

  const [matchResponse, h2hResponse] = await Promise.all([
    requestApi(apiKey, `/matches/${id}`),
    // Очные встречи — необязательный раздел: без них остальное всё равно покажем.
    requestApi(apiKey, `/matches/${id}/head2head`, { limit: 10 }).catch(
      (error) => {
        logApiError("Head2Head", error, id);
        return null;
      },
    ),
  ]);

  const match = matchResponse.data;
  if (!match?.id) {
    throw Object.assign(new Error(`Матч ${id} не найден.`), {
      providerStatus: 404,
    });
  }

  const homeId = match.homeTeam?.id ?? null;
  const awayId = match.awayTeam?.id ?? null;
  const status = normalizeStatus(match);
  const fullTime = match.score?.fullTime ?? {};

  // Названия нужны и в ответе, и в поиске события ESPN — считаем один раз.
  const homeName = fixEncoding(
    match.homeTeam?.name || match.homeTeam?.shortName || "Хозяева",
  );
  const awayName = fixEncoding(
    match.awayTeam?.name || match.awayTeam?.shortName || "Гости",
  );

  // Статистика, составы и события матча: бесплатный тариф football-data.org их
  // не отдаёт, поэтому раздел добирается из ESPN (espnStatsService.js). Запрос
  // идёт параллельно с формой, а сбой обогащения не мешает остальному ответу.
  const espnExtras = getEspnFootballExtras({
    leagueCode: match.competition?.code,
    utcDate: match.utcDate,
    homeTeam: homeName,
    awayTeam: awayName,
    status,
  }).catch((error) => {
    console.warn(`[Football] ESPN extras for ${id}: ${error.message}`);
    return null;
  });

  const [homeForm, awayForm] = await Promise.all([
    homeId
      ? requestApi(apiKey, `/teams/${homeId}/matches`, {
          status: "FINISHED",
          limit: 5,
        })
          .then((response) =>
            toFootballForm(response.data?.matches, homeId, match.id),
          )
          .catch(() => [])
      : [],
    awayId
      ? requestApi(apiKey, `/teams/${awayId}/matches`, {
          status: "FINISHED",
          limit: 5,
        })
          .then((response) =>
            toFootballForm(response.data?.matches, awayId, match.id),
          )
          .catch(() => [])
      : [],
  ]);

  const espn = await espnExtras;

  const referees = (match.referees ?? []).map((referee) => ({
    name: fixEncoding(referee.name ?? ""),
    type: String(referee.type ?? "REFEREE").toUpperCase(),
  }));

  const value = {
    // Обогащение из ESPN подписано в provider, чтобы в интерфейсе и логах было
    // видно, откуда взялись статистика и составы.
    provider: espn ? "football-data.org + ESPN" : "football-data.org",
    league: fixEncoding(match.competition?.name || "Футбол"),
    // Логотип турнира для шапки Match Center.
    leagueLogo:
      match.competition?.emblem ?? footballLeagueLogo(match.competition?.code),
    homeTeam: homeName,
    awayTeam: awayName,
    homeTeamId: toFootballTeamId(match.homeTeam?.id),
    awayTeamId: toFootballTeamId(match.awayTeam?.id),
    // Эмблемы для шапки Match Center.
    homeTeamLogo: match.homeTeam?.crest ?? null,
    awayTeamLogo: match.awayTeam?.crest ?? null,
    homeScore: fullTime.home ?? 0,
    awayScore: fullTime.away ?? 0,
    status,
    startTime: match.utcDate ?? null,
    period:
      status === "LIVE" ? (match.minute ? `${match.minute}'` : "Live") : "",
    info: {
      // ESPN отдаёт арену даже там, где v4 её не прислал (кубки, нейтральные поля).
      venue: fixEncoding(match.venue ?? "") || espn?.venue || "",
      location: fixEncoding(match.area?.name ?? ""),
      date: String(match.utcDate ?? "").slice(0, 10) || null,
      season: seasonLabel(match.season),
      stage: stageLabel(match),
      coaches: [],
      referees: referees
        .filter((referee) => !referee.type.includes("ASSISTANT"))
        .map((referee) => referee.name)
        .filter(Boolean),
      linesmen: referees
        .filter((referee) => referee.type.includes("ASSISTANT"))
        .map((referee) => referee.name)
        .filter(Boolean),
    },
    // ESPN даёт голы, карточки и замены — если события нашлись, они заменяют
    // минимальный таймлайн из счёта по таймам.
    timeline: espn?.timeline?.length
      ? espn.timeline
      : buildFootballTimeline(match, status),
    stats: espn?.stats ?? [],
    lineups: espn?.lineups ?? null,
    h2h: toFootballH2h(h2hResponse?.data, {
      homeId,
      awayId,
      currentMatchId: match.id,
    }),
    form: { home: homeForm, away: awayForm },
    // Обогащение включено — значит статистика и составы у провайдера есть,
    // и пустой раздел должен попасть в `degraded` («данных за матч нет»), а не
    // в `unsupported`. Без флага поведение прежнее: разделов нет в принципе.
    unsupported: isEspnStatsEnabled() ? [] : ["stats", "lineups"],
  };

  footballDetailsCache.set(id, {
    expiresAt: Date.now() + FOOTBALL_DETAIL_TTL_MS,
    value,
  });

  return value;
};

// ---------------------------------------------------------------------------
// Профиль команды — результаты, календарь, состав
// ---------------------------------------------------------------------------
//
// Источник — football-data.org v4:
//   /teams/{id}                    — клуб: арена, год основания, тренер, состав;
//   /teams/{id}/matches?status=... — сыгранные матчи и календарь.
//
// Бесплатный тариф отдаёт состав только для клубов топ-лиг: если `squad` пуст,
// раздел помечается как недоступный у провайдера.

const FOOTBALL_SQUAD_GROUPS = [
  { key: "goalkeeper", title: "Вратари" },
  { key: "defence", title: "Защитники" },
  { key: "midfield", title: "Полузащитники" },
  { key: "offence", title: "Нападающие" },
];

const FOOTBALL_POSITION_KEYS = FOOTBALL_SQUAD_GROUPS.map((group) => group.key);

// API отдаёт только дату рождения — возраст считаем сами.
const ageFromBirthDate = (value) => {
  const birth = new Date(String(value ?? ""));
  if (Number.isNaN(birth.getTime())) return null;

  const year = 365.25 * 24 * 60 * 60 * 1000;
  return Math.max(0, Math.floor((Date.now() - birth.getTime()) / year));
};

// Заявка: позиция из API — Goalkeeper / Defence / Midfield / Offence.
// Незнакомые позиции не теряем, а показываем отдельной группой.
const toFootballSquad = (squad) => {
  const groups = FOOTBALL_SQUAD_GROUPS.map(({ key, title }) => ({
    title,
    players: (squad ?? []).filter(
      (player) => String(player?.position ?? "").toLowerCase() === key,
    ),
  }));

  const others = (squad ?? []).filter(
    (player) =>
      !FOOTBALL_POSITION_KEYS.includes(
        String(player?.position ?? "").toLowerCase(),
      ),
  );
  if (others.length > 0) groups.push({ title: "Прочие", players: others });

  return groups
    .map((group) => ({
      title: group.title,
      players: group.players
        .map((player) => ({
          number: player.shirtNumber ?? null,
          name: fixEncoding(player.name ?? ""),
          position: player.position ?? "",
          country: player.nationality ?? "",
          age: ageFromBirthDate(player.dateOfBirth),
          image: null,
        }))
        .sort((a, b) => (a.number ?? 99) - (b.number ?? 99)),
    }))
    .filter((group) => group.players.length > 0);
};

// Строка списка матчей клуба: results = true — сыгранный матч со счётом,
// false — матч календаря.
const toFootballTeamMatch = (match, teamId, { results }) => {
  const isHome = match.homeTeam?.id === teamId;
  const opponent = isHome ? match.awayTeam : match.homeTeam;
  const fullTime = match.score?.fullTime ?? {};
  const hasScore =
    typeof fullTime.home === "number" && typeof fullTime.away === "number";
  const own = hasScore ? (isHome ? fullTime.home : fullTime.away) : null;
  const opponentScore = hasScore
    ? isHome
      ? fullTime.away
      : fullTime.home
    : null;
  // v4 кладёт в score отдельные блоки для овертайма и серии пенальти.
  const note =
    typeof match.score?.penalties?.home === "number"
      ? "по пенальти"
      : typeof match.score?.extraTime?.home === "number"
        ? "в доп. время"
        : null;

  return {
    matchId: match.id ? `fb_${match.id}` : null,
    date: String(match.utcDate ?? "").slice(0, 10) || null,
    competition: fixEncoding(match.competition?.name ?? ""),
    opponent: fixEncoding(opponent?.name || opponent?.shortName || ""),
    opponentId: toFootballTeamId(opponent?.id),
    opponentLogo: opponent?.crest ?? null,
    venue: isHome ? "home" : "away",
    startTime: match.utcDate ?? null,
    score: results && hasScore ? `${own}:${opponentScore}` : "",
    ownScore: results ? own : null,
    opponentScore: results ? opponentScore : null,
    result:
      !results || !hasScore
        ? null
        : own > opponentScore
          ? "W"
          : own < opponentScore
            ? "L"
            : "D",
    note,
  };
};

// Публичный вход профиля команды для football-data.org.
export const getFootballTeamProfile = async (teamId) => {
  const apiKey = readApiKey();
  if (!apiKey) {
    throw Object.assign(new Error("FOOTBALL_DATA_KEY is not set"), {
      providerStatus: 500,
    });
  }

  // Сыгранные матчи и календарь — необязательные разделы: без них профиль
  // клуба всё равно показываем.
  const [teamResponse, finishedResponse, scheduledResponse] = await Promise.all([
    requestApi(apiKey, `/teams/${teamId}`),
    requestApi(apiKey, `/teams/${teamId}/matches`, {
      status: "FINISHED",
      limit: 5,
    }).catch((error) => {
      logApiError("TeamMatches", error, teamId);
      return null;
    }),
    requestApi(apiKey, `/teams/${teamId}/matches`, {
      status: "SCHEDULED",
      limit: 5,
    }).catch((error) => {
      logApiError("TeamMatches", error, teamId);
      return null;
    }),
  ]);

  const team = teamResponse.data;
  if (!team?.id) {
    throw Object.assign(new Error(`Команда ${teamId} не найдена.`), {
      providerStatus: 404,
    });
  }

  // v4 отдаёт матчи по возрастанию даты — для каждого раздела свой порядок.
  const byDate = (matches, direction) =>
    [...(matches ?? [])].sort((a, b) =>
      direction === "desc"
        ? String(b.utcDate).localeCompare(String(a.utcDate))
        : String(a.utcDate).localeCompare(String(b.utcDate)),
    );

  const results = byDate(finishedResponse?.data?.matches, "desc")
    .slice(0, 5)
    .map((match) => toFootballTeamMatch(match, team.id, { results: true }));

  const calendar = byDate(scheduledResponse?.data?.matches, "asc")
    .slice(0, 5)
    .map((match) => toFootballTeamMatch(match, team.id, { results: false }));

  const squadGroups = toFootballSquad(team.squad);
  const competition = fixEncoding(team.runningCompetitions?.[0]?.name ?? "");

  return {
    provider: "football-data.org",
    league: competition || "Футбол",
    team: {
      name: fixEncoding(team.name ?? team.shortName ?? "Клуб"),
      logo: team.crest ?? null,
      location: fixEncoding(team.area?.name ?? ""),
      division: competition,
      conference: "",
      founded: team.founded ?? null,
      venue: fixEncoding(team.venue ?? ""),
      coach: fixEncoding(team.coach?.name ?? ""),
      // Итог сезона v4 отдаёт только в таблице — здесь его не считаем.
      record: null,
    },
    results,
    calendar,
    squad: { groups: squadGroups },
    unsupported: squadGroups.length === 0 ? ["squad"] : [],
  };
};
