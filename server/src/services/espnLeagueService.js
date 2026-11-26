import "dotenv/config";
import {
  ESPN_STANDINGS_PATH,
  buildLineups,
  buildStats,
  buildTimeline,
  fetchScoreboard,
  fetchSummary,
  isEspnStatsEnabled,
  requestEspn,
  shiftIsoDate,
  teamName,
} from "./espnStatsService.js";
import { footballLeagueLogo } from "./leagueLogos.js";

// ---------------------------------------------------------------------------
// Лига Европы и Лига конференций УЕФА — ESPN (без ключа)
// ---------------------------------------------------------------------------
//
// football-data.org их не отдаёт: бесплатный TIER_ONE-токен покрывает десять
// турниров (PL, PD, SA, BL1, FL1, DED, PPL, BSA, ELC, CL) плюс Евро и ЧМ, а
// запросы к этим турнирам отклоняются (`/v4/competitions/EL` → HTTP 403
// `not part of your plan`, `/v4/competitions/ECL` → 404). ESPN публикует оба
// турнира в том же публичном JSON, что уже используется для статистики и
// составов (espnStatsService.js), поэтому здесь они подключены целиком —
// лента, таблица общего этапа и Match Center:
//
//   GET /apis/site/v2/sports/soccer/{uefa.europa|uefa.europa.conf}/scoreboard?dates=YYYYMMDD
//   GET /apis/site/v2/sports/soccer/all/summary?event={id}
//   GET /apis/v2/sports/soccer/{uefa.europa|uefa.europa.conf}/standings
//
// Проверено на живом расписании 26.11.2026 (18 матчей в каждом турнире) и на
// завершённых матчах 401915534 (Milan — Ferencvaros, UEL) и 401915831
// (AGF — Braga, UECL): те же 28 показателей статистики, составы с формацией,
// события матча, форма из `lastFiveGames`, стадион и зрители в `gameInfo`.
//
// Id матчей идут с префиксами `uel_` / `uecl_` (см. matchDetailsService.js),
// id команд ESPN остаются без префикса профиля: /api/teams работает только с
// football-data.org и Flashscore, поэтому ссылка на профиль клуба у этих матчей
// не показывается, а названия команд остаются текстом.
//
// Источник недокументирован, поэтому сбой любого запроса не роняет ленту: матчи
// просто не попадают в ответ, а разделы Match Center помечаются как недоступные.
// Флаг ESPN_STATS=off выключает турниры вместе с обогащением деталей.

// Коды турниров совпадают с общепринятыми обозначениями football-data.org
// (EL — Europa League, ECL — Conference League), чтобы код лиги в интерфейсе,
// ссылках и документации читался одинаково.
export const ESPN_LEAGUE_COMPETITIONS = {
  EL: {
    code: "EL",
    slug: "uefa.europa",
    prefix: "uel_",
    name: "UEFA Europa League",
    shortName: "Лига Европы",
    country: "Европа",
  },
  ECL: {
    code: "ECL",
    slug: "uefa.europa.conf",
    prefix: "uecl_",
    name: "UEFA Conference League",
    shortName: "Лига конференций",
    country: "Европа",
  },
};

const COMPETITIONS = Object.values(ESPN_LEAGUE_COMPETITIONS);

// Лента обновляется вместе с остальными провайдерами (клиент опрашивает
// /api/matches раз в 30 секунд), поэтому расписание ESPN перечитывается, как
// только запись кэша стала старше минуты — этого достаточно для счёта живого
// матча и при этом не долбит провайдера на каждый опрос.
const FEED_SCOREBOARD_MAX_AGE_MS = 60 * 1000;

// Время начала матча в ленте — как у football-data.org: сегодня и завтра
// (матч в UTC может попасть на соседний календарный день).
const FEED_WINDOW_DAYS = 1;

export const isEspnLeagueEnabled = () => isEspnStatsEnabled();

// Турнир по коду лиги (EL / ECL) — null, если код не наш.
export const espnCompetitionByCode = (leagueCode) => {
  const code = String(leagueCode ?? "").trim().toUpperCase();

  return ESPN_LEAGUE_COMPETITIONS[code] ?? null;
};

