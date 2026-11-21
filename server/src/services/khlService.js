import axios from "axios";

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
