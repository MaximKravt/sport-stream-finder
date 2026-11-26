import { getFootballMatchDetails } from "./footballService.js";
import { getFlashscoreMatchDetails } from "./flashscoreService.js";
// Лига Европы и Лига конференций УЕФА — матчи из ESPN (espnLeagueService.js).
import { getEspnLeagueMatchDetails } from "./espnLeagueService.js";
import { getKhlMatchDetails } from "./khlService.js";
import { getNhlMatchDetails } from "./nhlService.js";

// ---------------------------------------------------------------------------
// Match Center — единая точка входа для деталей одного матча
// ---------------------------------------------------------------------------
//
// Клиент присылает id из /api/matches (<sport>-<id провайдера>), а этот сервис
// по префиксу выбирает провайдера, приводит ответ к общему контракту и кэширует
// его. Контракт (все поля, кроме header-блока, могут отсутствовать):
//
//   { id, sport, league, leagueLogo, homeTeam, homeTeamLogo, awayTeam, awayTeamLogo,
//     homeScore, awayScore, status, period, startTime,   // «шапка» матча
//     info:       { venue, location, date, season, stage, referees, linesmen, coaches },
//     timeline:   [{ period, periodLabel, minute, type, side, player, assist, detail, score }],
//     stats:      [{ label, home, away, homeNum, awayNum }],
//     lineups:    { home: { team, groups: [{ title, players: [{ number, name }] }] }, away: {...} },
//     h2h:        { title, summary: { total, homeWins, draws, awayWins, homeGoals, awayGoals },
//                   meetings: [{ date, homeTeam, homeLogo, awayTeam, awayLogo,
//                                homeScore, awayScore, note }] },
//     form:       { home: [{ result, opponent, opponentLogo, score, venue, date, note }],
//                   away: [...] },
//     provider, unsupported: [], degraded: [] }
//
// `*Logo` — абсолютная ссылка на картинку клуба или null, если провайдер её не
// отдаёт: клиент в этом случае рисует кружок с инициалами команды. `leagueLogo`
// устроен так же, но относится к турниру (см. leagueLogos.js).
//
// `unsupported` — раздел, которого у провайдера нет в принципе (бесплатный
// тариф football-data.org не отдаёт события и составы), `degraded` — раздел,
// который провайдер обычно отдаёт, но для этого матча он пуст.

// Сбой провайдера отдаётся клиенту как есть, с русским текстом ошибки.
export class MatchDetailsError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "MatchDetailsError";
    this.status = status;
  }
}

// Кэш: завершённый матч не меняется, живой нужно перечитывать часто.
const FINISHED_TTL_MS = 5 * 60 * 1000;
const ACTIVE_TTL_MS = 30 * 1000;

const cache = new Map();

const PROVIDERS = [
  { prefix: "fb_", sport: "football", load: getFootballMatchDetails },
  // fs_ — матч из необязательного провайдера Flashscore (flashscoreService.js).
  { prefix: "fs_", sport: "football", load: getFlashscoreMatchDetails },
  // uel_ / uecl_ — Лига Европы и Лига конференций УЕФА из ESPN
  // (espnLeagueService.js): football-data.org эти турниры не отдаёт.
  { prefix: "uel_", sport: "football", load: getEspnLeagueMatchDetails },
  { prefix: "uecl_", sport: "football", load: getEspnLeagueMatchDetails },
  { prefix: "nhl-", sport: "nhl", load: getNhlMatchDetails },
  { prefix: "khl_", sport: "khl", load: getKhlMatchDetails },
];

const LEAGUE_BY_SPORT = {
  football: "Футбол",
  nhl: "NHL",
  khl: "КХЛ",
};

// Пустые разделы попадают в `degraded`, но только если провайдер их в принципе
// отдаёт — иначе клиент покажет «недоступно у провайдера» по списку unsupported.
const collectDegraded = (details) => {
  const unsupported = details.unsupported ?? [];
  const degraded = [];

  if (!details.timeline?.length && !unsupported.includes("timeline")) {
    degraded.push("timeline");
  }
  if (!details.stats?.length && !unsupported.includes("stats")) {
    degraded.push("stats");
  }
  if (
    !details.lineups?.home?.groups?.length &&
    !details.lineups?.away?.groups?.length &&
    !unsupported.includes("lineups")
  ) {
    degraded.push("lineups");
  }
  if (
    !details.h2h?.meetings?.length &&
    // Сводная статистика очных встреч тоже считается данными раздела.
    !(details.h2h?.summary?.total > 0) &&
    !unsupported.includes("h2h")
  ) {
    degraded.push("h2h");
  }
  if (
    !details.form?.home?.length &&
    !details.form?.away?.length &&
    !unsupported.includes("form")
  ) {
    degraded.push("form");
  }

  return degraded;
};

const resolveProvider = (matchId) => {
  const id = String(matchId ?? "").trim();
  const provider = PROVIDERS.find((item) => id.startsWith(item.prefix));
  const providerId = provider ? id.slice(provider.prefix.length) : "";

  // id приходит в URL, поэтому пропускаем только безопасные символы.
  if (!provider || !/^[A-Za-z0-9_-]+$/.test(providerId)) {
    throw new MatchDetailsError(
      400,
      "Неизвестный id матча. Ожидается fb_<id>, fs_<id>, uel_<id>, uecl_<id>, nhl-<id> или khl_<id>.",
    );
  }

  return { matchId: id, sport: provider.sport, providerId, load: provider.load };
};

const describeFailure = (error) => {
  // providerStatus выставляет сам сервис, когда провайдер ответил 200 без данных.
  const status = error.response?.status ?? error.providerStatus;

  if (status === 404) {
    return { status: 404, message: "Матч не найден у провайдера." };
  }
  if (status === 429) {
    return {
      status: 503,
      message: "Провайдер ограничил частоту запросов. Попробуйте через минуту.",
    };
  }
  // 503 от самого провайдера приходит с готовым русским текстом: так отвечает
  // провайдер, который для этого матча выключен (например, ESPN по флагу
  // ESPN_STATS) или временно недоступен.
  if (status === 503) {
    return {
      status: 503,
      message: error.message || "Провайдер деталей матча временно недоступен.",
    };
  }
  if (status === 400 || status === 401 || status === 403) {
    return {
      status: 502,
      message: "Провайдер отклонил запрос деталей матча (проверьте токен/тариф).",
    };
  }

  return { status: 502, message: "Провайдер деталей матча недоступен." };
};

// force — для принудительного обновления живого матча с клиента.
export const getMatchDetails = async (matchId, { force = false } = {}) => {
  const { sport, providerId, load } = resolveProvider(matchId);
  const key = String(matchId);
  const cached = cache.get(key);

  if (!force && cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  let details;

  try {
    details = await load(providerId, { force });
  } catch (error) {
    if (error instanceof MatchDetailsError) throw error;

    const { status, message } = describeFailure(error);
    console.warn(
      `[MatchDetails] ${key}: ${message} (${error.response?.status ?? error.message})`,
    );
    throw new MatchDetailsError(status, message);
  }

  const value = {
    id: key,
    sport,
    league: details.league ?? LEAGUE_BY_SPORT[sport] ?? "",
    ...details,
    degraded: collectDegraded(details),
    fetchedAt: new Date().toISOString(),
  };

  const ttl = value.status === "FINISHED" ? FINISHED_TTL_MS : ACTIVE_TTL_MS;
  cache.set(key, { expiresAt: Date.now() + ttl, value });

  return value;
};

// Для тестов и диагностики: сколько матчей сейчас в кэше.
export const getMatchDetailsCacheSize = () => cache.size;