// Временный smoke-скрипт для проверки Match Center (не входит в приложение).
import { getMatchDetails } from "./src/services/matchDetailsService.js";

const [, , matchId] = process.argv;

const details = await getMatchDetails(matchId);

console.log("=== header ===");
console.log(
  JSON.stringify(
    {
      id: details.id,
      sport: details.sport,
      league: details.league,
      homeTeam: details.homeTeam,
      awayTeam: details.awayTeam,
      homeScore: details.homeScore,
      awayScore: details.awayScore,
      status: details.status,
      period: details.period,
      provider: details.provider,
      unsupported: details.unsupported,
      degraded: details.degraded,
    },
    null,
    1,
  ),
);

console.log("=== info ===");
console.log(JSON.stringify(details.info, null, 1));

console.log("=== logos ===");
console.log(
  JSON.stringify(
    {
      header: { home: details.homeTeamLogo, away: details.awayTeamLogo },
      h2h: `${(details.h2h?.meetings ?? []).filter((row) => row.homeLogo && row.awayLogo).length}/${
        (details.h2h?.meetings ?? []).length
      }`,
      form: {
        home: `${(details.form?.home ?? []).filter((row) => row.opponentLogo).length}/${
          (details.form?.home ?? []).length
        }`,
        away: `${(details.form?.away ?? []).filter((row) => row.opponentLogo).length}/${
          (details.form?.away ?? []).length
        }`,
      },
    },
    null,
    1,
  ),
);

console.log(`=== timeline (${details.timeline?.length ?? 0}) ===`);
console.log(JSON.stringify((details.timeline ?? []).slice(0, 4), null, 1));

console.log(`=== stats (${details.stats?.length ?? 0}) ===`);
console.log(JSON.stringify((details.stats ?? []).slice(0, 4), null, 1));

console.log("=== lineups ===");
console.log(
  JSON.stringify(
    {
      home: details.lineups?.home?.groups?.map(
        (group) => `${group.title}: ${group.players.length}`,
      ),
      away: details.lineups?.away?.groups?.map(
        (group) => `${group.title}: ${group.players.length}`,
      ),
    },
    null,
    1,
  ),
);

console.log("=== h2h ===");
console.log(JSON.stringify(details.h2h, null, 1));

console.log("=== form ===");
console.log(JSON.stringify(details.form, null, 1));