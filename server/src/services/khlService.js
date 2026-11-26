import axios from "axios";
import { KHL_LEAGUE_LOGO } from "./leagueLogos.js";

// Browser-like User-Agent — the HockeyTech feed (and the proxy in front of it)
// rejects requests that look like bare scripts.
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// Public proxy for the HockeyTech feed: https://github.com/puckway/khl-hockeytech
// (a Cloudflare Worker deployed at https://khl.shayy.workers.dev).
//
// The worker accepts the upstream URL in a `url` search parameter and validates
// it against /^https:\/\/(?:lscluster\.hockeytech\.com|cluster\.leaguestat\.com)\/feed\/?\?/
// — so the path has to be `/feed/?...`. The usual `/feed/index.php?...` form is
// answered with HTTP 500 ("ZodError: Invalid input"), and the same happens when
// the feed parameters are incomplete (see LEAGUE_QUERY / SCOREBAR_URL below).
const PROXY_BASE = "https://khl.shayy.workers.dev?url=";
const FEED_URL = "https://lscluster.hockeytech.com/feed/";

// For this proxy `key` and `client_code` are both the league code, and `fmt`
// is mandatory.
const LEAGUE_QUERY = "key=khl&client_code=khl&fmt=json&lang=ru";

const proxyUrl = (feedUrl) => `${PROXY_BASE}${encodeURIComponent(feedUrl)}`;

// Primary view (as requested): SiteKit.Scorebar, one entry per game.
// `numberofdaysback` / `numberofdaysahead` are required by the worker for this
// view — without them the proxy answers 500 instead of the feed.
const SCOREBAR_URL = proxyUrl(
  `${FEED_URL}?feed=modulekit&view=scorebar&${LEAGUE_QUERY}&numberofdaysback=1&numberofdaysahead=1`,
);

// SiteKit.Scorebar carries no match score: its HomeGoals / VisitorGoals are the
// season totals taken from the league table (they read like "33:34"). The real
// score lives in the sibling SiteKit.Gamesbydate view, so the score and the
// current period are merged in from there, one request per date.
const gamesByDateUrl = (date) =>
  proxyUrl(
    `${FEED_URL}?feed=modulekit&view=gamesbydate&${LEAGUE_QUERY}&fetch_date=${date}`,
  );

// ---------------------------------------------------------------------------
// Field normalisation
// ---------------------------------------------------------------------------

// Status codes shared by both views: "1" not started, "2" in progress, "4" final
const STATUS_CODES = { "1": "UPCOMING", "2": "LIVE", "4": "FINISHED" };

const FINISHED_TEXT = /final|finish|ended|заверш|законч|оконч/;
const LIVE_TEXT = /progress|live|идет|перерыв|intermission|овертайм|буллит/;

const normalizeStatus = (game) => {
  const code = String(game?.status ?? game?.GameStatus ?? "").trim();
  if (STATUS_CODES[code]) return STATUS_CODES[code];

  const text = String(
    game?.game_status ?? game?.GameStatusString ?? "",
  ).toLowerCase();

  if (FINISHED_TEXT.test(text)) return "FINISHED";
  if (LIVE_TEXT.test(text)) return "LIVE";

  return "UPCOMING";
};

// `period` codes: 0 = not started, 1..3 = regulation, 4 = OT, 5 = shootout,
// -1 = finished. A few shootout games report an out-of-range code ("10").
const PERIOD_LABELS = { "1": "P1", "2": "P2", "3": "P3", "4": "OT", "5": "БУ" };

const toPeriod = (scoreGame, scorebarGame, status) => {
  if (status !== "LIVE") return "";

  const code = String(scoreGame?.period ?? "").trim();
  if (PERIOD_LABELS[code]) return PERIOD_LABELS[code];
  if (scoreGame?.shootout === "1" && /^\d+$/.test(code) && Number(code) > 5) {
    return "БУ";
  }

  // `period_long` is the field named in the spec; it is not part of the payload,
  // but it stays as the last resort in case the feed starts sending it.
  const long = scorebarGame?.period_long ?? scorebarGame?.PeriodNameLong;
  return typeof long === "string" ? long.trim() : "";
};

// Scores arrive as strings ("2", "1"); a missing score is "" and means 0.
const toScore = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

