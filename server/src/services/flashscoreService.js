import axios from "axios";
import "dotenv/config";
import { fixEncoding } from "./footballService.js";
import { footballLeagueLogo } from "./leagueLogos.js";

// ---------------------------------------------------------------------------
// Flashscore — необязательный футбольный провайдер (локальный сервис-скрапер)
// ---------------------------------------------------------------------------
//
// Источник — открытый скрапер omkarcloud/flashscore-scraper (MIT): небольшой
// Python-сервис, который разбирает flashscore.com и отдаёт JSON по HTTP.
// Он включается одним флагом окружения и для работы приложения не нужен:
//
//   FLASHSCORE_SCRAPER_URL=http://localhost:8000    # запуск: python run.py
//
// Пока флаг не задан, к сервису не уходит ни один запрос и футбол берётся
// только из football-data.org (footballService.js). Когда флаг задан,
// Flashscore становится основным провайдером ленты и таблиц по десяти лигам
// этого проекта (FLASHSCORE_LEAGUES), а football-data.org — резервом: сервис
// локальный, без токена и без лимита в 10 запросов в минуту, к тому же отдаёт
// детали матча (таймлайн, статистика, очные встречи, форма), профиль клуба и
// таблицу всех десяти лиг с зонами.
//
// Идентификаторы провайдера идут с префиксом `fs_` (матч `fs_<id>`, команда
// `fs_<id>`) и не пересекаются с fb_ / nhl- / khl_.
//
// Любой сбой сервиса (не запущен, ответил 502/404, вернул мусор) футбол не
// роняет: функции ниже пишут предупреждение и возвращают пустой результат,
// после чего вызывающий код уходит на резервный провайдер.

const REQUEST_TIMEOUT_MS = 15000;

// Response caching: the client polls /api/matches every 30 seconds and the live
// poller asks every two minutes, so an identical request inside the same window
// is served from memory. The scraper has no documented rate limit, but there is
// no reason to re-scrape the same day twice in half a minute.
const MATCHES_CACHE_TTL_MS = 30 * 1000;

let matchesCache = { key: null, expiresAt: 0, value: null };

// League codes are the competition codes of this project (the same keys as
// FOOTBALL_LEAGUES in standingsService.js), so one code addresses every
// provider. `path` is the flashscore.com competition path the scraper takes;
// `name` and `country` keep the feed and the table headers identical to the
// football-data.org feed.
export const FLASHSCORE_LEAGUES = {
  PL: {
    path: "/football/england/premier-league/",
    name: "Premier League",
    country: "England",
  },
  PD: { path: "/football/spain/laliga/", name: "La Liga", country: "Spain" },
  SA: { path: "/football/italy/serie-a/", name: "Serie A", country: "Italy" },
  BL1: {
    path: "/football/germany/bundesliga/",
    name: "Bundesliga",
    country: "Germany",
  },
  FL1: {
    path: "/football/france/ligue-1/",
    name: "Ligue 1",
    country: "France",
  },
  DED: {
    path: "/football/netherlands/eredivisie/",
    name: "Eredivisie",
    country: "Netherlands",
  },
  PPL: {
    path: "/football/portugal/liga-portugal/",
    name: "Primeira Liga",
    country: "Portugal",
  },
  BSA: {
    path: "/football/brazil/serie-a/",
    name: "Campeonato Brasileiro Série A",
    country: "Brazil",
  },
  ELC: {
    path: "/football/england/championship/",
    name: "Championship",
    country: "England",
  },
  CL: {
    path: "/football/europe/champions-league/",
    name: "UEFA Champions League",
    country: "Europe",
  },
};

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

export const readScraperUrl = () => {
  const url = process.env.FLASHSCORE_SCRAPER_URL?.trim();

  return url ? url.replace(/\/+$/, "") : null;
};

export const isFlashscoreEnabled = () => Boolean(readScraperUrl());

// ---------------------------------------------------------------------------
// HTTP layer
// ---------------------------------------------------------------------------

// The scraper answers failures as { error } with 400 / 404 / 502 (502 also
// covers "flashscore blocked the request"), so the status is carried on the
// error object for the callers that map it onto their own HTTP codes.
const scraperFailure = (message, status) => {
  const error = new Error(message);
  error.providerStatus = status;
  return error;
};

