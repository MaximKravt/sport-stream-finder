import axios from "axios";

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
      homeTeam: teamName(game.homeTeam),
      awayTeam: teamName(game.awayTeam),
      // Club abbreviations are what the stream sites expose in their logo paths,
      // so passing them through lets the resolver pin an event by code.
      homeTeamCode: game.homeTeam?.abbrev ?? null,
      awayTeamCode: game.awayTeam?.abbrev ?? null,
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