// SiteKit.Scorebar ships `GameDateISO8601` (absolute, UTC). SiteKit.Gamesbydate
// only has `date_played` plus `schedule_time` in Moscow time (UTC+3).
const MSK_OFFSET = "+03:00";

const toStartTime = (game) => {
  const iso = game?.date_time ?? game?.GameDateISO8601;
  if (typeof iso === "string" && iso.trim() !== "") {
    const parsed = new Date(iso);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }

  const date = game?.date_played;
  const time = game?.schedule_time;
  if (date && time) {
    const parsed = new Date(`${date}T${time}${MSK_OFFSET}`);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }

  return null;
};

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

const fetchFeed = async (url) => {
  const response = await axios.get(url, {
    timeout: 20000,
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
    },
  });

  // The feed always wraps its payload: { SiteKit: { Scorebar | Gamesbydate: [] } }
  return response.data?.SiteKit ?? null;
};

const fetchScorebar = async () => {
  const sitekit = await fetchFeed(SCOREBAR_URL);
  const scorebar = sitekit?.Scorebar;

  return Array.isArray(scorebar) ? scorebar : [];
};

// Best effort — a single failing date must not drop the whole league.
const fetchGamesByDate = async (date) => {
  try {
    const sitekit = await fetchFeed(gamesByDateUrl(date));
    const games = sitekit?.Gamesbydate;

    return Array.isArray(games) ? games : [];
  } catch (error) {
    const status = error.response?.status;
    console.warn(
      `[KHL] gamesbydate ${date} unavailable${status ? ` (HTTP ${status})` : ""}: ${error.message}`,
    );
    return [];
  }
};

// ---------------------------------------------------------------------------
// Mapping to the unified match format
// ---------------------------------------------------------------------------

const FALLBACK_HOME = "Хозяева";
const FALLBACK_AWAY = "Гости";

// Id команды для профиля клуба (GET /api/teams/:id): Scorebar отдаёт HomeID /
// VisitorID, Gamesbydate — home_team / visiting_team. Обе нумерации совпадают
// с id команд в мобильном API КХЛ (team_a.id события).
const toTeamId = (teamId) =>
  teamId === null || teamId === undefined || teamId === ""
    ? null
    : `khl_${teamId}`;

// `scoreGame` (SiteKit.Gamesbydate) is the source of truth for the score and the
// period, `scorebarGame` (SiteKit.Scorebar) supplies the absolute start time.
const toMatch = (scorebarGame, scoreGame) => {
  const status = normalizeStatus(scoreGame ?? scorebarGame);
  const gameId =
    scoreGame?.game_id ?? scorebarGame?.ID ?? scorebarGame?.game_id;

  return {
    id: `khl_${gameId}`,
    sport: "khl",
    league: "КХЛ",
    // Логотип турнира: у лиги одна постоянная картинка (см. leagueLogos.js).
    leagueLogo: KHL_LEAGUE_LOGO,
    homeTeam:
      scoreGame?.home_team_name ??
      scorebarGame?.HomeLongName ??
      scorebarGame?.HomeNickname ??
      FALLBACK_HOME,
    awayTeam:
      scoreGame?.visiting_team_name ??
      scorebarGame?.VisitorLongName ??
      scorebarGame?.VisitorNickname ??
      FALLBACK_AWAY,
    homeTeamId: toTeamId(scorebarGame?.HomeID ?? scoreGame?.home_team),
    awayTeamId: toTeamId(scorebarGame?.VisitorID ?? scoreGame?.visiting_team),
    // Логотипы клубов: их отдаёт scorebar (gamesbydate картинок не содержит,
    // поэтому в резервном пути логотип остаётся пустым).
    homeTeamLogo: scorebarGame?.HomeLogo ?? null,
    awayTeamLogo: scorebarGame?.VisitorLogo ?? null,
    homeScore: toScore(scoreGame?.home_goal_count),
    awayScore: toScore(scoreGame?.visiting_goal_count),
    status,
    period: toPeriod(scoreGame, scorebarGame, status),
    startTime: toStartTime({ ...(scoreGame ?? {}), ...(scorebarGame ?? {}) }),
  };
};

