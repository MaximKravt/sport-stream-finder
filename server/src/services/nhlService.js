import axios from "axios";
import { NHL_LEAGUE_LOGO } from "./leagueLogos.js";

const NHL_SCORE_URL = "https://api-web.nhle.com/v1/score/now";

// Full names for all 32 NHL teams (the score API only returns the nickname)
const NHL_TEAM_NAMES = {
  ANA: "Anaheim Ducks",
  BOS: "Boston Bruins",
  BUF: "Buffalo Sabres",
  CGY: "Calgary Flames",
  CAR: "Carolina Hurricanes",
  CHI: "Chicago Blackhawks",
  COL: "Colorado Avalanche",
  CBJ: "Columbus Blue Jackets",
  DAL: "Dallas Stars",
  DET: "Detroit Red Wings",
  EDM: "Edmonton Oilers",
  FLA: "Florida Panthers",
  LAK: "Los Angeles Kings",
  MIN: "Minnesota Wild",
  MTL: "Montreal Canadiens",
  NSH: "Nashville Predators",
  NJD: "New Jersey Devils",
  NYI: "New York Islanders",
  NYR: "New York Rangers",
  OTT: "Ottawa Senators",
  PHI: "Philadelphia Flyers",
  PIT: "Pittsburgh Penguins",
  SJS: "San Jose Sharks",
  SEA: "Seattle Kraken",
  STL: "St. Louis Blues",
  TBL: "Tampa Bay Lightning",
  TOR: "Toronto Maple Leafs",
  UTA: "Utah Hockey Club",
  VAN: "Vancouver Canucks",
  VGK: "Vegas Golden Knights",
  WSH: "Washington Capitals",
  WPG: "Winnipeg Jets",
};

// Map NHL gameState values to our unified status
const mapStatus = (gameState) => {
  switch (gameState) {
    case "LIVE":
    case "CRIT":
      return "LIVE";
    case "FINAL":
    case "OFF":
      return "FINISHED";
    case "FUT":
    case "PRE":
    default:
      return "UPCOMING";
  }
};

// Build a readable team name from the NHL API team object
const teamName = (team) => {
  if (!team) return "Unknown";
  // Prefer the full name from our lookup table by abbreviation
  if (team.abbrev && NHL_TEAM_NAMES[team.abbrev]) {
    return NHL_TEAM_NAMES[team.abbrev];
  }
  // Fallback: combine place + nickname when available
  const place = team.placeName?.default || "";
  const name = team.name?.default || team.commonName?.default || "";
  const full = `${place} ${name}`.trim();
  return full || team.abbrev || "Unknown";
};

// Id команды для профиля клуба (GET /api/teams/:id): NHL оперирует
// трёхбуквенными кодами — они же нужны для заявки и расписания клуба.
const toNhlTeamId = (abbrev) =>
  abbrev ? `nhl-${String(abbrev).toUpperCase()}` : null;

// Логотип клуба: API отдаёт готовую ссылку (`logo`) почти везде, а там, где её
// нет (например, в списке очных встреч), картинку даёт тот же CDN по коду
// команды — `CAR` → /logos/nhl/svg/CAR_light.svg.
const NHL_LOGO_BASE = "https://assets.nhle.com/logos/nhl/svg";

const nhlLogoUrl = (team) =>
  team?.logo ??
  (team?.abbrev
    ? `${NHL_LOGO_BASE}/${String(team.abbrev).toUpperCase()}_light.svg`
    : null);