const requestScraper = async (path, params) => {
  const base = readScraperUrl();

  if (!base) {
    throw scraperFailure(
      "FLASHSCORE_SCRAPER_URL не задан — провайдер Flashscore выключен.",
      500,
    );
  }

  try {
    return await axios.get(`${base}${path}`, {
      timeout: REQUEST_TIMEOUT_MS,
      headers: { Accept: "application/json" },
      params,
    });
  } catch (error) {
    const status = error.response?.status;
    const detail = error.response?.data?.error;
    const suffix = detail ? `: ${detail}` : "";

    if (status === 404) {
      throw scraperFailure(`Flashscore не нашёл данные (${path})${suffix}`, 404);
    }

    if (status === 400) {
      throw scraperFailure(
        `Сервис Flashscore отклонил запрос (${path})${suffix}`,
        502,
      );
    }

    throw scraperFailure(
      `Сервис Flashscore недоступен${status ? ` (HTTP ${status})` : ""}${suffix}`,
      502,
    );
  }
};

const logScraperError = (scope, error, where) =>
  console.warn(`[Flashscore] ${scope}: ${error.message}${where ? ` for ${where}` : ""}`);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

const toNumber = (value) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
};

// Id команды для профиля клуба (GET /api/teams/:id).
const toFlashscoreTeamId = (teamId) =>
  teamId === null || teamId === undefined || teamId === ""
    ? null
    : `fs_${teamId}`;

// The scraper reports scheduled / live / finished (plus postponed and canceled
// on the site); only the three states the UI understands survive.
const normalizeStatus = (raw) => {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase();

  if (value === "finished" || value === "awarded") return "FINISHED";
  if (value === "live") return "LIVE";

  return "UPCOMING";
};

// The live phase arrives as a site label ("1st Half"), not as a running minute.
const PERIOD_LABELS = {
  "1st half": "1-й тайм",
  "2nd half": "2-й тайм",
  halftime: "Перерыв",
  "half time": "Перерыв",
  "extra time": "Доп. время",
  "1st extra time": "1-й доп. тайм",
  "2nd extra time": "2-й доп. тайм",
  penalties: "Пенальти",
  "penalty shootout": "Серия пенальти",
  overtime: "Овертайм",
  "after extra time": "После доп. времени",
  "after penalties": "После пенальти",
  finished: "",
  scheduled: "",
};

const periodLabel = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "";

  const label = PERIOD_LABELS[raw.toLowerCase()];
  return label === undefined ? raw : label;
};

// The round arrives in English ("Round 11", "Round of 16"), while
// football-data.org labels it "Тур 11" — the Match Center shows one wording.
const ROUND_NUMBER_RE = /^round\s+(\d+)$/i;

const ROUND_LABELS = {
  "round of 16": "1/8 финала",
  "quarter-finals": "1/4 финала",
  "semi-finals": "1/2 финала",
  final: "Финал",
  "group stage": "Групповой этап",
};

const roundLabel = (value) => {
  const raw = fixEncoding(String(value ?? "").trim());
  if (!raw) return "";

  const numeric = ROUND_NUMBER_RE.exec(raw);
  if (numeric) return `Тур ${numeric[1]}`;

  return ROUND_LABELS[raw.toLowerCase()] ?? raw;
};

// "https://www.flashscore.com/football/england/premier-league/" and
// "/football/england/premier-league/results/" both reduce to the path used by
// FLASHSCORE_LEAGUES; a season suffix (liga-2024-2025) is dropped, so a past
// season still resolves to its competition.
const competitionPath = (link) => {
  if (!link) return null;

  const value = String(link).trim().toLowerCase();
  const host = value.indexOf("flashscore.com");
  const raw = host >= 0 ? value.slice(host + "flashscore.com".length) : value;
  const path = `/${raw.split("/").filter(Boolean).join("/")}`.replace(
    /-\d{4}(-\d{4})?$/,
    "",
  );

  return path === "/" ? null : `${path}/`;
};

const CODE_BY_PATH = new Map(
  Object.entries(FLASHSCORE_LEAGUES).map(([code, league]) => [
    league.path,
    code,
  ]),
);

const codeForCompetition = (link) =>
  CODE_BY_PATH.get(competitionPath(link)) ?? null;

// ---------------------------------------------------------------------------
// Matches — GET /matches?sport=football&date=YYYY-MM-DD
// ---------------------------------------------------------------------------

const readMatchesCache = (key) =>
  matchesCache.key === key && matchesCache.expiresAt > Date.now()
    ? matchesCache.value
    : null;