export const getKhlMatches = async () => {
  let scorebar = [];

  try {
    scorebar = await fetchScorebar();
  } catch (error) {
    const status = error.response?.status;
    console.warn(
      `[KHL] scorebar unavailable${status ? ` (HTTP ${status})` : ""}: ${error.message}`,
    );
  }

  if (scorebar.length === 0) {
    console.warn("[KHL] scorebar returned no games — falling back to gamesbydate.");
  }

  // Scorebar spans numberofdaysback..numberofdaysahead, so the dates it reports
  // are exactly the ones worth asking gamesbydate for.
  const dates = [...new Set(scorebar.map((game) => game.Date).filter(Boolean))];
  if (dates.length === 0) {
    const today = Date.now();
    for (const offset of [-1, 0, 1]) {
      dates.push(
        new Date(today + offset * 86_400_000).toISOString().slice(0, 10),
      );
    }
  }

  const gamesByDate = await Promise.all(dates.map(fetchGamesByDate));

  // game_id -> SiteKit.Gamesbydate entry (real score, real period)
  const scores = new Map();
  for (const games of gamesByDate) {
    for (const game of games) {
      scores.set(String(game.game_id), game);
    }
  }

  let matches = scorebar.map((game) =>
    toMatch(game, scores.get(String(game.ID))),
  );

  if (matches.length === 0) {
    matches = [...scores.values()].map((game) => toMatch(null, game));
  }

  matches = matches.filter((match) => match.id !== "khl_undefined");

  if (matches.length === 0) {
    console.warn("[KHL] The khl-hockeytech proxy returned no KHL games.");
    return [];
  }

  return matches.sort(
    (a, b) => new Date(a.startTime) - new Date(b.startTime),
  );
};
// ---------------------------------------------------------------------------
// Match Center — детали одного матча
// ---------------------------------------------------------------------------
//
// Источники (мобильный API КХЛ, без ключа, локаль ru):
//   event_v2.json?id=<id>  — событие целиком: goals, violations, team_a/team_b
//                            (броски, большинство, вбрасывания, шайбовладение),
//                            players (составы), start_fives, судьи, арена,
//                            text_events, this_pair_stat (очные встречи);
//   events_v2.json?q[team_a_or_team_b_in][]=<teamId>… — архив матчей команды
//                            (форма и список очных встреч).
//
// id матча в нашем списке (khl_<game_id>) совпадает с id события КХЛ, поэтому
// провайдерский id передаётся в event_v2 как есть.

const KHL_EVENT_URL = "https://khl.api.webcaster.pro/api/khl_mobile/event_v2.json";
const KHL_EVENTS_URL =
  "https://khl.api.webcaster.pro/api/khl_mobile/events_v2.json";
const KHL_DETAIL_TIMEOUT_MS = 15000;

// Ошибка с «провайдерским» статусом: сервис деталей превращает её в 404/502.
const providerError = (status, message) =>
  Object.assign(new Error(message), { providerStatus: status });

const khlHeaders = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
};

// Одно событие со всей статистикой; null, если провайдер его не знает.
const fetchKhlEvent = async (eventId) => {
  const response = await axios.get(KHL_EVENT_URL, {
    timeout: KHL_DETAIL_TIMEOUT_MS,
    headers: khlHeaders,
    params: { id: eventId, locale: "ru" },
  });

  return response.data?.event ?? null;
};

// Архив матчей команды до текущего момента. Ответ — массив обёрток { event }.
const fetchKhlTeamEvents = async (teamId) => {
  const response = await axios.get(KHL_EVENTS_URL, {
    timeout: KHL_DETAIL_TIMEOUT_MS,
    headers: khlHeaders,
    params: {
      "q[team_a_or_team_b_in][]": teamId,
      "q[start_at_lt_time_from_unixtime]": Math.floor(Date.now() / 1000),
      order_direction: "desc",
      locale: "ru",
    },
  });

  const payload = Array.isArray(response.data) ? response.data : [];
  return payload.map((item) => item?.event).filter(Boolean);
};

// Счёт КХЛ приходит строкой «0:5» — это team_a:team_b, то есть хозяева:гости.
const parseScore = (score) => {
  const match = /^(\d+)\s*:\s*(\d+)$/.exec(String(score ?? "").trim());
  return match ? { home: Number(match[1]), away: Number(match[2]) } : null;
};

// Игровое время КХЛ — секунды от старта матча (3245 → «54:05»).
const toClock = (seconds) => {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total < 0) return "";

  const rounded = Math.floor(total);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
};