export const fetchNHLMatches = async () => {
  try {
    const response = await axios.get(NHL_SCORE_URL, {
      timeout: 10000,
      headers: {
        "User-Agent": "flashscore-app/1.0",
        Accept: "application/json",
      },
    });

    const games = response.data?.games || [];

    return games.map((game) => ({
      id: `nhl-${game.id}`,
      sport: "nhl",
      league: "NHL",
      // Логотип турнира: у лиги одна постоянная картинка (см. leagueLogos.js).
      leagueLogo: NHL_LEAGUE_LOGO,
      homeTeam: teamName(game.homeTeam),
      awayTeam: teamName(game.awayTeam),
      homeTeamLogo: nhlLogoUrl(game.homeTeam),
      awayTeamLogo: nhlLogoUrl(game.awayTeam),
      // Club abbreviations are what the stream sites expose in their logo paths,
      // so passing them through lets the resolver pin an event by code.
      homeTeamCode: game.homeTeam?.abbrev ?? null,
      awayTeamCode: game.awayTeam?.abbrev ?? null,
      homeTeamId: toNhlTeamId(game.homeTeam?.abbrev),
      awayTeamId: toNhlTeamId(game.awayTeam?.abbrev),
      homeScore: game.homeTeam?.score ?? 0,
      awayScore: game.awayTeam?.score ?? 0,
      status: mapStatus(game.gameState),
      period: game.periodDescriptor?.number
        ? `P${game.periodDescriptor.number}`
        : null,
      startTime: game.startTimeUTC
        ? new Date(game.startTimeUTC)
        : new Date(),
    }));
  } catch (error) {
    console.error("Error fetching NHL matches:", error.message);
    return [];
  }
};
// ---------------------------------------------------------------------------
// Match Center — детали одного матча
// ---------------------------------------------------------------------------
//
// Источники (все на api-web.nhle.com, без ключа):
//   /gamecenter/{id}/landing      — summary.scoring / summary.penalties / venue
//   /gamecenter/{id}/right-rail   — teamGameStats, seasonSeries, gameInfo
//   /gamecenter/{id}/boxscore     — playerByGameStats (составы)
//   /club-schedule-season/{abbrev}/now — последние матчи команды (форма)
//
// Ответы приходят на английском, поэтому подписи разделов собираются здесь.

const NHL_GAMECENTER_URL = "https://api-web.nhle.com/v1/gamecenter";
const NHL_CLUB_SCHEDULE_URL = "https://api-web.nhle.com/v1/club-schedule-season";
const NHL_DETAIL_TIMEOUT_MS = 15000;

// NHL отдаёт локализованные строки как { default, fr, ... }
const localized = (value) => {
  if (typeof value === "string") return value;
  return typeof value?.default === "string" ? value.default : "";
};

const requestNhl = async (url) => {
  const response = await axios.get(url, {
    timeout: NHL_DETAIL_TIMEOUT_MS,
    headers: { "User-Agent": "flashscore-app/1.0", Accept: "application/json" },
  });

  return response.data;
};

// «1-й период» / «Овертайм» / «Буллиты» из periodDescriptor
const periodLabel = (descriptor) => {
  const number = descriptor?.number;
  if (!number) return "";

  const type = String(descriptor.periodType ?? "REG").toUpperCase();
  if (type === "SO") return "Буллиты";
  if (type === "OT") return "Овертайм";

  return `${number}-й период`;
};

// "13:54" → 834 секунды; нужно только для сортировки таймлайна.
const clockToSeconds = (clock) => {
  const match = /^(\d+):(\d{2})$/.exec(String(clock ?? ""));
  return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
};

const STRENGTH_LABELS = {
  ev: "Равные составы",
  pp: "Большинство",
  sh: "Меньшинство",
  ps: "Буллит",
};

const GOAL_MODIFIER_LABELS = {
  "empty-net": "Пустые ворота",
  "penalty-shot": "Буллит",
  awarded: "Присуждён",
};

// descKey → русская подпись нарушения
const PENALTY_LABELS = {
  tripping: "Подножка",
  hooking: "Задержка клюшкой",
  interference: "Помеха",
  "goalie-interference": "Помеха вратарю",
  roughing: "Грубость",
  slashing: "Удар клюшкой",
  holding: "Задержка руками",
  "holding-the-stick": "Задержка клюшки соперника",
  "high-sticking": "Высоко поднятая клюшка",
  "cross-checking": "Удар клюшкой в корпус",
  boarding: "Атака борта",
  charging: "Атака игрока",
  elbowing: "Удар локтем",
  kneeing: "Удар коленом",
  spearing: "Укол клюшкой",
  "butt-ending": "Удар торцом клюшки",
  "checking-from-behind": "Атака сзади",
  "illegal-check": "Неправомерный силовой приём",
  fighting: "Драка",
  instigator: "Зачинщик драки",
  "delay-of-game": "Задержка игры",
  "puck-over-glass": "Выброс шайбы за пределы площадки",
  "too-many-men-on-the-ice": "Нарушение численного состава",
  "unsportsmanlike-conduct": "Неспортивное поведение",
  "abuse-of-officials": "Оскорбление судьи",
  "closing-hand-on-puck": "Игра рукой",
  "player-stick": "Бросок сломанной клюшкой",
  misconduct: "Дисциплинарный штраф",
  "game-misconduct": "Дисциплинарный штраф до конца игры",
  "ineligible-player": "Неправомерный игрок",
};