export const isEspnLeagueCode = (leagueCode) =>
  Boolean(espnCompetitionByCode(leagueCode));

// ---------------------------------------------------------------------------
// Общие помощники
// ---------------------------------------------------------------------------

const toInt = (value) => {
  const parsed = Number.parseInt(value, 10);

  return Number.isFinite(parsed) ? parsed : 0;
};

// Статус ESPN: `pre` (не начался), `in` (идёт), `post` (завершён). Флаг
// `completed` дублирует состояние, поэтому проверяется вместе с ним.
const normalizeEspnStatus = (type) => {
  const state = String(type?.state ?? "").toLowerCase();

  if (state === "in") return "LIVE";
  if (state === "post" || type?.completed === true) return "FINISHED";

  return "UPCOMING";
};

// У расписания статус лежит в самом событии, у сводки — внутри соревнования.
const statusTypeOf = (payload) =>
  payload?.status?.type ??
  payload?.competitions?.[0]?.status?.type ??
  null;

const logoOf = (team) => team?.logos?.[0]?.href ?? team?.logo ?? null;

const competitorOf = (competitors, homeAway) =>
  competitors.find((item) => item?.homeAway === homeAway) ?? null;

// Счёт приходит и строкой («2»), и объектом с подписью — берём число.
const scoreOf = (competitor) => {
  const raw = competitor?.score;
  const value =
    raw === null || raw === undefined || typeof raw === "object"
      ? raw?.displayValue
      : raw;

  return toInt(value);
};

// Подпись живого матча: ESPN отдаёт «45'», «HT», «90+3'». У предстоящих и
// завершённых матчей та же строка описывает состояние («Scheduled», «FT»),
// поэтому в ленте она показывается только для живых.
const livePeriodLabel = (type) => {
  const label = String(type?.shortDetail ?? "").trim();

  if (!label || label.length > 8 || /scheduled|postponed|cancel/i.test(label)) {
    return "Live";
  }

  return label;
};

// Логотип турнира: ESPN отдаёт свою картинку вместе с событием, запасной
// вариант — leagueLogos.js (см. комментарий там).
const eventLeagueLogo = (event, competition) =>
  event?.leagues?.[0]?.logos?.[0]?.href ?? footballLeagueLogo(competition.code);

// Турнир по шапке сводки: id события ESPN уникален, поэтому сам сервис деталей
// работает без кода лиги, а турнир нужен только для запасного логотипа и
// названия — они есть и в шапке, но если ESPN их не пришлёт, код лиги
// восстанавливается по слагу или названию турнира.
const competitionOfSummary = (summary) => {
  const slug = String(summary?.header?.league?.slug ?? "").trim();
  const name = String(summary?.header?.league?.name ?? "").trim();

  return (
    COMPETITIONS.find((item) => item.slug === slug) ??
    COMPETITIONS.find((item) => item.name === name) ??
    null
  );
};

const leagueNameOf = (event, competition) =>
  event?.leagues?.[0]?.name ?? competition.name;

// ---------------------------------------------------------------------------
// Лента матчей
// ---------------------------------------------------------------------------

// Карточка матча для /api/matches: те же поля, что отдаёт footballService
// (id, турнир с логотипом, команды с логотипами и кодами, счёт, статус, время).
const mapEvent = (event, competition) => {
  const competitors = event?.competitions?.[0]?.competitors ?? [];
  const home = competitorOf(competitors, "home");
  const away = competitorOf(competitors, "away");

  // Без обеих команд событие показывать нечем.
  if (!home?.team || !away?.team) return null;

  const type = statusTypeOf(event);
  const status = normalizeEspnStatus(type);

  return {
    id: `${competition.prefix}${event.id}`,
    sport: "football",
    league: leagueNameOf(event, competition),
    leagueLogo: eventLeagueLogo(event, competition),
    homeTeam: teamName(home) || "Хозяева",
    awayTeam: teamName(away) || "Гости",
    // Трёхбуквенный код ESPN используют сайты трансляций в путях к логотипам.
    homeTeamCode: home.team?.abbreviation ?? null,
    awayTeamCode: away.team?.abbreviation ?? null,
    homeTeamLogo: logoOf(home.team),
    awayTeamLogo: logoOf(away.team),
    // Профиль клуба (/api/teams/:id) есть только у football-data.org и
    // Flashscore, поэтому ссылок на профиль у этих матчей нет.
    homeTeamId: null,
    awayTeamId: null,
    homeScore: scoreOf(home),
    awayScore: scoreOf(away),
    status,
    period: status === "LIVE" ? livePeriodLabel(type) : "",
    startTime: event?.date ?? event?.competitions?.[0]?.date ?? null,
  };
};