const khlPeriodLabel = (period) => {
  const number = Number(period);
  if (number === 4) return "Овертайм";
  if (number === 5) return "Буллиты";
  return number > 0 ? `${number}-й период` : "";
};

const dateFromTimestamp = (value) => {
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;

  // start_at приходит в миллисекундах, start_at_day — в секундах.
  const ms = timestamp > 1e12 ? timestamp : timestamp * 1000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
};

const KHL_STATE_MAP = {
  finished: "FINISHED",
  not_yet_started: "UPCOMING",
  in_progress: "LIVE",
  live: "LIVE",
  postponed: "UPCOMING",
  canceled: "UPCOMING",
};

const mapKhlState = (state) =>
  KHL_STATE_MAP[String(state ?? "").toLowerCase()] ?? "UPCOMING";
// Голы и удаления события, отсортированные по игровому времени.
const buildKhlTimeline = (event) => {
  const homeId = event.team_a?.id;
  const events = [];

  for (const goal of event.goals ?? []) {
    events.push({
      period: Number(goal.period) || 0,
      periodLabel: khlPeriodLabel(goal.period),
      minute: toClock(goal.time),
      type: "goal",
      side: goal.author?.team_id === homeId ? "home" : "away",
      player: goal.author?.name ?? "",
      assist: (goal.assistants ?? [])
        .map((assistant) => assistant?.name)
        .filter(Boolean)
        .join(", "),
      detail: goal.status ?? "",
      score: goal.score ?? null,
      order: Number(goal.time) || 0,
    });
  }

  for (const violation of event.violations ?? []) {
    const minutes = Number(violation.penalty_time) || 0;

    events.push({
      period: Number(violation.period) || 0,
      periodLabel: khlPeriodLabel(violation.period),
      minute: toClock(violation.time),
      type: "penalty",
      side: violation.violator?.team_id === homeId ? "home" : "away",
      player: violation.violator?.name ?? "",
      assist: "",
      detail: `${minutes} мин · ${violation.penalty_reason ?? "Удаление"}`,
      score: null,
      // Удаление в ту же секунду, что и гол, показываем ниже гола.
      order: (Number(violation.time) || 0) + 0.5,
    });
  }

  return events
    .sort((a, b) => a.order - b.order)
    .map(({ order, ...event }) => event);
};