const penaltyLabel = (descKey) => {
  const key = String(descKey ?? "");
  return PENALTY_LABELS[key] ?? key.replace(/-/g, " ");
};

const playerLabel = (player) => {
  if (!player) return "";

  const name = localized(player.name);
  if (name) return name;

  const first = localized(player.firstName);
  const last = localized(player.lastName);
  return `${first} ${last}`.trim();
};
// Таймлайн: голы и удаления, отсортированные по игровому времени.
const buildNhlTimeline = (summary, homeAbbrev) => {
  const events = [];

  for (const period of summary?.scoring ?? []) {
    const label = periodLabel(period.periodDescriptor);
    const base = (period.periodDescriptor?.number ?? 0) * 3600;

    for (const goal of period.goals ?? []) {
      const detail = [
        STRENGTH_LABELS[goal.strength] ?? "",
        GOAL_MODIFIER_LABELS[goal.goalModifier] ?? "",
      ]
        .filter(Boolean)
        .join(" · ");

      events.push({
        period: period.periodDescriptor?.number ?? 0,
        periodLabel: label,
        minute: goal.timeInPeriod ?? "",
        type: "goal",
        side: goal.teamAbbrev?.default === homeAbbrev ? "home" : "away",
        player: playerLabel(goal),
        assist: (goal.assists ?? [])
          .map((assist) => playerLabel(assist))
          .filter(Boolean)
          .join(", "),
        detail,
        score:
          typeof goal.homeScore === "number" &&
          typeof goal.awayScore === "number"
            ? `${goal.homeScore}:${goal.awayScore}`
            : null,
        order: base + clockToSeconds(goal.timeInPeriod),
      });
    }
  }

  for (const period of summary?.penalties ?? []) {
    const label = periodLabel(period.periodDescriptor);
    const base = (period.periodDescriptor?.number ?? 0) * 3600;

    for (const penalty of period.penalties ?? []) {
      const duration = Number(penalty.duration) || 0;
      const drawnBy = playerLabel(penalty.drawnBy);

      events.push({
        period: period.periodDescriptor?.number ?? 0,
        periodLabel: label,
        minute: penalty.timeInPeriod ?? "",
        type: "penalty",
        side: penalty.teamAbbrev?.default === homeAbbrev ? "home" : "away",
        player: playerLabel(penalty.committedByPlayer),
        assist: drawnBy ? `заработал: ${drawnBy}` : "",
        detail: `${duration} мин · ${penaltyLabel(penalty.descKey)}`,
        score: null,
        order: base + clockToSeconds(penalty.timeInPeriod) + 0.5,
      });
    }
  }

  return events
    .sort((a, b) => a.order - b.order)
    .map(({ order, ...event }) => event);
};

const NHL_STAT_LABELS = {
  sog: "Броски в створ",
  faceoffWinningPctg: "% выигранных вбрасываний",
  faceoffWins: "Выигранные вбрасывания",
  powerPlay: "Большинство",
  powerPlayPctg: "% реализации большинства",
  pim: "Штрафные минуты",
  hits: "Силовые приёмы",
  blockedShots: "Заблокированные броски",
  giveaways: "Потери",
  takeaways: "Отборы",
};

// Доли приходят числом 0..1 — показываем процентом, остальное как есть.
const formatNhlStat = (category, value) => {
  if (value === null || value === undefined || value === "") return "—";

  if (typeof value === "number") {
    if (String(category).endsWith("Pctg")) {
      const percent = (value * 100).toFixed(1).replace(/\.0$/, "");
      return `${percent}%`;
    }

    return String(value);
  }

  return String(value);
};