// Матчи обоих турниров за окно «сегодня → завтра» (как в footballService).
// Сбой одного запроса не влияет на остальные: fetchScoreboard гасит ошибку и
// отдаёт пустой список.
export const getEspnLeagueMatches = async (forDate) => {
  if (!isEspnLeagueEnabled()) return [];

  const today = forDate
    ? String(forDate).slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const dates = Array.from({ length: FEED_WINDOW_DAYS + 1 }, (_, index) =>
    shiftIsoDate(today, index),
  );

  const perCompetition = await Promise.all(
    COMPETITIONS.map(async (competition) => {
      const boards = await Promise.all(
        dates.map((date) =>
          fetchScoreboard(competition.slug, date, {
            maxAgeMs: FEED_SCOREBOARD_MAX_AGE_MS,
          }),
        ),
      );

      return boards
        .flat()
        .map((event) => mapEvent(event, competition))
        .filter(Boolean);
    }),
  );

  // Матч может попасть в расписание двух дней (перенос, часовой пояс) —
  // в ленте он должен быть один раз.
  const seen = new Set();

  return perCompetition.flat().filter((match) => {
    if (seen.has(match.id)) return false;
    seen.add(match.id);
    return true;
  });
};

// ---------------------------------------------------------------------------
// Match Center — детали матча
// ---------------------------------------------------------------------------

// «2026/27» из строки сезона ESPN («2026-27 UEFA Europa League, League Phase»).
const seasonLabel = (seasonName) => {
  const match = /(\d{4})-(\d{2})/.exec(String(seasonName ?? ""));

  if (match) return `${match[1]}/${match[2]}`;

  return String(seasonName ?? "").trim() || null;
};

// Стадия — хвост строки сезона после запятой: ESPN пишет там «League Phase»,
// «Round of 16», «Quarterfinals». Незнакомая подпись отдаётся как есть, чтобы
// новая стадия турнира не потерялась.
const STAGE_LABELS = {
  "league phase": "Общий этап",
  "group stage": "Групповой этап",
  "knockout round play-offs": "Стыковые матчи",
  "knockout phase play-offs": "Стыковые матчи",
  playoffs: "Плей-офф",
  "round of 32": "1/16 финала",
  "round of 16": "1/8 финала",
  quarterfinals: "1/4 финала",
  semifinals: "1/2 финала",
  "third place": "Матч за 3-е место",
  final: "Финал",
};

const stageLabel = (seasonName) => {
  const stage = String(seasonName ?? "")
    .split(",")
    .slice(1)
    .join(",")
    .trim();

  if (!stage) return "";

  return STAGE_LABELS[stage.toLowerCase()] ?? stage;
};

// Место проведения: ESPN отдаёт арену с городом и страной.
const locationOf = (venue) =>
  [venue?.address?.city, venue?.address?.country].filter(Boolean).join(", ");

// Судьи: у части матчей ESPN отдаёт `gameInfo.officials`. Как и в
// footballService, помощники отделяются от главного арбитра по должности.
const splitOfficials = (summary, competitionSection) => {
  const officials =
    summary?.gameInfo?.officials ?? competitionSection?.officials ?? [];
  const referees = [];
  const linesmen = [];

  for (const official of officials) {
    const name = official?.displayName ?? official?.name ?? "";
    if (!name) continue;

    const position = String(
      official?.position?.name ?? official?.position?.displayName ?? "",
    );

    if (/assistant|linesman/i.test(position)) linesmen.push(name);
    else referees.push(name);
  }

  return { referees, linesmen };
};

