// ---------------------------------------------------------------------------
// Логотипы турниров
// ---------------------------------------------------------------------------
// У клубов картинка приходит вместе с данными провайдера, а турниры каждый
// провайдер подписывает по-своему (football-data.org отдаёт emblem, Flashscore
// — logo, NHL и КХЛ не отдают вовсе), поэтому здесь собрана одна карта
// «код лиги → картинка». Она же служит запасным вариантом, когда провайдер
// эмблему не прислал: клиент без картинки рисует кружок с инициалами.
//
// Футбольные эмблемы лежат на CDN football-data.org (crests.football-data.org).
// Имена файлов у провайдера не единообразны (PL.png, но laliga.png и c111.png),
// поэтому здесь собраны точные адреса, которые он отдаёт в /v4/competitions:
// это запасной вариант для тех мест, где эмблема не пришла вместе с данными.

const FOOTBALL_CRESTS = "https://crests.football-data.org";

// Лига Европы и Лига конференций приходят из ESPN (espnLeagueService.js):
// football-data.org их не отдаёт вовсе (бесплатный токен открывает только
// десять турниров ленты), поэтому и эмблемы берутся с CDN ESPN.
const ESPN_LEAGUE_LOGOS = "https://a.espncdn.com/i/leaguelogos/soccer/500";

// Коды совпадают с FOOTBALL_LEAGUES (standingsService.js) и
// FLASHSCORE_LEAGUES (flashscoreService.js) — кроме EL и ECL, которых у
// Flashscore-скрапера в списке нет.
const FOOTBALL_CODES = [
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
  "EL",
  "ECL",
];

const CREST_BY_CODE = {
  PL: `${FOOTBALL_CRESTS}/PL.png`,
  PD: `${FOOTBALL_CRESTS}/laliga.png`,
  SA: `${FOOTBALL_CRESTS}/c111.png`,
  BL1: `${FOOTBALL_CRESTS}/BL1.png`,
  FL1: `${FOOTBALL_CRESTS}/FL1.png`,
  DED: `${FOOTBALL_CRESTS}/ED.png`,
  PPL: `${FOOTBALL_CRESTS}/PPL.png`,
  BSA: `${FOOTBALL_CRESTS}/bsa.png`,
  ELC: `${FOOTBALL_CRESTS}/ELC.png`,
  CL: `${FOOTBALL_CRESTS}/CL.png`,
  EL: `${ESPN_LEAGUE_LOGOS}/2310.png`,
  ECL: `${ESPN_LEAGUE_LOGOS}/20296.png`,
};

export const FOOTBALL_LEAGUE_LOGOS = Object.freeze(
  Object.fromEntries(FOOTBALL_CODES.map((code) => [code, CREST_BY_CODE[code] ?? null])),
);

export const NHL_LEAGUE_LOGO =
  "https://assets.nhle.com/logos/nhl/svg/NHL_light.svg";

export const KHL_LEAGUE_LOGO =
  "https://www.khl.ru/local/templates/2025/images/logos/khl_ru.svg";

// Картинка турнира по коду лиги (футбол).
export const footballLeagueLogo = (code) =>
  FOOTBALL_LEAGUE_LOGOS[String(code ?? "").trim().toUpperCase()] ?? null;

// Картинка турнира по виду спорта: используется там, где кода лиги нет.
export const leagueLogoForSport = (sport, code) => {
  if (sport === "nhl") return NHL_LEAGUE_LOGO;
  if (sport === "khl") return KHL_LEAGUE_LOGO;
  if (sport === "football") return footballLeagueLogo(code);
  return null;
};