const writeMatchesCache = (key, value) => {
  matchesCache = { key, expiresAt: Date.now() + MATCHES_CACHE_TTL_MS, value };
  return value;
};

const mapMatch = (match, league) => {
  const status = normalizeStatus(match.status);

  return {
    id: `fs_${match.id}`,
    sport: "football",
    league: league.name,
    // Логотип турнира приходит вместе с соревнованием в ленте дня; запасной
    // вариант — картинка по коду лиги (клиент иначе рисует инициалы).
    leagueLogo: league.logo ?? footballLeagueLogo(league.code),
    homeTeam: fixEncoding(match.home?.name || match.home?.short_name || "Хозяева"),
    awayTeam: fixEncoding(match.away?.name || match.away?.short_name || "Гости"),
    // Логотипы клубов: карточка матча и шапка Match Center показывают их рядом
    // с названием. Сайт отдаёт картинку вместе с участником; если её нет,
    // клиент рисует кружок с инициалами команды.
    homeTeamLogo: match.home?.logo ?? null,
    awayTeamLogo: match.away?.logo ?? null,
    // The site ships the same three-letter code the stream sites use in their
    // logo paths, so the stream matcher can lean on it like it does for v4.
    homeTeamCode: match.home?.short_name ?? null,
    awayTeamCode: match.away?.short_name ?? null,
    homeTeamId: toFlashscoreTeamId(match.home?.id),
    awayTeamId: toFlashscoreTeamId(match.away?.id),
    homeScore: toInt(match.home_score),
    awayScore: toInt(match.away_score),
    status,
    period: status === "LIVE" ? periodLabel(match.stage) || "Live" : "",
    startTime: match.start_time ?? null,
  };
};

// One day feed mixes every competition of the site, so the ten leagues of this
// project are picked out by their competition path and everything else (all the
// other divisions, cups and women's football) is dropped.
const mapDayFeed = (payload) => {
  const matches = [];

  for (const block of payload?.competitions ?? []) {
    const code = codeForCompetition(block.competition?.link);
    if (!code) continue;

    const league = {
      code,
      ...FLASHSCORE_LEAGUES[code],
      // Соревнование в ленте дня подписано своим логотипом (OAJ в фиде).
      logo: block.competition?.logo ?? null,
    };

    for (const match of block.matches ?? []) {
      if (match?.id) matches.push(mapMatch(match, league));
    }
  }

  return matches;
};

// The window spans two days, like the football-data.org feed: a late kick-off is
// filed under the next day on the site and the second request is cheap. The
// scraper cuts a day by the site's timezone rather than UTC, so the merged
// window also catches the small hours of the next-next day — which is exactly
// how a late Brazilian kick-off stays in the feed instead of falling out of it.
const MATCHES_WINDOW_DAYS = 1;

// `forDate` (YYYY-MM-DD) exists so the tests can ask for a known matchday;
// production calls always leave it empty and get the current UTC day.
export const getFlashscoreMatches = async (forDate) => {
  if (!isFlashscoreEnabled()) return [];

  const today = forDate ? String(forDate).slice(0, 10) : todayString();
  const cached = readMatchesCache(today);
  if (cached) return cached;

  const dates = [today];
  for (let day = 1; day <= MATCHES_WINDOW_DAYS; day += 1) {
    dates.push(shiftDate(today, day));
  }

  try {
    const responses = await Promise.all(
      dates.map((date) =>
        requestScraper("/matches", { sport: "football", date }),
      ),
    );

    const seen = new Set();
    const matches = [];

    for (const response of responses) {
      for (const match of mapDayFeed(response.data)) {
        if (seen.has(match.id)) continue;
        seen.add(match.id);
        matches.push(match);
      }
    }

    if (matches.length === 0) {
      console.info(
        `[Flashscore] в ленте ${dates[0]}..${dates[dates.length - 1]} матчей наших лиг нет.`,
      );
    }

    return writeMatchesCache(today, matches);
  } catch (error) {
    logScraperError("Matches", error, `${dates[0]}..${dates[dates.length - 1]}`);
    return [];
  }
};

// ---------------------------------------------------------------------------
// Standings — GET /tournaments/standings?tournament=<путь лиги>
// ---------------------------------------------------------------------------