// Форма: сводка ESPN отдаёт последние пять матчей каждой команды
// (`lastFiveGames`) — с соперником, счётом, турниром и полем.
const buildForm = (summary, { homeTeamId, awayTeamId }) => {
  const entries = summary?.lastFiveGames ?? [];

  const formOf = (teamId) => {
    const entry =
      entries.find(
        (item) => String(item?.team?.id ?? "") === String(teamId ?? ""),
      ) ?? null;

    return (entry?.events ?? [])
      .map((event) => {
        const isHome = String(event?.homeTeamId ?? "") === String(teamId ?? "");
        const ownScore = toInt(
          isHome ? event?.homeTeamScore : event?.awayTeamScore,
        );
        const opponentScore = toInt(
          isHome ? event?.awayTeamScore : event?.homeTeamScore,
        );
        const raw = String(event?.gameResult ?? "").toUpperCase();
        const result =
          raw === "W" || raw === "L" || raw === "D"
            ? raw
            : ownScore > opponentScore
              ? "W"
              : ownScore === opponentScore
                ? "D"
                : "L";

        return {
          result,
          opponent: event?.opponent?.displayName ?? "",
          opponentLogo: event?.opponent?.logo ?? event?.opponentLogo ?? null,
          score: `${ownScore}:${opponentScore}`,
          venue: event?.atVs === "at" ? "away" : "home",
          date: String(event?.gameDate ?? "").slice(0, 10) || null,
          note: event?.leagueName ?? null,
        };
      })
      .filter((item) => item.opponent);
  };

  return {
    home: formOf(homeTeamId),
    away: formOf(awayTeamId),
  };
};

// Публичный вход Match Center для матчей uel_/uecl_. force не нужен: сводка
// ESPN живого матча кэшируется на 30 секунд (espnStatsService), то есть кнопка
// «Обновить» приходит быстрее, чем данные успевают устареть. На вход приходит
// уже числовой id события: префикс (`uel_` / `uecl_`) отрезает
// matchDetailsService.
export const getEspnLeagueMatchDetails = async (eventId) => {
  const id = String(eventId ?? "").trim();

  if (!/^\d+$/.test(id)) {
    throw Object.assign(new Error(`Некорректный id матча ESPN: ${eventId}`), {
      providerStatus: 400,
    });
  }

  // Флаг ESPN_STATS выключает все данные ESPN, и матчи этих турниров пропадают
  // из ленты вместе с таблицами: детали отвечают понятной ошибкой, а не пустым
  // ответом (запрос мог прийти из устаревшей вкладки клиента).
  if (!isEspnLeagueEnabled()) {
    throw Object.assign(
      new Error("Данные ESPN выключены флагом ESPN_STATS в server/.env"),
      { providerStatus: 503 },
    );
  }

  let summary;

  try {
    summary = await fetchSummary(id, { live: false });
  } catch (error) {
    throw Object.assign(
      new Error(`ESPN не отдал сводку матча ${id}: ${error.message}`),
      { providerStatus: error.response?.status ?? 502 },
    );
  }

  if (!summary) {
    throw Object.assign(new Error(`ESPN не отдал сводку матча ${id}`), {
      providerStatus: 404,
    });
  }

  const competitionSection = summary.header?.competitions?.[0] ?? {};
  const competitors = competitionSection.competitors ?? [];
  const home = competitorOf(competitors, "home");
  const away = competitorOf(competitors, "away");

  if (!home?.team || !away?.team) {
    throw Object.assign(new Error(`ESPN не отдал команды матча ${id}`), {
      providerStatus: 404,
    });
  }

  const competition = competitionOfSummary(summary);
  const type = statusTypeOf(competitionSection) ?? statusTypeOf(summary);
  const status = normalizeEspnStatus(type);
  const venue = summary.gameInfo?.venue ?? competitionSection.venue ?? null;
  const seasonName = summary.header?.season?.name ?? "";
  const { referees, linesmen } = splitOfficials(summary, competitionSection);

  return {
    provider: "ESPN",
    league: summary.header?.league?.name ?? competition?.name ?? "Футбол",
    leagueLogo:
      summary.header?.league?.logos?.[0]?.href ??
      (competition ? footballLeagueLogo(competition.code) : null),
    homeTeam: teamName(home) || "Хозяева",
    awayTeam: teamName(away) || "Гости",
    // Профиль клуба доступен только у football-data.org и Flashscore.
    homeTeamId: null,
    awayTeamId: null,
    homeTeamLogo: logoOf(home.team),
    awayTeamLogo: logoOf(away.team),
    homeScore: scoreOf(home),
    awayScore: scoreOf(away),
    status,
    startTime: competitionSection.date ?? null,
    period: status === "LIVE" ? livePeriodLabel(type) : "",
    info: {
      venue: venue?.fullName ?? "",
      location: locationOf(venue),
      date: String(competitionSection.date ?? "").slice(0, 10) || null,
      season: seasonLabel(seasonName),
      stage: stageLabel(seasonName),
      // Тренеров ESPN в сводке не отдаёт.
      coaches: [],
      referees,
      linesmen,
    },
    timeline: buildTimeline(summary, {
      homeTeamId: home.team?.id,
      awayTeamId: away.team?.id,
      // Событие берётся по id, а не подбирается по названиям, поэтому стороны
      // всегда совпадают с шапкой и перестановка не нужна.
      swapped: false,
    }),
    stats: buildStats(summary),
    lineups: buildLineups(summary, {
      homeTeam: teamName(home),
      awayTeam: teamName(away),
      swapped: false,
    }),
    // Очных встреч в сводке ESPN нет: раздел помечается как недоступный у
    // провайдера, а не как «данных за этот матч нет».
    h2h: null,
    form: buildForm(summary, {
      homeTeamId: home.team?.id,
      awayTeamId: away.team?.id,
    }),
    unsupported: ["h2h"],
  };
};

