// Ручная проверка необязательного провайдера Flashscore (не входит в приложение):
//   node smoke-flashscore.mjs                      # лента, десять таблиц, профиль, детали
//   node smoke-flashscore.mjs fs_hA1Zm19f fs_0KQ0t3kf   # свои id команды и матча
// Нужен запущенный сервис-скрапер и FLASHSCORE_SCRAPER_URL в server/.env.
import "dotenv/config";
import { getMatchDetails } from "./src/services/matchDetailsService.js";
import { getStandings } from "./src/services/standingsService.js";
import { getTeamProfile } from "./src/services/teamService.js";
import {
  FLASHSCORE_LEAGUES,
  getFlashscoreMatches,
  isFlashscoreEnabled,
  readScraperUrl,
} from "./src/services/flashscoreService.js";

if (!isFlashscoreEnabled()) {
  console.log(
    "FLASHSCORE_SCRAPER_URL не задан — провайдер Flashscore выключен, проверять нечего.",
  );
  process.exit(0);
}

console.log(`скрапер: ${readScraperUrl()}`);

const matches = await getFlashscoreMatches();
const byLeague = new Map();
for (const match of matches) {
  byLeague.set(match.league, (byLeague.get(match.league) ?? 0) + 1);
}

console.log(`\n=== лента (${matches.length}) ===`);
for (const [league, count] of byLeague) console.log(`  ${league}: ${count}`);
console.log(`  пример: ${JSON.stringify(matches[0] ?? null)}`);

console.log("\n=== таблицы ===");
for (const code of Object.keys(FLASHSCORE_LEAGUES)) {
  try {
    const table = await getStandings("football", code);
    const group = table.groups[0];
    const first = group.rows[0];
    const last = group.rows[group.rows.length - 1];

    console.log(
      `  ${code}: ${table.provider} «${table.leagueName}» сезон=${table.season} строк=${group.rows.length} ` +
        `легенда=${group.legend.map((item) => item.label).join(" / ")}`,
    );
    console.log(
      `      ${first.position} ${first.team} ${first.points}п ${first.teamKey} … ` +
        `${last.position} ${last.team} ${last.points}п | логотипы: ` +
        `${group.rows.filter((row) => row.logo).length}/${group.rows.length}`,
    );
  } catch (error) {
    console.log(`  ${code}: FAILED ${error.status ?? ""} ${error.message}`);
  }
}

const [teamArg, matchArg] = process.argv.slice(2);
const teamId = teamArg ?? matches.find((match) => match.homeTeamId)?.homeTeamId;
const matchId =
  matchArg ?? matches.find((match) => match.status === "FINISHED")?.id;

if (teamId) {
  try {
    const profile = await getTeamProfile(teamId, { force: true });

    console.log(`\n=== команда ${teamId} ===`);
    console.log(
      `  ${profile.provider} | ${profile.team.name} | ${profile.league} | ` +
        `venue="${profile.team.venue}" coach="${profile.team.coach}" ` +
        `logo=${profile.team.logo ? "да" : "нет"}`,
    );
    console.log(
      `  результаты(${profile.results.length}): ${profile.results
        .map(
          (row) =>
            `${row.date} ${row.competition} ${row.result} ${row.opponent} ${row.score}`,
        )
        .join(" | ")}`,
    );
    console.log(
      `  логотипы соперников: результаты ` +
        `${profile.results.filter((row) => row.opponentLogo).length}/${profile.results.length}, ` +
        `календарь ${profile.calendar.filter((row) => row.opponentLogo).length}/${profile.calendar.length}`,
    );
    console.log(
      `  календарь(${profile.calendar.length}): ${profile.calendar
        .map((row) => `${row.date} ${row.venue} ${row.opponent}`)
        .join(" | ")}`,
    );
    console.log(
      `  состав: ${profile.squad.groups
        .map((group) => `${group.title}=${group.players.length}`)
        .join(", ")} | degraded=${JSON.stringify(profile.degraded)}`,
    );
  } catch (error) {
    console.log(`\n=== команда ${teamId} FAILED: ${error.status ?? ""} ${error.message}`);
  }
}

if (matchId) {
  try {
    const details = await getMatchDetails(matchId);

    console.log(`\n=== матч ${matchId} ===`);
    console.log(
      `  ${details.provider} | ${details.league} | ${details.status} ` +
        `${details.homeTeam} ${details.homeScore}-${details.awayScore} ${details.awayTeam} ` +
        `${details.period}`,
    );
    console.log(
      `  логотипы: шапка ${details.homeTeamLogo ? "да" : "нет"}/${details.awayTeamLogo ? "да" : "нет"}, ` +
        `очные ${details.h2h.meetings.filter((row) => row.homeLogo && row.awayLogo).length}/${details.h2h.meetings.length}, ` +
        `форма ${details.form.home.filter((row) => row.opponentLogo).length}/${details.form.home.length} и ` +
        `${details.form.away.filter((row) => row.opponentLogo).length}/${details.form.away.length}`,
    );
    console.log(`  info: ${JSON.stringify(details.info)}`);
    console.log(
      `  таймлайн=${details.timeline.length} статистика=${details.stats.length} ` +
        `очные=${details.h2h.meetings.length} форма=${details.form.home.length}/${details.form.away.length} ` +
        `составы=${details.lineups ? "да" : "нет"}`,
    );
    console.log(
      `  unsupported=${JSON.stringify(details.unsupported)} degraded=${JSON.stringify(details.degraded)}`,
    );
    console.log(`  событие: ${JSON.stringify(details.timeline[0] ?? null)}`);
    console.log(`  статистика: ${JSON.stringify(details.stats[0] ?? null)}`);
  } catch (error) {
    console.log(`\n=== матч ${matchId} FAILED: ${error.status ?? ""} ${error.message}`);
  }
}