const statToNumber = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;

  const parsed = Number.parseFloat(String(value ?? "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
};

// Шайбовладение приходит минутами с дробной частью (10.92) — показываем мм:сс.
const toPuckControl = (value) => {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;

  const total = Math.round(minutes * 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

// Сравнительная таблица: только те показатели, которые провайдер реально отдал.
const buildKhlStats = (home, away) => {
  const rows = [];

  const add = (label, homeValue, awayValue) => {
    if (homeValue === null && awayValue === null) return;

    rows.push({
      label,
      home: homeValue === null ? "—" : String(homeValue),
      away: awayValue === null ? "—" : String(awayValue),
      homeNum: statToNumber(homeValue),
      awayNum: statToNumber(awayValue),
    });
  };

  // «0/0» в большинстве значит, что команда его не получала — строку не выводим.
  const powerPlay = (team) =>
    Number(team?.ppc) > 0 ? `${team?.ppg ?? 0}/${team.ppc}` : null;

  add("Броски", Number(home?.shots ?? 0) || null, Number(away?.shots ?? 0) || null);
  add("Голы", Number(home?.gf ?? 0) || null, Number(away?.gf ?? 0) || null);
  add("Большинство", powerPlay(home), powerPlay(away));
  add(
    "Голы в меньшинстве",
    Number(home?.shg ?? 0) || null,
    Number(away?.shg ?? 0) || null,
  );
  add(
    "Выигранные вбрасывания",
    Number(home?.vbr ?? 0) || null,
    Number(away?.vbr ?? 0) || null,
  );
  add(
    "Штрафные минуты",
    Number(home?.pim ?? 0) || null,
    Number(away?.pim ?? 0) || null,
  );
  add(
    "Владение шайбой",
    toPuckControl(home?.total_puck_control_time),
    toPuckControl(away?.total_puck_control_time),
  );
  add(
    "Пройденная дистанция, км",
    Math.round(Number(home?.total_distance_travelled ?? 0)) || null,
    Math.round(Number(away?.total_distance_travelled ?? 0)) || null,
  );
  add(
    "Входы в зону атаки",
    Number(home?.offensive_blue_line_crossings_count ?? 0) || null,
    Number(away?.offensive_blue_line_crossings_count ?? 0) || null,
  );

  return rows;
};

const KHL_ROLES = [
  { key: "goaltender", title: "Вратари" },
  { key: "defensemen", title: "Защитники" },
  { key: "forward", title: "Нападающие" },
];

// Составы: role_key группирует игроков, start_fives помечает стартовую пятёрку.
const toKhlLineup = (team) => {
  const starters = new Set(
    (team?.start_fives ?? []).map((player) => String(player.id)),
  );
  const players = team?.players ?? [];

  return {
    team: team?.name ?? "",
    // id команды — чтобы из раздела «Составы» можно было открыть её профиль.
    teamId: toTeamId(team?.id),
    groups: KHL_ROLES.map(({ key, title }) => ({
      title,
      players: players
        .filter((player) => player.role_key === key)
        .map((player) => ({
          number: player.shirt_number ?? null,
          name: player.name ?? "",
          starter: starters.has(String(player.id)),
        })),
    })).filter((group) => group.players.length > 0),
  };
};
// Очные встречи: агрегат берём из this_pair_stat (весь период противостояния),
// список матчей — из other_events_with_both_teams (последние встречи пар).
const buildKhlH2h = (event) => {
  const pairStat = event.this_pair_stat;

  const meetings = (event.other_events_with_both_teams ?? [])
    .map((item) => item?.event)
    .filter(Boolean)
    .filter((game) => String(game.id) !== String(event.id))
    .filter((game) => parseScore(game.score))
    .sort((a, b) => Number(b.start_at) - Number(a.start_at));

  return {
    title: "Очные встречи",
    summary: {
      total: Number(pairStat?.events_count) || meetings.length,
      homeWins: Number(pairStat?.team_a?.wins_count) || 0,
      // В КХЛ ничьих не бывает: овертайм и буллиты всегда дают победителя.
      draws: 0,
      awayWins: Number(pairStat?.team_b?.wins_count) || 0,
      homeGoals: Number(pairStat?.team_a?.goals_count) || 0,
      awayGoals: Number(pairStat?.team_b?.goals_count) || 0,
    },
    meetings: meetings.slice(0, 8).map((game) => {
      const score = parseScore(game.score);

      return {
        date: dateFromTimestamp(game.start_at),
        homeTeam: game.team_a?.name ?? "",
        awayTeam: game.team_b?.name ?? "",
        homeLogo: game.team_a?.image ?? null,
        awayLogo: game.team_b?.image ?? null,
        homeScore: score?.home ?? null,
        awayScore: score?.away ?? null,
        note: null,
      };
    }),
  };
};

// Форма: последние завершённые матчи команды (счёт — в её пользу).
const buildKhlForm = (events, teamId, currentEventId) =>
  (events ?? [])
    .filter((item) => String(item.id) !== String(currentEventId))
    .filter((item) => item.game_state_key === "finished")
    .filter((item) => parseScore(item.score))
    .sort((a, b) => Number(b.start_at) - Number(a.start_at))
    .slice(0, 5)
    .map((item) => {
      const score = parseScore(item.score);
      const isHome = item.team_a?.id === teamId;
      const own = isHome ? score.home : score.away;
      const opponentScore = isHome ? score.away : score.home;
      const opponent = isHome ? item.team_b : item.team_a;

      return {
        result: own > opponentScore ? "W" : "L",
        opponent: opponent?.name ?? "",
        opponentLogo: opponent?.image ?? null,
        score: `${own}:${opponentScore}`,
        venue: isHome ? "home" : "away",
        date: dateFromTimestamp(item.start_at),
        note: null,
      };
    });

// Публичный вход Match Center для КХЛ.
export const getKhlMatchDetails = async (eventId) => {
  const event = await fetchKhlEvent(eventId);

  if (!event?.id) {
    throw providerError(404, `Событие КХЛ ${eventId} не найдено.`);
  }

  const homeId = event.team_a?.id ?? null;
  const awayId = event.team_b?.id ?? null;

  // Архив нужен и для формы, и для списка очных встреч. Сбой архива не должен
  // ронять остальные разделы.
  const [homeEvents, awayEvents] = await Promise.all([
    homeId ? fetchKhlTeamEvents(homeId).catch(() => []) : [],
    awayId ? fetchKhlTeamEvents(awayId).catch(() => []) : [],
  ]);

  const score = parseScore(event.score);
  const status = mapKhlState(event.game_state_key);
  const periodNumber = Number(event.period);

  return {
    provider: "КХЛ",
    league: "КХЛ",
    // Логотип турнира для шапки Match Center.
    leagueLogo: KHL_LEAGUE_LOGO,
    homeTeam: event.team_a?.name ?? FALLBACK_HOME,
    awayTeam: event.team_b?.name ?? FALLBACK_AWAY,
    homeTeamId: toTeamId(event.team_a?.id),
    awayTeamId: toTeamId(event.team_b?.id),
    // Логотипы для шапки Match Center: событие отдаёт их вместе с командами.
    homeTeamLogo: event.team_a?.image ?? null,
    awayTeamLogo: event.team_b?.image ?? null,
    homeScore: score?.home ?? 0,
    awayScore: score?.away ?? 0,
    status,
    startTime: event.start_at
      ? new Date(Number(event.start_at)).toISOString()
      : null,
    period:
      status === "LIVE" && periodNumber > 0
        ? (PERIOD_LABELS[String(periodNumber)] ?? `P${periodNumber}`)
        : "",
    info: {
      venue: event.arena?.name ?? "",
      location: event.location ?? "",
      date: dateFromTimestamp(event.start_at),
      season: event.stage_name ?? "",
      stage: "",
      coaches: [],
      referees: [event.mref1, event.mref2].filter(Boolean),
      linesmen: [event.lref1, event.lref2].filter(Boolean),
    },
    timeline: buildKhlTimeline(event),
    stats: buildKhlStats(event.team_a, event.team_b),
    lineups: {
      home: toKhlLineup(event.team_a),
      away: toKhlLineup(event.team_b),
    },
    h2h: buildKhlH2h(event),
    form: {
      home: buildKhlForm(homeEvents, homeId, event.id),
      away: buildKhlForm(awayEvents, awayId, event.id),
    },
    unsupported: [],
  };
};

// ---------------------------------------------------------------------------
// Профиль команды — результаты, календарь, состав
// ---------------------------------------------------------------------------
//
// Источник — тот же мобильный API КХЛ (без ключа, локаль ru):
//   team_v2.json?id=<id> — клуб целиком: дивизион, конференция, арена, год
//                          основания, главный тренер, статистика сезона и
//                          заявка (players: role_key, shirt_number, g/a);
//   events_v2.json?q[team_a_or_team_b_in][]=<id> — архив и календарь матчей.
//
// id команды (khl_<id>) — числовой id вебкастера, тот же, что в team_a.id.

const KHL_TEAM_URL = "https://khl.api.webcaster.pro/api/khl_mobile/team_v2.json";

const fetchKhlTeam = async (teamId) => {
  const response = await axios.get(KHL_TEAM_URL, {
    timeout: KHL_DETAIL_TIMEOUT_MS,
    headers: khlHeaders,
    params: { id: teamId, locale: "ru" },
  });

  return response.data?.team ?? null;
};

// Матчи команды по одну сторону от текущего момента: direction = past | future.
const fetchKhlTeamSchedule = async (teamId, direction) => {
  const past = direction === "past";
  const filterKey = past
    ? "q[start_at_lt_time_from_unixtime]"
    : "q[start_at_gt_time_from_unixtime]";

  const response = await axios.get(KHL_EVENTS_URL, {
    timeout: KHL_DETAIL_TIMEOUT_MS,
    headers: khlHeaders,
    params: {
      "q[team_a_or_team_b_in][]": teamId,
      [filterKey]: Math.floor(Date.now() / 1000),
      order_direction: past ? "desc" : "asc",
      locale: "ru",
    },
  });

  const payload = Array.isArray(response.data) ? response.data : [];
  return payload.map((item) => item?.event).filter(Boolean);
};

// Овертайм и буллиты видны по счёту по периодам.
const khlDecider = (event) => {
  if (event?.scores?.bullitt) return "БУ";
  if (event?.scores?.overtime) return "ОТ";
  return null;
};

// Строка списка матчей команды: results = true — сыгранный матч со счётом,
// false — матч календаря (счёта ещё нет).
const toKhlTeamMatch = (event, teamId, { results }) => {
  const isHome = String(event.team_a?.id) === String(teamId);
  const opponent = isHome ? event.team_b : event.team_a;
  const score = results ? parseScore(event.score) : null;
  const own = score ? (isHome ? score.home : score.away) : null;
  const opponentScore = score ? (isHome ? score.away : score.home) : null;

  return {
    matchId: event.id ? `khl_${event.id}` : null,
    date: dateFromTimestamp(event.start_at),
    competition: event.stage_name ?? "",
    opponent: opponent?.name ?? "",
    opponentId: toTeamId(opponent?.id),
    opponentLogo: opponent?.image ?? null,
    venue: isHome ? "home" : "away",
    startTime: event.start_at
      ? new Date(Number(event.start_at)).toISOString()
      : null,
    score: score ? `${own}:${opponentScore}` : "",
    ownScore: own,
    opponentScore,
    result:
      score === null
        ? null
        : own > opponentScore
          ? "W"
          : own < opponentScore
            ? "L"
            : "D",
    note: khlDecider(event),
  };
};

// Заявка клуба: role_key группирует игроков, g/a — очки сезона.
const toKhlSquad = (players) =>
  KHL_ROLES.map(({ key, title }) => ({
    title,
    players: (players ?? [])
      .filter((player) => player?.role_key === key)
      .map((player) => ({
        number: player.shirt_number ?? null,
        name: player.name ?? "",
        position: player.role ?? "",
        country: player.country ?? "",
        image: player.image ?? null,
        goals: Number(player.g) || 0,
        assists: Number(player.a) || 0,
      }))
      .sort((a, b) => (a.number ?? 99) - (b.number ?? 99)),
  })).filter((group) => group.players.length > 0);

// Статистика сезона из team_v2 — массив { id, title, val }.
const khlStat = (stats, id) => {
  const item = (stats ?? []).find((stat) => stat.id === id);
  return item ? Number(item.val) || 0 : null;
};

// Публичный вход профиля команды для КХЛ.
export const getKhlTeamProfile = async (teamId) => {
  const team = await fetchKhlTeam(teamId);

  if (!team?.id) {
    throw providerError(404, `Команда КХЛ ${teamId} не найдена.`);
  }

  // Расписание и календарь — необязательные разделы: сбой фида не должен
  // ронять остальной профиль.
  const [past, future] = await Promise.all([
    fetchKhlTeamSchedule(teamId, "past").catch(() => []),
    fetchKhlTeamSchedule(teamId, "future").catch(() => []),
  ]);

  // team_v2 отдаёт только три последних матча — берём их, если архив пуст.
  const archive =
    past.length > 0
      ? past
      : (team.recent_events ?? [])
          .map((item) => item?.event)
          .filter(Boolean);

  const results = archive
    .filter(
      (event) => event?.game_state_key === "finished" && parseScore(event.score),
    )
    .sort((a, b) => Number(b.start_at) - Number(a.start_at))
    .slice(0, 5)
    .map((event) => toKhlTeamMatch(event, team.id, { results: true }));

  const calendar = future
    .filter((event) => event?.game_state_key !== "finished")
    .sort((a, b) => Number(a.start_at) - Number(b.start_at))
    .slice(0, 5)
    .map((event) => toKhlTeamMatch(event, team.id, { results: false }));

  const stats = team.stats ?? [];

  return {
    provider: "КХЛ",
    league: "КХЛ",
    team: {
      name: team.name ?? "",
      logo: team.image ?? null,
      location: team.location ?? "",
      division: team.division ?? "",
      conference: team.conference ?? "",
      founded: team.foundation_year ? Number(team.foundation_year) : null,
      venue: team.arena?.name ?? "",
      coach: team.head_coach?.name ?? "",
      // В КХЛ ничьих не бывает: овертайм и буллиты всегда дают победителя.
      record: {
        played: khlStat(stats, "gp"),
        wins: khlStat(stats, "w"),
        draws: null,
        losses: khlStat(stats, "l"),
        points: khlStat(stats, "pts"),
        goalsFor: khlStat(stats, "gf"),
        goalsAgainst: khlStat(stats, "ga"),
      },
    },
    results,
    calendar,
    squad: { groups: toKhlSquad(team.players) },
    unsupported: [],
  };
};
