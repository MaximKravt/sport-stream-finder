import { getFootballTeamProfile } from "./footballService.js";
import { getFlashscoreTeamProfile } from "./flashscoreService.js";
import { getKhlTeamProfile } from "./khlService.js";
import { getNhlTeamProfile } from "./nhlService.js";

// ---------------------------------------------------------------------------
// Профиль команды — единая точка входа для /api/teams/:id
// ---------------------------------------------------------------------------
//
// Клиент присылает id команды из /api/matches, /api/standings или из деталей
// матча (<sport>-<id провайдера>), а этот сервис по префиксу выбирает
// провайдера, приводит ответ к общему контракту и кэширует его:
//
//   { id, sport, provider, league,
//     team:     { name, logo, location, division, conference, founded, venue,
//                 coach, record: { played, wins, draws, losses, points,
//                                  goalsFor, goalsAgainst } },
//     results:  [{ matchId, date, competition, opponent, opponentId, opponentLogo,
//                  venue, startTime, score, ownScore, opponentScore, result, note }],
//     calendar: [{ matchId, date, competition, opponent, opponentId, opponentLogo,
//                  venue, startTime, note }],
//     squad:    { groups: [{ title, players: [{ number, name, position,
//                                               country, age, image }] }] },
//     unsupported: [], degraded: [], fetchedAt }
//
// `unsupported` — раздел, которого у провайдера нет в принципе, `degraded` —
// раздел, который провайдер обычно отдаёт, но для этой команды он пуст.
//
// `logo` / `opponentLogo` — ссылка на картинку клуба или null, если провайдер её
// не отдаёт (клиент тогда рисует кружок с инициалами).

// Сбой провайдера отдаётся клиенту как есть, с русским текстом ошибки.
export class TeamProfileError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "TeamProfileError";
    this.status = status;
  }
}

// Профиль меняется медленно, но футбольный провайдер отдаёт всего 10 запросов
// в минуту, а профиль клуба — это три запроса, поэтому его кэш длиннее.
const CACHE_TTL_MS = 5 * 60 * 1000;
const FOOTBALL_CACHE_TTL_MS = 15 * 60 * 1000;

const cache = new Map();

const PROVIDERS = [
  { prefix: "fb_", sport: "football", load: getFootballTeamProfile },
  // fs_ — команда из необязательного провайдера Flashscore (см.
  // flashscoreService.js): префикс включается вместе с FLASHSCORE_SCRAPER_URL.
  { prefix: "fs_", sport: "football", load: getFlashscoreTeamProfile },
  { prefix: "nhl-", sport: "nhl", load: getNhlTeamProfile },
  { prefix: "khl_", sport: "khl", load: getKhlTeamProfile },
];

const LEAGUE_BY_SPORT = {
  football: "Футбол",
  nhl: "NHL",
  khl: "КХЛ",
};

// Пустые разделы попадают в `degraded`, но только если провайдер их в принципе
// отдаёт — иначе клиент покажет «недоступно у провайдера» по списку unsupported.
const collectDegraded = (profile) => {
  const unsupported = profile.unsupported ?? [];
  const degraded = [];

  if (!profile.results?.length && !unsupported.includes("results")) {
    degraded.push("results");
  }
  if (!profile.calendar?.length && !unsupported.includes("calendar")) {
    degraded.push("calendar");
  }
  if (!profile.squad?.groups?.length && !unsupported.includes("squad")) {
    degraded.push("squad");
  }

  return degraded;
};

const resolveProvider = (teamId) => {
  const id = String(teamId ?? "").trim();
  const provider = PROVIDERS.find((item) => id.startsWith(item.prefix));
  const providerId = provider ? id.slice(provider.prefix.length) : "";

  // id приходит в URL, поэтому пропускаем только безопасные символы.
  if (!provider || !/^[A-Za-z0-9_-]+$/.test(providerId)) {
    throw new TeamProfileError(
      400,
      "Неизвестный id команды. Ожидается fb_<id>, fs_<id>, nhl-<abbrev> или khl_<id>.",
    );
  }

  return { teamId: id, sport: provider.sport, providerId, load: provider.load };
};

const describeFailure = (error) => {
  // providerStatus выставляет сам сервис, когда провайдер ответил 200 без данных.
  const status = error.response?.status ?? error.providerStatus;

  if (status === 404) {
    return { status: 404, message: "Команда не найдена у провайдера." };
  }
  if (status === 429) {
    return {
      status: 503,
      message: "Провайдер ограничил частоту запросов. Попробуйте через минуту.",
    };
  }
  if (status === 400 || status === 401 || status === 403) {
    return {
      status: 502,
      message:
        "Провайдер отклонил запрос профиля команды (проверьте токен/тариф).",
    };
  }

  return { status: 502, message: "Провайдер профиля команды недоступен." };
};

// force — принудительное обновление профиля с клиента (?force=1).
export const getTeamProfile = async (teamId, { force = false } = {}) => {
  const { sport, providerId, load } = resolveProvider(teamId);
  const key = String(teamId);
  const cached = cache.get(key);

  if (!force && cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  let profile;

  try {
    profile = await load(providerId);
  } catch (error) {
    if (error instanceof TeamProfileError) throw error;

    const { status, message } = describeFailure(error);
    console.warn(
      `[TeamProfile] ${key}: ${message} (${error.response?.status ?? error.message})`,
    );
    throw new TeamProfileError(status, message);
  }

  const value = {
    id: key,
    sport,
    league: profile.league ?? LEAGUE_BY_SPORT[sport] ?? "",
    ...profile,
    degraded: collectDegraded(profile),
    fetchedAt: new Date().toISOString(),
  };

  const ttl = sport === "football" ? FOOTBALL_CACHE_TTL_MS : CACHE_TTL_MS;
  cache.set(key, { expiresAt: Date.now() + ttl, value });

  return value;
};

// Для тестов и диагностики: сколько профилей сейчас в кэше.
export const getTeamProfileCacheSize = () => cache.size;