// Таблица сайта приходит без логотипов (на flashscore.com их нет и в самой
// таблице), но их отдаёт лента результатов того же турнира: одна дополнительная
// выборка закрывает все клубы таблицы. Сбой выборки таблицу не ломает — строки
// просто останутся без картинок (клиент нарисует кружок с инициалами).
const fetchTournamentLogos = async (path) => {
  const logos = new Map();

  try {
    const response = await requestScraper("/tournaments/results", {
      tournament: path,
    });

    for (const match of response.data?.matches ?? []) {
      for (const side of [match.home, match.away]) {
        if (side?.id && side.logo) logos.set(side.id, side.logo);
      }
    }
  } catch (error) {
    logScraperError("TournamentLogos", error, path);
  }

  return logos;
};

// Логотип самого турнира отдаёт его карточка (у таблицы его нет). Сбой так же
// не ломает таблицу: заголовок просто получит картинку по коду лиги.
const fetchTournamentLogo = async (path) => {
  try {
    const response = await requestScraper("/tournaments/details", {
      tournament: path,
    });

    return response.data?.logo ?? null;
  } catch (error) {
    logScraperError("TournamentLogo", error, path);
    return null;
  }
};

// The finished table (row contract, zones, legend, caching) is built by
// standingsService, so this function only resolves the competition and keeps
// the provider's raw rows — exactly like fetchCompetitionStandings does for
// football-data.org.
export const fetchFlashscoreCompetitionStandings = async (leagueCode) => {
  const code = String(leagueCode ?? "")
    .trim()
    .toUpperCase();
  const league = FLASHSCORE_LEAGUES[code];

  if (!league) {
    throw scraperFailure(
      `Провайдер Flashscore не поддерживает лигу ${leagueCode || "—"}.`,
      400,
    );
  }

  const response = await requestScraper("/tournaments/standings", {
    tournament: league.path,
  });

  const payload = response.data ?? {};
  const table = Array.isArray(payload.standings) ? payload.standings : [];

  if (table.length === 0) {
    throw scraperFailure(`Flashscore вернул пустую таблицу для ${code}.`, 502);
  }

  // Логотипы клубов таблице добавляет лента результатов этого же турнира,
  // а логотип самого турнира — его карточка (обе выборки необязательные).
  const [logos, logo] = await Promise.all([
    fetchTournamentLogos(league.path),
    fetchTournamentLogo(league.path),
  ]);

  return {
    code,
    source: `${readScraperUrl()}/tournaments/standings?tournament=${league.path}`,
    name: fixEncoding(payload.name ?? league.name),
    country: league.country,
    season: payload.season ?? null,
    logo: logo ?? footballLeagueLogo(code),
    table: table.map((entry) =>
      entry?.team
        ? {
            ...entry,
            team: {
              ...entry.team,
              logo: entry.team.logo ?? logos.get(entry.team.id) ?? null,
            },
          }
        : entry,
    ),
  };
};

// ---------------------------------------------------------------------------
// Team profile — GET /teams/details + /teams/results + /teams/fixtures + /teams/squad
// ---------------------------------------------------------------------------

// The site names the squad sections in English; the rest of the app shows
// Russian titles, so the four playing groups are translated (an unknown group
// keeps the provider's name).
const SQUAD_GROUP_LABELS = {
  Goalkeepers: "Вратари",
  Defenders: "Защитники",
  Midfielders: "Полузащитники",
  Forwards: "Нападающие",
};

const COACH_GROUP_RE = /^coach/i;

const squadLabel = (name) =>
  SQUAD_GROUP_LABELS[name] ?? String(name ?? "Игроки");

const countryName = (value) =>
  typeof value === "string" ? value : fixEncoding(value?.name ?? "");

// A club's results / fixtures carry the same match record as the day feed, plus
// the competition it belongs to, so one mapper serves both sections.
const toTeamMatch = (match, teamId, { results, competition = "" }) => {
  const isHome = match.home?.id === teamId;
  const own = isHome ? match.home_score : match.away_score;
  const opponentScore = isHome ? match.away_score : match.home_score;
  const opponent = isHome ? match.away : match.home;
  const hasScore =
    typeof own === "number" && typeof opponentScore === "number";

  return {
    matchId: match.id ? `fs_${match.id}` : null,
    date: String(match.start_time ?? "").slice(0, 10) || null,
    competition: fixEncoding(match.competition?.name ?? competition),
    opponent: fixEncoding(opponent?.name || opponent?.short_name || ""),
    opponentId: toFlashscoreTeamId(opponent?.id),
    opponentLogo: opponent?.logo ?? null,
    venue: isHome ? "home" : "away",
    startTime: match.start_time ?? null,
    score: results && hasScore ? `${own}:${opponentScore}` : "",
    ownScore: results && hasScore ? own : null,
    opponentScore: results && hasScore ? opponentScore : null,
    result:
      !results || !hasScore
        ? null
        : own > opponentScore
          ? "W"
          : own < opponentScore
            ? "L"
            : "D",
    note: null,
  };
};