// Число для полосок-диаграмм: "30/64" → 30, "50.0%" → 50, 18 → 18.
const statNumber = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;

  const parsed = Number.parseFloat(String(value ?? "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
};

const NHL_LINEUP_GROUPS = [
  { key: "forwards", title: "Нападающие" },
  { key: "defense", title: "Защитники" },
  { key: "goalies", title: "Вратари" },
];

const toNhlLineup = (sideStats, team) => ({
  team: teamName(team),
  // id команды — чтобы из раздела «Составы» можно было открыть её профиль.
  teamId: toNhlTeamId(team?.abbrev),
  groups: NHL_LINEUP_GROUPS.map(({ key, title }) => ({
    title,
    players: (sideStats?.[key] ?? []).map((player) => ({
      number: player.sweaterNumber ?? null,
      name: playerLabel(player),
    })),
  })).filter((group) => group.players.length > 0),
});
// Очные встречи — right-rail.seasonSeries плюс матчи прошлого сезона.
// Сводка считается в пользу команд текущего матча, поэтому порядок «хозяев»
// в архиве не важен.
const toNhlH2h = (seasonSeries, { gameId, homeId, awayId }) => {
  const meetings = (seasonSeries ?? [])
    .filter((game) => String(game.id) !== String(gameId))
    .filter(
      (game) =>
        typeof game.homeTeam?.score === "number" &&
        typeof game.awayTeam?.score === "number",
    )
    .sort((a, b) => String(b.gameDate).localeCompare(String(a.gameDate)));

  const summary = {
    total: meetings.length,
    homeWins: 0,
    draws: 0,
    awayWins: 0,
    homeGoals: 0,
    awayGoals: 0,
  };

  for (const game of meetings) {
    const homeScore = game.homeTeam.score;
    const awayScore = game.awayTeam.score;
    const homeIsCurrentHome = game.homeTeam.id === homeId;

    summary.homeGoals += homeIsCurrentHome ? homeScore : awayScore;
    summary.awayGoals += homeIsCurrentHome ? awayScore : homeScore;

    if (homeScore === awayScore) {
      summary.draws += 1;
      continue;
    }

    const winnerId =
      homeScore > awayScore ? game.homeTeam.id : game.awayTeam.id;
    if (winnerId === homeId) summary.homeWins += 1;
    if (winnerId === awayId) summary.awayWins += 1;
  }

  return {
    title: "Очные встречи",
    summary,
    meetings: meetings.slice(0, 10).map((game) => ({
      date: game.gameDate ?? null,
      homeTeam: game.homeTeam.abbrev ?? "",
      awayTeam: game.awayTeam.abbrev ?? "",
      homeLogo: nhlLogoUrl(game.homeTeam),
      awayLogo: nhlLogoUrl(game.awayTeam),
      homeScore: game.homeTeam.score,
      awayScore: game.awayTeam.score,
      note:
        [
          game.gameOutcome?.lastPeriodType === "OT"
            ? "ОТ"
            : game.gameOutcome?.lastPeriodType === "SO"
              ? "БУ"
              : "",
          // Матчи прошлого сезона помечаем, чтобы они не выглядели «свежими».
          game.h2hSeason ? `сезон ${game.h2hSeason}` : "",
        ]
          .filter(Boolean)
          .join(" · ") || null,
    })),
  };
};

// Матчи команды против конкретного соперника в указанном сезоне — нужны, чтобы
// список очных встреч не оставался пустым, пока команды не сыграли в текущем.
const fetchNhlPairGames = async (abbrev, opponentId, season) => {
  if (!abbrev || !opponentId || !season) return [];

  const data = await requestNhl(`${NHL_CLUB_SCHEDULE_URL}/${abbrev}/${season}`);

  return (data?.games ?? [])
    .filter(
      (game) =>
        game.homeTeam?.id === opponentId || game.awayTeam?.id === opponentId,
    )
    .map((game) => ({ ...game, h2hSeason: formatSeason(season) }));
};

// Последние завершённые матчи команды: /club-schedule-season/{abbrev}/now.
// Текущий матч исключаем — его результат и так виден в шапке Match Center.
const fetchNhlForm = async (abbrev, teamId, gameId) => {
  if (!abbrev) return [];

  const data = await requestNhl(`${NHL_CLUB_SCHEDULE_URL}/${abbrev}/now`);

  return (data?.games ?? [])
    .filter((game) => String(game.id) !== String(gameId))
    .filter(
      (game) =>
        (game.gameState === "OFF" || game.gameState === "FINAL") &&
        typeof game.homeTeam?.score === "number" &&
        typeof game.awayTeam?.score === "number",
    )
    .sort((a, b) => String(b.gameDate).localeCompare(String(a.gameDate)))
    .slice(0, 5)
    .map((game) => {
      const isHome = game.homeTeam.id === teamId;
      const own = isHome ? game.homeTeam.score : game.awayTeam.score;
      const opponentScore = isHome
        ? game.awayTeam.score
        : game.homeTeam.score;
      const opponent = isHome ? game.awayTeam : game.homeTeam;

      return {
        result: own > opponentScore ? "W" : "L",
        opponent: opponent?.abbrev ?? "",
        opponentLogo: nhlLogoUrl(opponent),
        score: `${own}:${opponentScore}`,
        venue: isHome ? "home" : "away",
        date: game.gameDate ?? null,
        note:
          game.gameOutcome?.lastPeriodType === "OT"
            ? "ОТ"
            : game.gameOutcome?.lastPeriodType === "SO"
              ? "БУ"
              : null,
      };
    });
};

// Сезон NHL приходит как 20262027 — превращаем в «2026/27».
const formatSeason = (season) => {
  const text = String(season ?? "");
  if (!/^\d{8}$/.test(text)) return text;
  return `${text.slice(0, 4)}/${text.slice(6)}`;
};

// Id прошлого сезона: 20262027 → 20252026 (в формате NHL это «год начала» +
// «год окончания», поэтому уменьшаем обе половины, а не всё число целиком).
const previousSeasonId = (season) => {
  const text = String(season ?? "");
  if (!/^\d{8}$/.test(text)) return null;

  const start = Number(text.slice(0, 4)) - 1;
  return `${start}${start + 1}`;
};
// Публичный вход Match Center для NHL.
export const getNhlMatchDetails = async (gameId) => {
  const [landing, rightRail, boxscore] = await Promise.all([
    requestNhl(`${NHL_GAMECENTER_URL}/${gameId}/landing`),
    requestNhl(`${NHL_GAMECENTER_URL}/${gameId}/right-rail`),
    requestNhl(`${NHL_GAMECENTER_URL}/${gameId}/boxscore`),
  ]);

  const homeTeam = landing.homeTeam ?? boxscore.homeTeam ?? {};
  const awayTeam = landing.awayTeam ?? boxscore.awayTeam ?? {};
  const homeAbbrev = homeTeam.abbrev ?? "";
  const awayAbbrev = awayTeam.abbrev ?? "";

  // Форма и матчи прошлого сезона — по запросу на команду. Сбой расписания не
  // должен ломать остальные разделы, поэтому ошибки здесь глушим.
  const previousSeason = previousSeasonId(landing.season);

  const [homeForm, awayForm, previousMeetings] = await Promise.all([
    fetchNhlForm(homeAbbrev, homeTeam.id, gameId).catch(() => []),
    fetchNhlForm(awayAbbrev, awayTeam.id, gameId).catch(() => []),
    fetchNhlPairGames(homeAbbrev, awayTeam.id, previousSeason).catch(() => []),
  ]);

  const gameInfo = rightRail.gameInfo ?? {};
  const homeCoach = localized(gameInfo.homeTeam?.headCoach);
  const awayCoach = localized(gameInfo.awayTeam?.headCoach);

  return {
    provider: "NHL",
    // Логотип турнира для шапки Match Center.
    leagueLogo: NHL_LEAGUE_LOGO,
    homeTeam: teamName(homeTeam),
    awayTeam: teamName(awayTeam),
    homeTeamId: toNhlTeamId(homeAbbrev),
    awayTeamId: toNhlTeamId(awayAbbrev),
    // Логотипы для шапки Match Center: landing/boxscore отдают их вместе с
    // командой, а если поля нет — картинка собирается по коду клуба.
    homeTeamLogo: nhlLogoUrl(homeTeam),
    awayTeamLogo: nhlLogoUrl(awayTeam),
    homeScore: boxscore.homeTeam?.score ?? landing.homeTeam?.score ?? 0,
    awayScore: boxscore.awayTeam?.score ?? landing.awayTeam?.score ?? 0,
    status: mapStatus(landing.gameState),
    startTime: landing.startTimeUTC ?? null,
    period: periodLabel(landing.periodDescriptor),
    info: {
      venue: localized(landing.venue),
      location: localized(landing.venueLocation),
      date: landing.gameDate ?? null,
      season: formatSeason(landing.season),
      stage: landing.gameType === 3 ? "Плей-офф" : "Регулярный чемпионат",
      coaches: [
        homeCoach ? `Хозяева: ${homeCoach}` : "",
        awayCoach ? `Гости: ${awayCoach}` : "",
      ].filter(Boolean),
      referees: (gameInfo.referees ?? [])
        .map((referee) => localized(referee.fullName))
        .filter(Boolean),
      linesmen: (gameInfo.linesmen ?? [])
        .map((linesman) => localized(linesman.fullName))
        .filter(Boolean),
    },
    timeline: buildNhlTimeline(landing.summary, homeAbbrev),
    stats: (rightRail.teamGameStats ?? []).map((stat) => ({
      label: NHL_STAT_LABELS[stat.category] ?? stat.category,
      home: formatNhlStat(stat.category, stat.homeValue),
      away: formatNhlStat(stat.category, stat.awayValue),
      homeNum: statNumber(stat.homeValue),
      awayNum: statNumber(stat.awayValue),
    })),
    lineups: {
      home: toNhlLineup(boxscore.playerByGameStats?.homeTeam, homeTeam),
      away: toNhlLineup(boxscore.playerByGameStats?.awayTeam, awayTeam),
    },
    h2h: toNhlH2h([...(rightRail.seasonSeries ?? []), ...previousMeetings], {
      gameId,
      homeId: homeTeam.id,
      awayId: awayTeam.id,
    }),
    form: { home: homeForm, away: awayForm },
    unsupported: [],
  };
};

// ---------------------------------------------------------------------------
// Профиль команды — результаты, календарь, состав
// ---------------------------------------------------------------------------
//
// Источники (api-web.nhle.com, без ключа):
//   /roster/{abbrev}/current           — заявка: forwards / defensemen / goalies;
//   /club-schedule-season/{abbrev}/now — сезон целиком: результаты и календарь.
//
// id команды (nhl-<abbrev>) — трёхбуквенный код клуба.

const NHL_ROSTER_URL = "https://api-web.nhle.com/v1/roster";

const NHL_SQUAD_GROUPS = [
  { key: "forwards", title: "Нападающие" },
  { key: "defensemen", title: "Защитники" },
  { key: "goalies", title: "Вратари" },
];

// API отдаёт только дату рождения — возраст считаем сами.
const ageFromBirthDate = (value) => {
  const birth = new Date(String(value ?? ""));
  if (Number.isNaN(birth.getTime())) return null;

  const year = 365.25 * 24 * 60 * 60 * 1000;
  return Math.max(0, Math.floor((Date.now() - birth.getTime()) / year));
};

const toNhlSquad = (roster) =>
  NHL_SQUAD_GROUPS.map(({ key, title }) => ({
    title,
    players: (roster?.[key] ?? [])
      .map((player) => ({
        number: player.sweaterNumber ?? null,
        name: playerLabel(player),
        position: player.positionCode ?? "",
        country: player.birthCountry ?? "",
        age: ageFromBirthDate(player.birthDate),
        image: player.headshot ?? null,
      }))
      .sort((a, b) => (a.number ?? 99) - (b.number ?? 99)),
  })).filter((group) => group.players.length > 0);

const NHL_GAME_TYPES = {
  1: "Предсезонный матч",
  2: "Регулярный чемпионат",
  3: "Плей-офф",
};

// Строка списка матчей клуба: results = true — сыгранный матч со счётом,
// false — матч календаря.
const toNhlTeamMatch = (game, teamId, { results }) => {
  const isHome = game.homeTeam?.id === teamId;
  const opponent = isHome ? game.awayTeam : game.homeTeam;
  const hasScore =
    typeof game.homeTeam?.score === "number" &&
    typeof game.awayTeam?.score === "number";
  const own = hasScore ? (isHome ? game.homeTeam.score : game.awayTeam.score) : null;
  const opponentScore = hasScore
    ? isHome
      ? game.awayTeam.score
      : game.homeTeam.score
    : null;

  return {
    matchId: game.id ? `nhl-${game.id}` : null,
    date: game.gameDate ?? null,
    competition: NHL_GAME_TYPES[game.gameType] ?? "NHL",
    opponent: teamName(opponent),
    opponentId: toNhlTeamId(opponent?.abbrev),
    opponentLogo: nhlLogoUrl(opponent),
    venue: isHome ? "home" : "away",
    startTime: game.startTimeUTC ?? null,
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
    note:
      game.gameOutcome?.lastPeriodType === "OT"
        ? "ОТ"
        : game.gameOutcome?.lastPeriodType === "SO"
          ? "БУ"
          : null,
  };
};

// Публичный вход профиля команды для NHL.
export const getNhlTeamProfile = async (abbrev) => {
  const code = String(abbrev ?? "").toUpperCase();
  const name = NHL_TEAM_NAMES[code];

  if (!name) {
    throw Object.assign(new Error(`Клуб NHL ${abbrev} не найден.`), {
      providerStatus: 404,
    });
  }

  // Заявка и расписание независимы: падение одного не должно гасить второе.
  const [roster, schedule] = await Promise.all([
    requestNhl(`${NHL_ROSTER_URL}/${code}/current`).catch(() => null),
    requestNhl(`${NHL_CLUB_SCHEDULE_URL}/${code}/now`).catch(() => null),
  ]);

  const games = (schedule?.games ?? []).filter(
    (game) => game.homeTeam?.id && game.awayTeam?.id,
  );

  // Свой клуб в расписании бывает то хозяином, то гостем — id и логотип
  // берём из первого найденного матча.
  const club =
    games.find((game) => game.homeTeam.abbrev === code)?.homeTeam ??
    games.find((game) => game.awayTeam.abbrev === code)?.awayTeam ??
    null;

  const played = games
    .filter(
      (game) =>
        mapStatus(game.gameState) === "FINISHED" &&
        typeof game.homeTeam.score === "number" &&
        typeof game.awayTeam.score === "number",
    )
    .sort((a, b) => String(b.gameDate).localeCompare(String(a.gameDate)));

  const results = played
    .slice(0, 5)
    .map((game) => toNhlTeamMatch(game, club?.id ?? null, { results: true }));

  const calendar = games
    .filter((game) => mapStatus(game.gameState) !== "FINISHED")
    .sort((a, b) => String(a.gameDate).localeCompare(String(b.gameDate)))
    .slice(0, 5)
    .map((game) => toNhlTeamMatch(game, club?.id ?? null, { results: false }));

  // Итог сезона считаем по сыгранным матчам: отдельной таблицы у API нет.
  const record = played.reduce(
    (acc, game) => {
      const isHome = game.homeTeam.abbrev === code;
      const own = isHome ? game.homeTeam.score : game.awayTeam.score;
      const other = isHome ? game.awayTeam.score : game.homeTeam.score;

      acc.played += 1;
      acc.goalsFor += own;
      acc.goalsAgainst += other;

      if (own > other) acc.wins += 1;
      else if (game.gameOutcome?.lastPeriodType === "REG") acc.losses += 1;
      else acc.otLosses += 1;

      return acc;
    },
    {
      played: 0,
      wins: 0,
      losses: 0,
      otLosses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
    },
  );

  return {
    provider: "NHL",
    league: "NHL",
    team: {
      name,
      logo: nhlLogoUrl(club ?? { abbrev: code }),
      location: localized(club?.placeName),
      division: "",
      conference: "",
      founded: null,
      venue: localized(games[0]?.venue),
      coach: "",
      record: {
        ...record,
        draws: null,
        // 2 очка за победу, 1 — за поражение в овертайме или по буллитам.
        points: record.wins * 2 + record.otLosses,
      },
    },
    results,
    calendar,
    squad: { groups: toNhlSquad(roster) },
    unsupported: [],
  };
};
