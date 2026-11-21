import axios from "axios";
import "dotenv/config";
import {
  fetchCompetitionStandings,
  fixEncoding,
} from "./footballService.js";

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

// Standings change at most once per match, so a 20 minute in-memory cache is
// plenty: the client refreshes /api/matches every 30 seconds and would
// otherwise hammer three different upstreams on every poll.
const CACHE_TTL_MS = 20 * 60 * 1000;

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

const writeCache = (key, value) => {
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
};

// Upstream problems are translated into a StandingsError so the route can
// answer with a meaningful HTTP status instead of a generic 500.
export class StandingsError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "StandingsError";
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Row shape shared by all three sports
// ---------------------------------------------------------------------------

// Every row uses the same field names so the Vue table needs a single template:
//   И  = played        В = wins    Н/ОТ = draws    П = losses
//   ЗШ:ПШ = goalsFor:goalsAgainst   О = points
// For hockey `wins` counts regulation wins only and `draws` collects the
// overtime/shootout decisions, which keeps И = В + Н/ОТ + П true for every sport.
const toInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

// Zone types drive the coloured bar on the left edge of each row in the UI:
// green for playoff / European cups, red for relegation or missing the playoffs.
const ZONE = { PLAYOFF: "playoff", EUROCUP: "eurocup", RELEGATION: "relegation" };

const zoneFor = (position, rules) => {
  const rule = rules.find(
    (item) => position >= item.from && position <= item.to,
  );

  return rule ? { type: rule.type, label: rule.label } : null;
};

const legendFor = (rules) => {
  const seen = new Map();
  for (const rule of rules) {
    if (!seen.has(rule.label)) seen.set(rule.label, rule.type);
  }

  return [...seen.entries()].map(([label, type]) => ({ label, type }));
};

const buildRow = ({
  position,
  team,
  logo = null,
  teamId = null,
  played,
  wins,
  draws,
  losses,
  goalsFor,
  goalsAgainst,
  points,
  zone = null,
}) => ({
  position,
  team,
  logo,
  teamId,
  played,
  wins,
  draws,
  losses,
  goalsFor,
  goalsAgainst,
  goalDifference: goalsFor - goalsAgainst,
  points,
  zone,
});