const teamMatches = (payload, teamId, options) => {
  const matches = [];

  for (const block of payload?.competitions ?? []) {
    // The competition sits on the block, not on the match record, so it is
    // copied into the row — the client shows it in every results/fixtures line.
    const competition = block.competition?.name ?? "";

    for (const match of block.matches ?? []) {
      if (match?.id) {
        matches.push(toTeamMatch(match, teamId, { ...options, competition }));
      }
    }
  }

  return matches;
};

const byStartTime = (direction) => (a, b) =>
  direction === "desc"
    ? String(b.startTime ?? "").localeCompare(String(a.startTime ?? ""))
    : String(a.startTime ?? "").localeCompare(String(b.startTime ?? ""));

export const getFlashscoreTeamProfile = async (teamId) => {
  // Results, fixtures and the squad are optional: a club profile is shown even
  // when one of them is missing (the empty section lands in `degraded`).
  const optional = (path, scope) =>
    requestScraper(path, { team: teamId }).catch((error) => {
      logScraperError(scope, error, teamId);
      return null;
    });

  const [details, results, fixtures, squad] = await Promise.all([
    requestScraper("/teams/details", { team: teamId }),
    optional("/teams/results", "TeamResults"),
    optional("/teams/fixtures", "TeamFixtures"),
    optional("/teams/squad", "TeamSquad"),
  ]);

  const team = details.data;
  if (!team?.id) {
    throw scraperFailure(`Команда ${teamId} не найдена в Flashscore.`, 404);
  }

  // The site does not answer "which league does the club play in": the most
  // recent competition of its results feed and the squad filter are the closest
  // available labels.
  const competition = fixEncoding(
    results?.data?.competitions?.[0]?.competition?.name ??
      squad?.data?.competition_filter ??
      "",
  );

  const squadGroups = (squad?.data?.groups ?? []).filter(
    (group) => !COACH_GROUP_RE.test(String(group?.name ?? "")),
  );

  const coachGroup = (squad?.data?.groups ?? []).find((group) =>
    COACH_GROUP_RE.test(String(group?.name ?? "")),
  );

  const venue = team.venue ?? null;

  return {
    provider: "Flashscore",
    league: competition || "Футбол",
    team: {
      name: fixEncoding(team.name ?? "Клуб"),
      logo: team.logo ?? null,
      location: fixEncoding(team.country ?? ""),
      division: competition,
      conference: "",
      founded: null,
      venue: fixEncoding(venue?.name ?? ""),
      coach: fixEncoding(coachGroup?.players?.[0]?.player?.name ?? ""),
      // Итог сезона Flashscore даёт только в таблице — здесь его не считаем.
      record: null,
    },
    results: teamMatches(results?.data, teamId, { results: true })
      .sort(byStartTime("desc"))
      .slice(0, 5),
    calendar: teamMatches(fixtures?.data, teamId, { results: false })
      .sort(byStartTime("asc"))
      .slice(0, 5),
    squad: {
      groups: squadGroups
        .filter((group) => (group.players ?? []).length > 0)
        .map((group) => ({
          title: squadLabel(group.name),
          players: (group.players ?? []).map((entry) => ({
            number: entry.shirt_number ?? null,
            name: fixEncoding(entry.player?.name ?? entry.surname ?? ""),
            position: squadLabel(group.name),
            country: countryName(entry.country),
            age: entry.age ?? null,
            image: entry.player?.image ?? null,
          })),
        })),
    },
    unsupported: [],
  };
};

// ---------------------------------------------------------------------------
// Match Center — GET /matches/details (+ statistics / report / h2h / lineups)
// ---------------------------------------------------------------------------