// ---------------------------------------------------------------------------
// Турнирная таблица общего этапа
// ---------------------------------------------------------------------------

// Зоны общего этапа (36 клубов): топ-8 выходят в 1/8 напрямую, 9–24 играют
// стыковые матчи, 25–36 выбывают. ESPN подписывает зоны сам
// (`note.description`), а эти границы нужны, когда подписи нет.
const LEAGUE_PHASE_ZONES = [
  { from: 1, to: 8, type: "eurocup", label: "1/8 финала" },
  { from: 9, to: 24, type: "playoff", label: "Стыковые матчи" },
  { from: 25, to: 36, type: "relegation", label: "Вылет" },
];

// Подписи ESPN → русские зоны. StandingsTable красит зелёным выход дальше и
// красным вылет, поэтому у каждой зоны есть тип.
const NOTE_ZONES = {
  "qualifies for round of 16": { type: "eurocup", label: "1/8 финала" },
  "knockout phase playoffs - seeded": {
    type: "playoff",
    label: "Стыковые матчи, сеяные",
  },
  "knockout phase playoffs - unseeded": {
    type: "playoff",
    label: "Стыковые матчи, несеяные",
  },
  eliminated: { type: "relegation", label: "Вылет" },
};

// Названия этапов ESPN → русские подписи групп таблицы.
const GROUP_LABELS = {
  "league phase": "Общий этап",
  "group stage": "Групповой этап",
  playoffs: "Плей-офф",
  "knockout round play-offs": "Стыковые матчи",
  "round of 16": "1/8 финала",
  quarterfinals: "1/4 финала",
  semifinals: "1/2 финала",
  final: "Финал",
};

// Число показателя строки таблицы. `displayValue` точнее `value`: ESPN отдаёт
// разницу мячей подписью «+10».
const rowStat = (entry, name) => {
  const stat = (entry?.stats ?? []).find((item) => item?.name === name);
  if (!stat) return 0;

  const raw =
    stat.displayValue === undefined || stat.displayValue === ""
      ? stat.value
      : stat.displayValue;

  return toInt(raw);
};

// Зона строки: сначала подпись провайдера, потом границы общего этапа.
const rowZone = (entry, position, isLeaguePhase) => {
  const description = String(entry?.note?.description ?? "")
    .trim()
    .toLowerCase();

  if (description && NOTE_ZONES[description]) return NOTE_ZONES[description];
  // Незнакомая подпись на стадии плей-офф означает другую сетку — полосу
  // лучше не рисовать, чем показать неверную.
  if (description || !isLeaguePhase) return null;

  return (
    LEAGUE_PHASE_ZONES.find(
      (zone) => position >= zone.from && position <= zone.to,
    ) ?? null
  );
};

