import "dotenv/config";
import { getTeamProfile } from "./src/services/teamService.js";

// Ручная проверка профиля команды: node smoke-teams.mjs [khl_36 nhl-TOR fb_57]
const targets = process.argv.slice(2);
const ids = targets.length > 0 ? targets : ["khl_36", "nhl-TOR", "fb_57"];

for (const id of ids) {
  try {
    const profile = await getTeamProfile(id, { force: true });

    console.log(`\n=== ${id} ===`);
    console.log(
      `${profile.provider} | ${profile.team.name} | ${profile.league} | division="${profile.team.division}" conference="${profile.team.conference}"`,
    );
    console.log(
      `venue="${profile.team.venue}" founded=${profile.team.founded ?? "-"} coach="${profile.team.coach}" logo=${profile.team.logo ? "yes" : "no"} location="${profile.team.location}"`,
    );
    console.log(`record=${JSON.stringify(profile.team.record)}`);
    console.log(
      `results(${profile.results.length}): ${profile.results
        .map(
          (row) =>
            `${row.date} ${row.result} ${row.opponent} ${row.score}${row.note ? ` ${row.note}` : ""} [${row.matchId}]`,
        )
        .join(" | ")}`,
    );
    console.log(
      `calendar(${profile.calendar.length}): ${profile.calendar
        .map((row) => `${row.date} ${row.venue} ${row.opponent} [${row.matchId}]`)
        .join(" | ")}`,
    );
    console.log(
      `opponent logos: results ${profile.results.filter((row) => row.opponentLogo).length}/${profile.results.length}, calendar ${profile.calendar.filter((row) => row.opponentLogo).length}/${profile.calendar.length}`,
    );
    console.log(
      `squad: ${profile.squad.groups
        .map((group) => `${group.title}=${group.players.length}`)
        .join(", ")}`,
    );
    console.log(
      `squad sample: ${JSON.stringify(profile.squad.groups[0]?.players?.[0] ?? null)}`,
    );
    console.log(
      `unsupported=${JSON.stringify(profile.unsupported)} degraded=${JSON.stringify(profile.degraded)}`,
    );
  } catch (error) {
    console.error(`\n=== ${id} FAILED: ${error.status ?? ""} ${error.message}`);
  }
}