// The site writes every event in English; the timeline shows a Russian label.
// `type` also drives the icon of the row in the UI (goal / penalty / other).
const INCIDENT_TYPES = {
  goal: { type: "goal", label: "" },
  "own goal": { type: "goal", label: "Автогол" },
  penalty: { type: "penalty", label: "Пенальти" },
  "penalty scored": { type: "penalty", label: "Гол с пенальти" },
  "penalty missed": { type: "penalty", label: "Промах с пенальти" },
  "missed penalty": { type: "penalty", label: "Промах с пенальти" },
  "yellow card": { type: "card", label: "Жёлтая карточка" },
  "second yellow card": { type: "card", label: "Вторая жёлтая" },
  "yellow red card": { type: "card", label: "Вторая жёлтая" },
  "red card": { type: "card", label: "Красная карточка" },
  substitution: { type: "sub", label: "Замена" },
  "substitution - in": { type: "sub", label: "Замена" },
  "substitution - out": { type: "sub", label: "Замена" },
  "var decision": { type: "info", label: "VAR" },
  var: { type: "info", label: "VAR" },
};

// The site explains a card or a foul in English ("Holding", "Tripping"); the
// timeline is Russian, so the frequent reasons are translated and an unknown
// one is kept as it came instead of being dropped.
const REASON_LABELS = {
  holding: "Задержка",
  tripping: "Подножка",
  foul: "Фол",
  "dangerous play": "Опасная игра",
  "late tackle": "Поздний подкат",
  "professional foul": "Тактический фол",
  handball: "Игра рукой",
  simulation: "Симуляция",
  "time wasting": "Затягивание времени",
  argument: "Спор с судьёй",
  dissent: "Спор с судьёй",
  "violent conduct": "Агрессивное поведение",
};

const reasonLabel = (value) => {
  const raw = fixEncoding(String(value ?? "").trim());
  if (!raw) return "";

  return REASON_LABELS[raw.toLowerCase()] ?? raw;
};

const incidentType = (raw) => {
  const value = String(raw ?? "").trim();

  return (
    INCIDENT_TYPES[value.toLowerCase()] ?? {
      type: "info",
      label: fixEncoding(value),
    }
  );
};

// The statistics feed groups rows by period ("Match", "1st Half", "2nd Half");
// only the whole-match block is shown, as on the site itself.
const STAT_LABELS = {
  "ball possession": "Владение мячом",
  "goal attempts": "Удары",
  "total shots": "Всего ударов",
  "shots on goal": "Удары в створ",
  "shots off goal": "Удары мимо",
  "blocked shots": "Заблокированные удары",
  "corner kicks": "Угловые",
  fouls: "Фолы",
  offsides: "Офсайды",
  "yellow cards": "Жёлтые карточки",
  "red cards": "Красные карточки",
  "goalkeeper saves": "Сейвы",
  "free kicks": "Штрафные",
  "throw in": "Вбрасывания",
  attacks: "Атаки",
  "dangerous attacks": "Опасные атаки",
  "expected goals (xg)": "Ожидаемые голы (xG)",
};

const LINEUP_GROUP_LABELS = {
  "starting lineups": "Стартовый состав",
  substitutes: "Запасные",
  coaches: "Тренеры",
  "missing players": "Потери",
};

const buildTimeline = (summary) => {
  const events = [];

  (summary?.periods ?? []).forEach((period, index) => {
    const label = periodLabel(period.period) || `Период ${index + 1}`;

    for (const incident of period.incidents ?? []) {
      const { type, label: typeLabel } = incidentType(incident.type);
      const detail = [typeLabel, reasonLabel(incident.reason)]
        .filter(Boolean)
        .join(" · ");
      const hasScore =
        typeof incident.home_score === "number" &&
        typeof incident.away_score === "number";

      events.push({
        period: index + 1,
        periodLabel: label,
        minute: String(incident.minute ?? "").trim(),
        type,
        side:
          incident.team === "home" || incident.team === "away"
            ? incident.team
            : null,
        player: fixEncoding(incident.player?.name ?? ""),
        assist: fixEncoding(incident.assist_player?.name ?? ""),
        detail,
        score: hasScore
          ? `${incident.home_score}:${incident.away_score}`
          : "",
      });
    }
  });

  return events;
};

const buildStats = (statistics) => {
  const periods = statistics?.periods ?? [];
  const period =
    periods.find((item) => /^match$/i.test(String(item.period ?? ""))) ??
    periods[0];
  const rows = [];

  for (const group of period?.groups ?? []) {
    for (const stat of group.statistics ?? []) {
      if (!stat?.name) continue;

      rows.push({
        label:
          STAT_LABELS[String(stat.name).toLowerCase()] ?? fixEncoding(stat.name),
        home: String(stat.home ?? ""),
        away: String(stat.away ?? ""),
        homeNum: toNumber(stat.home_value) ?? 0,
        awayNum: toNumber(stat.away_value) ?? 0,
      });
    }
  }

  return rows;
};