// Легенда строится по зонам, которые реально встретились в таблице.
const legendOf = (rows) => {
  const legend = [];

  for (const row of rows) {
    if (!row.zone) continue;
    if (!legend.some((item) => item.label === row.zone.label)) {
      legend.push({ label: row.zone.label, type: row.zone.type });
    }
  }

  return legend;
};

// Ключ группы для клиента: как и в standingsService.js, латиница в нижнем
// регистре («league-phase»).
const slug = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// Публичный вход турнирной таблицы. Формат ответа совпадает с таблицами
// football-data.org и Flashscore (см. standingsService.js), поэтому клиент
// рисует её тем же компонентом StandingsTable.
export const fetchEspnCompetitionStandings = async (leagueCode) => {
  const competition = espnCompetitionByCode(leagueCode);

  if (!competition) {
    throw Object.assign(
      new Error(
        `Неизвестный турнир ESPN: ${leagueCode || "—"}. Доступны: ${Object.keys(
          ESPN_LEAGUE_COMPETITIONS,
        ).join(", ")}.`,
      ),
      { status: 400 },
    );
  }

  // Параметр `season` не передаётся: без него ESPN отдаёт текущий розыгрыш, а с
  // номером года — таблицу того сезона.
  const path = `${ESPN_STANDINGS_PATH}/${competition.slug}/standings`;
  let payload;

  try {
    payload = await requestEspn(path);
  } catch (error) {
    const status = error.response?.status;

    throw Object.assign(
      new Error(
        status === 404
          ? `ESPN не отдал таблицу ${competition.shortName} (${competition.name}).`
          : `ESPN недоступен: ${error.message}`,
      ),
      { status: status === 404 ? 404 : 502 },
    );
  }

  const children = Array.isArray(payload?.children) ? payload.children : [];

  const groups = children
    .map((child, index) => {
      const entries = child?.standings?.entries ?? [];
      const childName = String(child?.name ?? "").trim();
      const isLeaguePhase = /league phase/i.test(childName);

      const rows = entries.map((entry, entryIndex) => {
        const position = rowStat(entry, "rank") || entryIndex + 1;
        const goalsFor = rowStat(entry, "pointsFor");
        const goalsAgainst = rowStat(entry, "pointsAgainst");

        return {
          position,
          team: entry?.team?.displayName ?? entry?.team?.name ?? "—",
          logo: entry?.team?.logos?.[0]?.href ?? null,
          // id команды ESPN, но профиль клуба есть только у football-data.org
          // и Flashscore, поэтому ссылки на профиль в таблице нет.
          teamId: entry?.team?.id ?? null,
          teamKey: null,
          played: rowStat(entry, "gamesPlayed"),
          wins: rowStat(entry, "wins"),
          // У ESPN ничьи называются `ties`.
          draws: rowStat(entry, "ties"),
          losses: rowStat(entry, "losses"),
          goalsFor,
          goalsAgainst,
          goalDifference: goalsFor - goalsAgainst,
          points: rowStat(entry, "points"),
          zone: rowZone(entry, position, isLeaguePhase),
        };
      });

      return {
        id: slug(childName) || `group-${index + 1}`,
        name: GROUP_LABELS[childName.toLowerCase()] ?? (childName || "Таблица"),
        legend: legendOf(rows),
        rows,
      };
    })
    .filter((group) => group.rows.length);

  if (!groups.length) {
    throw Object.assign(
      new Error(
        `ESPN не отдал таблицу ${competition.shortName} (${competition.name}).`,
      ),
      { status: 404 },
    );
  }

  return {
    sport: "football",
    league: competition.code,
    leagueName: payload?.name ?? competition.name,
    country: competition.country,
    logo: footballLeagueLogo(competition.code),
    season: seasonLabel(payload?.season?.displayName),
    source: `https://site.api.espn.com${path}`,
    updatedAt: new Date().toISOString(),
    groups,
  };
};