const slug = (value) =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const groupBy = (rows, pick) => {
  const groups = new Map();
  for (const row of rows) {
    const key = pick(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
};

// ---------------------------------------------------------------------------
// NHL — https://api-web.nhle.com/v1/standings/now
// ---------------------------------------------------------------------------

const NHL_STANDINGS_URL = "https://api-web.nhle.com/v1/standings/now";

// 16 of the 32 clubs reach the playoffs: the best three of every division plus
// two wildcards per conference. Reproducing the exact wildcard rules is out of
// scope here, so the tables colour the top 16 (overall), the top 8 (conference)
// and the top 3 (division) instead — the position of a "зона плей-офф" line.
const NHL_ZONES = {
  overall: [{ from: 1, to: 16, type: ZONE.PLAYOFF, label: "Зона плей-офф" }],
  conference: [{ from: 1, to: 8, type: ZONE.PLAYOFF, label: "Зона плей-офф" }],
  division: [{ from: 1, to: 3, type: ZONE.PLAYOFF, label: "Зона плей-офф" }],
};

// Group labels as they are used by the Russian NHL coverage. The score API only
// returns the nickname, while this endpoint carries the full team names.
const NHL_GROUP_NAMES = {
  Eastern: "Восточная конференция",
  Western: "Западная конференция",
  Atlantic: "Атлантический дивизион",
  Metropolitan: "Столичный дивизион",
  Central: "Центральный дивизион",
  Pacific: "Тихоокеанский дивизион",
};

const nhlTeamName = (row) =>
  row.teamName?.default ||
  [row.placeName?.default, row.teamCommonName?.default]
    .filter(Boolean)
    .join(" ") ||
  row.teamAbbrev?.default ||
  "Unknown";

const formatSeason = (seasonId) => {
  const value = String(seasonId ?? "");
  return value.length === 8 ? `${value.slice(0, 4)}/${value.slice(4)}` : null;
};

const buildNhlGroup = ({ id, name, rows, sequenceField, rules }) => {
  // The API ships a 1-based sequence per grouping (league / conference /
  // division), so sorting by it reproduces the official order with tie-breakers.
  const sorted = [...rows].sort(
    (a, b) => toInt(a[sequenceField]) - toInt(b[sequenceField]),
  );

  return {
    id,
    name,
    legend: rules ? legendFor(rules) : [],
    rows: sorted.map((entry, index) => {
      const position = toInt(entry[sequenceField]) || index + 1;
      const wins = toInt(entry.wins);
      const regulationWins = toInt(entry.regulationWins);

      return buildRow({
        position,
        team: nhlTeamName(entry),
        logo: entry.teamLogo ?? null,
        teamId: entry.teamAbbrev?.default ?? null,
        played: toInt(entry.gamesPlayed),
        // В = победы в основное время, Н/ОТ = овертаймы и буллиты
        wins: regulationWins,
        draws: wins - regulationWins + toInt(entry.otLosses),
        losses: toInt(entry.losses),
        goalsFor: toInt(entry.goalFor),
        goalsAgainst: toInt(entry.goalAgainst),
        points: toInt(entry.points),
        zone: rules ? zoneFor(position, rules) : null,
      });
    }),
  };
};

export const fetchNhlStandings = async () => {
  let response;

  try {
    response = await axios.get(NHL_STANDINGS_URL, {
      timeout: 15000,
      headers: {
        "User-Agent": "flashscore-app/1.0",
        Accept: "application/json",
      },
    });
  } catch (error) {
    const status = error.response?.status;
    console.warn(
      `[Standings] NHL unavailable${status ? ` (HTTP ${status})` : ""}: ${error.message}`,
    );
    throw new StandingsError("Не удалось получить таблицу NHL. Попробуйте позже.");
  }

  const rows = response.data?.standings ?? [];
  if (rows.length === 0) {
    throw new StandingsError("API NHL вернул пустую таблицу.");
  }

  const groups = [
    buildNhlGroup({
      id: "overall",
      name: "Общая таблица",
      rows,
      sequenceField: "leagueSequence",
      rules: NHL_ZONES.overall,
    }),
  ];

  let index = 0;
  for (const [conference, conferenceRows] of groupBy(
    rows,
    (row) => row.conferenceName ?? "—",
  )) {
    index += 1;
    groups.push(
      buildNhlGroup({
        id: `conference-${slug(conference) || index}`,
        name: NHL_GROUP_NAMES[conference] ?? `Конференция ${conference}`,
        rows: conferenceRows,
        sequenceField: "conferenceSequence",
        rules: NHL_ZONES.conference,
      }),
    );
  }

  for (const [division, divisionRows] of groupBy(
    rows,
    (row) => row.divisionName ?? "—",
  )) {
    index += 1;
    groups.push(
      buildNhlGroup({
        id: `division-${slug(division) || index}`,
        name: NHL_GROUP_NAMES[division] ?? `Дивизион ${division}`,
        rows: divisionRows,
        sequenceField: "divisionSequence",
        rules: NHL_ZONES.division,
      }),
    );
  }

  return {
    sport: "nhl",
    league: "NHL",
    leagueName: "National Hockey League",
    season: formatSeason(rows[0]?.seasonId),
    source: NHL_STANDINGS_URL,
    updatedAt:
      response.data?.standingsDateTimeUtc ?? new Date().toISOString(),
    groups,
  };
};

// ---------------------------------------------------------------------------
// KHL — https://khl.api.webcaster.pro/api/khl_mobile/teams.json
// ---------------------------------------------------------------------------

// The task pointed at the khl-hockeytech proxy for this table
// (https://khl.shayy.workers.dev?url=…/feed/?feed=statviewfeed&view=standings…).
// That route cannot work: the worker validates `feed` against a Zod union that
// accepts only `modulekit` and `gc` (statviewfeed answers HTTP 500
// "invalid_union"), and its declared `statviewtype` / `standingtypes` views have
// no handler in the router at all, so they fall through to the catch-all and
// answer HTTP 404. The official KHL mobile API returns the whole table instead —
// games, wins, overtime/shootout records, goals, points, conference, division —
// in a single request, and (unlike lscluster.hockeytech.com) it does not block
// our IP.
const KHL_STANDINGS_URL =
  "https://khl.api.webcaster.pro/api/khl_mobile/teams.json?locale=ru";

// 16 of the 22 clubs reach the playoffs — the best 8 of each conference.
const KHL_ZONES = {
  overall: [
    { from: 1, to: 16, type: ZONE.PLAYOFF, label: "Зона плей-офф" },
    { from: 17, to: 22, type: ZONE.RELEGATION, label: "Вне плей-офф" },
  ],
  conference: [
    { from: 1, to: 8, type: ZONE.PLAYOFF, label: "Зона плей-офф" },
    { from: 9, to: 11, type: ZONE.RELEGATION, label: "Вне плей-офф" },
  ],
  division: [{ from: 1, to: 1, type: ZONE.PLAYOFF, label: "Победитель дивизиона" }],
};

// `w` counts wins in regulation time, `otw`/`sow` overtime and shootout wins,
// `otl`/`sol` the matching losses — so gp = w + otw + sow + otl + sol + l and
// points = 2 * (w + otw + sow) + otl + sol, exactly like the official table.
const khlStanding = (team) => {
  const goalsFor = toInt(team.gf);
  const goalsAgainst = toInt(team.ga);

  return {
    team: fixEncoding(team.name ?? "Клуб КХЛ"),
    logo: team.image ?? null,
    teamId: team.id ?? null,
    played: toInt(team.gp),
    // В = победы в основное время, Н/ОТ = овертаймы и буллиты, П = поражения
    wins: toInt(team.w),
    draws:
      toInt(team.otw) + toInt(team.sow) + toInt(team.otl) + toInt(team.sol),
    losses: toInt(team.l),
    goalsFor,
    goalsAgainst,
    goalDifference: goalsFor - goalsAgainst,
    points: toInt(team.pts),
  };
};

// The mobile API does not sort the table for us: points first, then regulation
// wins (the KHL tie-breaker), then goal difference and goals scored.
const byKhlTable = (a, b) =>
  b.points - a.points ||
  b.wins - a.wins ||
  b.goalDifference - a.goalDifference ||
  b.goalsFor - a.goalsFor;

const buildKhlGroup = ({ id, name, standings, rules }) => {
  const sorted = [...standings].sort(byKhlTable);

  return {
    id,
    name,
    legend: rules ? legendFor(rules) : [],
    rows: sorted.map((standing, index) =>
      buildRow({
        ...standing,
        position: index + 1,
        zone: rules ? zoneFor(index + 1, rules) : null,
      }),
    ),
  };
};

export const fetchKhlStandings = async () => {
  let response;

  try {
    response = await axios.get(KHL_STANDINGS_URL, {
      timeout: 15000,
      headers: {
        "User-Agent": "flashscore-app/1.0",
        Accept: "application/json",
      },
    });
  } catch (error) {
    const status = error.response?.status;
    console.warn(
      `[Standings] KHL unavailable${status ? ` (HTTP ${status})` : ""}: ${error.message}`,
    );
    throw new StandingsError(
      "Не удалось получить таблицу КХЛ. Попробуйте позже.",
    );
  }

  const teams = (response.data ?? [])
    .map((entry) => entry?.team)
    .filter(Boolean);

  if (teams.length === 0) {
    throw new StandingsError("API КХЛ вернул пустую таблицу.");
  }

  const groups = [
    buildKhlGroup({
      id: "overall",
      name: "Общая таблица",
      standings: teams.map(khlStanding),
      rules: KHL_ZONES.overall,
    }),
  ];

  let index = 0;
  for (const [conference, conferenceTeams] of groupBy(
    teams,
    (team) => team.conference ?? "—",
  )) {
    index += 1;
    groups.push(
      buildKhlGroup({
        id: `conference-${index}`,
        name: conference,
        standings: conferenceTeams.map(khlStanding),
        rules: KHL_ZONES.conference,
      }),
    );
  }

  for (const [division, divisionTeams] of groupBy(
    teams,
    (team) => team.division ?? "—",
  )) {
    index += 1;
    groups.push(
      buildKhlGroup({
        id: `division-${index}`,
        name: division,
        standings: divisionTeams.map(khlStanding),
        rules: KHL_ZONES.division,
      }),
    );
  }

  return {
    sport: "khl",
    league: "KHL",
    leagueName: "Континентальная хоккейная лига",
    season: null,
    source: KHL_STANDINGS_URL,
    updatedAt: new Date().toISOString(),
    groups,
  };
};

// ---------------------------------------------------------------------------
// Football — two interchangeable providers
//   primary : https://api.football-data.org/v4/competitions/{code}/standings
//   fallback: https://footballdata.io/api/v1/leagues/{id}/standings
// ---------------------------------------------------------------------------

const FOOTBALL_DATA_IO_BASE = "https://footballdata.io/api/v1/leagues";

// League codes follow the usual api-football naming (PL, PD, SA, BL1, FL1) and
// happen to be exactly the codes football-data.org uses, so one set of keys
// addresses both providers: `code` for football-data.org and `id` for
// footballdata.io (the ids were confirmed through /countries/{country}/leagues).
//
// `zones` holds the cup / relegation lines of the competition: neither API
// reports them, so they are declared here.
export const FOOTBALL_LEAGUES = {
  PL: {
    code: "PL",
    id: 15,
    name: "Premier League",
    country: "England",
    zones: [
      { from: 1, to: 4, type: ZONE.EUROCUP, label: "Лига чемпионов" },
      { from: 5, to: 5, type: ZONE.EUROCUP, label: "Лига Европы" },
      { from: 18, to: 20, type: ZONE.RELEGATION, label: "Вылет" },
    ],
  },
  PD: {
    code: "PD",
    id: 10,
    name: "La Liga",
    country: "Spain",
    zones: [
      { from: 1, to: 4, type: ZONE.EUROCUP, label: "Лига чемпионов" },
      { from: 5, to: 6, type: ZONE.EUROCUP, label: "Лига Европы" },
      { from: 18, to: 20, type: ZONE.RELEGATION, label: "Вылет" },
    ],
  },
  SA: {
    code: "SA",
    id: 14,
    name: "Serie A",
    country: "Italy",
    zones: [
      { from: 1, to: 4, type: ZONE.EUROCUP, label: "Лига чемпионов" },
      { from: 5, to: 6, type: ZONE.EUROCUP, label: "Лига Европы" },
      { from: 18, to: 20, type: ZONE.RELEGATION, label: "Вылет" },
    ],
  },
  BL1: {
    code: "BL1",
    id: 22,
    name: "Bundesliga",
    country: "Germany",
    zones: [
      { from: 1, to: 4, type: ZONE.EUROCUP, label: "Лига чемпионов" },
      { from: 5, to: 6, type: ZONE.EUROCUP, label: "Лига Европы" },
      { from: 16, to: 18, type: ZONE.RELEGATION, label: "Вылет" },
    ],
  },
  FL1: {
    code: "FL1",
    id: 1,
    name: "Ligue 1",
    country: "France",
    zones: [
      { from: 1, to: 3, type: ZONE.EUROCUP, label: "Лига чемпионов" },
      { from: 4, to: 4, type: ZONE.EUROCUP, label: "Лига Европы" },
      { from: 16, to: 18, type: ZONE.RELEGATION, label: "Вылет" },
    ],
  },
};

const FOOTBALL_PLAN_HINT =
  "На бесплатном тарифе footballdata.io доступны только PL (АПЛ) и PD (Ла Лига).";

const resolveFootballLeague = (leagueCode) => {
  const code = String(leagueCode ?? "").toUpperCase();
  const league = FOOTBALL_LEAGUES[code];

  if (!league) {
    throw new StandingsError(
      `Неизвестный код лиги: ${leagueCode || "—"}. Доступны: ${Object.keys(FOOTBALL_LEAGUES).join(", ")}.`,
      400,
    );
  }

  return league;
};

// footballdata.io answers with double-encoded team names ("MÃ¡laga CF"), the
// same repair the fixtures service applies.
const footballTeamName = (team) =>
  fixEncoding(
    team?.team_name_clean || team?.team_name || team?.full_name || "—",
  );

// ---------------------------------------------------------------------------
// Football — fallback provider: footballdata.io
// ---------------------------------------------------------------------------

export const fetchFootballDataIoStandings = async (leagueCode) => {
  const league = resolveFootballLeague(leagueCode);
  const code = league.code;

  const apiKey = process.env.FOOTBALL_DATA_IO_KEY?.trim();
  if (!apiKey) {
    throw new StandingsError(
      "FOOTBALL_DATA_IO_KEY не задан — добавьте ключ footballdata.io в server/.env.",
      500,
    );
  }

  const url = `${FOOTBALL_DATA_IO_BASE}/${league.id}/standings`;
  let response;

  try {
    response = await axios.get(url, {
      timeout: 15000,
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  } catch (error) {
    const status = error.response?.status;
    const apiError = error.response?.data?.error;
    console.warn(
      `[Standings] Football ${code} unavailable${status ? ` (HTTP ${status})` : ""}: ${apiError?.code ?? error.message}`,
    );

    if (status === 403 && apiError?.code === "league_not_available_on_plan") {
      throw new StandingsError(
        `Лига ${code} (${league.name}) недоступна на текущем тарифе footballdata.io. ${FOOTBALL_PLAN_HINT}`,
        403,
      );
    }

    if (status === 401) {
      throw new StandingsError(
        "Ключ FOOTBALL_DATA_IO_KEY отклонён footballdata.io (HTTP 401).",
        502,
      );
    }

    if (status === 429) {
      throw new StandingsError(
        "Исчерпан месячный лимит запросов footballdata.io (HTTP 429).",
        429,
      );
    }

    throw new StandingsError(
      `Не удалось получить таблицу ${code}. Попробуйте позже.`,
      502,
    );
  }

  const payload = response.data?.data ?? response.data;
  const entries = payload?.standings ?? [];

  if (entries.length === 0) {
    throw new StandingsError(
      `footballdata.io вернул пустую таблицу для ${code}.`,
      502,
    );
  }

  return {
    sport: "football",
    league: code,
    leagueName:
      payload?.league?.league_name ?? payload?.league?.name ?? league.name,
    country: payload?.league?.country ?? league.country,
    logo: payload?.league?.image ?? null,
    season: formatSeason(payload?.season?.year),
    source: url,
    updatedAt: new Date().toISOString(),
    groups: [
      {
        id: "overall",
        name: "Общая таблица",
        legend: legendFor(league.zones),
        rows: entries.map((entry) => {
          const position = toInt(entry.position);

          return buildRow({
            position,
            team: footballTeamName(entry.team),
            logo: entry.team?.team_logo ?? null,
            teamId: entry.team?.team_id ?? null,
            played: toInt(entry.record?.matches_played),
            wins: toInt(entry.record?.wins),
            draws: toInt(entry.record?.draws),
            losses: toInt(entry.record?.losses),
            goalsFor: toInt(entry.goals?.for),
            goalsAgainst: toInt(entry.goals?.against),
            points: toInt(entry.record?.points),
            zone: zoneFor(position, league.zones),
          });
        }),
      },
    ],
  };
};

// ---------------------------------------------------------------------------
// Football — primary provider: football-data.org
// ---------------------------------------------------------------------------

// "2026/27" from startDate / endDate — the API exposes raw dates only.
const orgSeason = (season) => {
  const start = String(season?.startDate ?? "").slice(0, 4);
  const end = String(season?.endDate ?? "").slice(0, 4);

  return start && end ? `${start}/${end.slice(2)}` : null;
};

export const fetchFootballOrgStandings = async (leagueCode) => {
  const league = resolveFootballLeague(leagueCode);

  // The HTTP layer (X-Auth-Token header, timeout, upstream error mapping and the
  // TOTAL table) lives in footballService, so matches and standings share one
  // implementation; upstream statuses arrive on error.status.
  let payload;
  try {
    payload = await fetchCompetitionStandings(league.code);
  } catch (error) {
    throw new StandingsError(error.message, error.status ?? 502);
  }

  const entries = payload.table;

  return {
    sport: "football",
    league: league.code,
    leagueName: payload.competition?.name ?? league.name,
    country: payload.area?.name ?? league.country,
    logo: payload.competition?.emblem ?? null,
    season: orgSeason(payload.season),
    source: payload.source,
    updatedAt: new Date().toISOString(),
    groups: [
      {
        id: "overall",
        name: "Общая таблица",
        legend: legendFor(league.zones),
        rows: entries.map((entry, index) => {
          const position = toInt(entry.position) || index + 1;

          return buildRow({
            position,
            team: fixEncoding(entry.team?.name ?? entry.team?.shortName ?? "—"),
            logo: entry.team?.crest ?? null,
            teamId: entry.team?.id ?? null,
            played: toInt(entry.playedGames),
            wins: toInt(entry.won),
            draws: toInt(entry.draw),
            losses: toInt(entry.lost),
            goalsFor: toInt(entry.goalsFor),
            goalsAgainst: toInt(entry.goalsAgainst),
            points: toInt(entry.points),
            zone: zoneFor(position, league.zones),
          });
        }),
      },
    ],
  };
};

// football-data.org is the primary provider: its free TIER_ONE token covers all
// five top leagues, whereas footballdata.io restricts the free plan to PL / PD.
// footballdata.io stays as a fallback so an outage (or a 429) on the primary
// source does not empty the football tables entirely.
export const fetchFootballStandings = async (leagueCode) => {
  const league = resolveFootballLeague(leagueCode);

  if (process.env.FOOTBALL_DATA_KEY?.trim()) {
    try {
      return await fetchFootballOrgStandings(league.code);
    } catch (error) {
      // 429 means "10 requests/minute", i.e. transient, and its message is
      // accurate — surfacing it beats masking it with a fallback-provider error.
      if (error.status === 429 || !process.env.FOOTBALL_DATA_IO_KEY?.trim()) {
        throw error;
      }

      console.warn(
        `[Standings] ${league.code}: football-data.org недоступен (${error.message}) — пробуем footballdata.io.`,
      );
    }
  }

  if (!process.env.FOOTBALL_DATA_IO_KEY?.trim()) {
    throw new StandingsError(
      "Не задан ключ футбольных таблиц: добавьте FOOTBALL_DATA_KEY (football-data.org) или FOOTBALL_DATA_IO_KEY (footballdata.io) в server/.env.",
      500,
    );
  }

  return fetchFootballDataIoStandings(league.code);
};

// ---------------------------------------------------------------------------
// Dispatcher (used by GET /api/standings/:sport)
// ---------------------------------------------------------------------------

const SPORTS = new Set(["football", "nhl", "khl"]);

export const getStandings = async (sport, leagueCode) => {
  if (!SPORTS.has(sport)) {
    throw new StandingsError(
      `Неизвестный вид спорта: ${sport || "—"}. Доступны: football, nhl, khl.`,
      400,
    );
  }

  if (sport === "football" && !leagueCode) {
    throw new StandingsError(
      `Для футбола нужно указать лигу: ?league=${Object.keys(FOOTBALL_LEAGUES).join("|")}`,
      400,
    );
  }

  const cacheKey =
    sport === "football"
      ? `standings:football:${String(leagueCode).toUpperCase()}`
      : `standings:${sport}`;

  const cached = readCache(cacheKey);
  if (cached) return { ...cached, cached: true };

  let payload;
  if (sport === "nhl") {
    payload = await fetchNhlStandings();
  } else if (sport === "khl") {
    payload = await fetchKhlStandings();
  } else {
    payload = await fetchFootballStandings(leagueCode);
  }

  return { ...writeCache(cacheKey, payload), cached: false };
};

// Re-exported so the route and the tests can show how long a table stays fresh.
export const STANDINGS_CACHE_TTL_MS = CACHE_TTL_MS;