const buildLineups = (lineups, { homeTeam, awayTeam }) => {
  const side = (data, team) => {
    if (!data) return null;

    return {
      team,
      formation: data.formation ?? null,
      groups: (data.groups ?? [])
        .filter((group) => (group.players ?? []).length > 0)
        .map((group) => ({
          title:
            LINEUP_GROUP_LABELS[String(group.name ?? "").toLowerCase()] ??
            fixEncoding(String(group.name ?? "Состав")),
          players: (group.players ?? []).map((entry) => ({
            number: entry.shirt_number ?? null,
            name: fixEncoding(entry.player?.name ?? entry.surname ?? ""),
          })),
        })),
    };
  };

  const home = side(lineups?.home, homeTeam);
  const away = side(lineups?.away, awayTeam);

  // Пустой состав — не ошибка: провайдер отдаёт его только тогда, когда у
  // матча он вообще опубликован (Match Center покажет «данных нет»).
  return home?.groups?.length || away?.groups?.length ? { home, away } : null;
};

// The h2h feed repeats three blocks (overall / home / away); the first
// "Head-to-head matches" section is the one the site shows on top, and the
// "Last matches: <team>" sections carry the form of each side.
const HEAD_TO_HEAD_RE = /head.?to.?head/i;
const LAST_MATCHES_RE = /^last matches:/i;

const H2H_MEETINGS_LIMIT = 10;
const FORM_LIMIT = 5;

const hasScore = (match) =>
  typeof match?.home_score === "number" &&
  typeof match?.away_score === "number";

const toH2hMeeting = (match) => ({
  date: String(match.start_time ?? "").slice(0, 10) || null,
  homeTeam: fixEncoding(match.home?.name || match.home?.short_name || ""),
  awayTeam: fixEncoding(match.away?.name || match.away?.short_name || ""),
  homeLogo: match.home?.logo ?? null,
  awayLogo: match.away?.logo ?? null,
  homeScore: toInt(match.home_score),
  awayScore: toInt(match.away_score),
  note: fixEncoding(match.competition?.name ?? "") || null,
});

// The provider's own aggregates are not used: the summary is counted in favour
// of the two clubs of the current match, exactly like the v4 provider does.
const buildH2h = (payload, { homeId, awayId, currentMatchId }) => {
  const section = (payload?.sections ?? []).find((item) =>
    HEAD_TO_HEAD_RE.test(String(item.name ?? "")),
  );

  const seen = new Set();
  const meetings = [];

  for (const match of section?.matches ?? []) {
    if (!match?.id || match.id === currentMatchId) continue;
    if (seen.has(match.id) || !hasScore(match)) continue;

    seen.add(match.id);
    meetings.push(match);
  }

  meetings.sort((a, b) =>
    String(b.start_time ?? "").localeCompare(String(a.start_time ?? "")),
  );

  const summary = {
    total: 0,
    homeWins: 0,
    draws: 0,
    awayWins: 0,
    homeGoals: 0,
    awayGoals: 0,
  };

  for (const match of meetings) {
    const homeIsCurrentHome = match.home?.id === homeId;

    summary.total += 1;
    summary.homeGoals += homeIsCurrentHome
      ? toInt(match.home_score)
      : toInt(match.away_score);
    summary.awayGoals += homeIsCurrentHome
      ? toInt(match.away_score)
      : toInt(match.home_score);

    if (match.home_score === match.away_score) {
      summary.draws += 1;
      continue;
    }

    const winnerId =
      match.home_score > match.away_score ? match.home?.id : match.away?.id;

    if (winnerId === homeId) summary.homeWins += 1;
    if (winnerId === awayId) summary.awayWins += 1;
  }

  return {
    title: "Очные встречи",
    summary,
    meetings: meetings.slice(0, H2H_MEETINGS_LIMIT).map(toH2hMeeting),
  };
};

const buildForm = (payload, { sides, currentMatchId }) => {
  const sections = payload?.sections ?? [];

  const formFor = (side) => {
    const wanted = String(side.team ?? "")
      .trim()
      .toLowerCase();

    const section = sections.find(
      (item) =>
        LAST_MATCHES_RE.test(String(item.name ?? "")) &&
        String(item.name ?? "")
          .slice("last matches:".length)
          .trim()
          .toLowerCase() === wanted,
    );

    return (section?.matches ?? [])
      .filter((match) => match?.id && match.id !== currentMatchId)
      .filter(hasScore)
      .sort((a, b) =>
        String(b.start_time ?? "").localeCompare(String(a.start_time ?? "")),
      )
      .slice(0, FORM_LIMIT)
      .map((match) => {
        const isHome = match.home?.id === side.id;
        const own = isHome ? match.home_score : match.away_score;
        const opponentScore = isHome ? match.away_score : match.home_score;
        const opponent = isHome ? match.away : match.home;

        return {
          result: own > opponentScore ? "W" : own === opponentScore ? "D" : "L",
          opponent: fixEncoding(opponent?.short_name || opponent?.name || ""),
          opponentLogo: opponent?.logo ?? null,
          score: `${own}:${opponentScore}`,
          venue: isHome ? "home" : "away",
          date: String(match.start_time ?? "").slice(0, 10) || null,
          note: null,
        };
      });
  };

  return { home: formFor(sides.home), away: formFor(sides.away) };
};

export const getFlashscoreMatchDetails = async (matchId) => {
  const core = (await requestScraper("/matches/details", { match: matchId })).data;

  if (!core?.id) {
    throw scraperFailure(`Матч ${matchId} не найден в Flashscore.`, 404);
  }

  // `available_tabs` lists the tabs the site has for this match, so a section
  // is only requested when it exists — no wasted calls and no 404s. The tab
  // names are not stable: the timeline is filed as "summary" on some matches
  // and as "report" on others, so both are accepted.
  const tabs = new Set(core.available_tabs ?? []);
  const optional = (names, path, scope) => {
    if (!names.some((name) => tabs.has(name))) return Promise.resolve(null);

    return requestScraper(path, { match: matchId }).catch((error) => {
      logScraperError(scope, error, matchId);
      return null;
    });
  };

  const [statistics, summary, h2h, lineups] = await Promise.all([
    optional(["statistics"], "/matches/statistics", "MatchStatistics"),
    optional(["report", "summary"], "/matches/summary", "MatchSummary"),
    optional(["h2h"], "/matches/h2h", "MatchH2h"),
    optional(["lineups"], "/matches/lineups", "MatchLineups"),
  ]);

  const status = normalizeStatus(core.status);
  const code = codeForCompetition(core.competition?.link);
  const homeTeam = fixEncoding(
    core.home?.name ?? core.home?.short_name ?? "Хозяева",
  );
  const awayTeam = fixEncoding(
    core.away?.name ?? core.away?.short_name ?? "Гости",
  );

  return {
    provider: "Flashscore",
    league: code
      ? FLASHSCORE_LEAGUES[code].name
      : fixEncoding(core.competition?.name ?? "Футбол"),
    // Логотип турнира для шапки Match Center: сайт отдаёт его вместе с
    // соревнованием, иначе берётся картинка по коду лиги.
    leagueLogo: core.competition?.logo ?? footballLeagueLogo(code),
    homeTeam,
    awayTeam,
    homeTeamId: toFlashscoreTeamId(core.home?.id),
    awayTeamId: toFlashscoreTeamId(core.away?.id),
    // Логотипы для шапки Match Center: сайт отдаёт их вместе с участниками.
    homeTeamLogo: core.home?.logo ?? null,
    awayTeamLogo: core.away?.logo ?? null,
    homeScore: toInt(core.home_score),
    awayScore: toInt(core.away_score),
    status,
    period: status === "LIVE" ? periodLabel(core.stage) || "Live" : "",
    startTime: core.start_time ?? null,
    info: {
      // Ни стадиона, ни судей Flashscore в этом ответе не отдаёт.
      venue: "",
      location: fixEncoding(core.competition?.country?.name ?? ""),
      date: core.date ?? null,
      season: null,
      stage: roundLabel(core.round),
      coaches: [],
      referees: [],
      linesmen: [],
    },
    timeline: buildTimeline(summary?.data),
    stats: buildStats(statistics?.data),
    lineups: buildLineups(lineups?.data, { homeTeam, awayTeam }),
    h2h: buildH2h(h2h?.data, {
      homeId: core.home?.id ?? null,
      awayId: core.away?.id ?? null,
      currentMatchId: core.id,
    }),
    form: buildForm(h2h?.data, {
      sides: {
        home: { team: homeTeam, id: core.home?.id ?? null },
        away: { team: awayTeam, id: core.away?.id ?? null },
      },
      currentMatchId: core.id,
    }),
    unsupported: [],
  };
};







