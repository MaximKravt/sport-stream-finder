// Ручная проверка Лиги Европы и Лиги конференций (источник — ESPN):
//   node smoke-uefa.mjs [YYYY-MM-DD] [uel_<id> uecl_<id> ...]
// Без даты берётся текущий день (у турниров игровой день — четверг), без id
// проверяются два завершённых матча ESPN: uel_401915534 (Milan — Ferencvaros)
// и uecl_401915831 (AGF — Braga).
import "dotenv/config";
import { getEspnLeagueMatches } from "./src/services/espnLeagueService.js";
import { getMatchDetails } from "./src/services/matchDetailsService.js";
import { getStandings } from "./src/services/standingsService.js";

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

const args = process.argv.slice(2);
const date = /^\d{4}-\d{2}-\d{2}$/.test(args[0] ?? "") ? args.shift() : undefined;
const ids = args.length ? args : ["uel_401915534", "uecl_401915831"];

console.log("=== лента ESPN-турниров ===");
const matches = await getEspnLeagueMatches(date);
const byLeague = matches.reduce((acc, match) => {
  acc[match.league] = (acc[match.league] ?? 0) + 1;
  return acc;
}, {});

console.log(JSON.stringify(byLeague, null, 1));
console.log(JSON.stringify(matches[0], null, 1));
check(matches.length > 0, "лента вернула матчи");
check(
  matches.every(
    (match) => match.id.startsWith("uel_") || match.id.startsWith("uecl_"),
  ),
  "id матчей с префиксами uel_/uecl_",
);
check(
  matches.every(
    (match) =>
      match.sport === "football" &&
      match.homeTeam &&
      match.awayTeam &&
      match.leagueLogo &&
      match.startTime,
  ),
  "у каждого матча есть команды, логотип турнира и время начала",
);

for (const code of ["EL", "ECL"]) {
  const table = await getStandings("football", code);
  const rows = table.groups.flatMap((group) => group.rows);
  const first = rows[0];
  const last = rows[rows.length - 1];

  console.log(`\n=== таблица ${code}: ${table.leagueName} | сезон ${table.season} ===`);
  console.log(
    `   группа «${table.groups[0]?.name}», строк ${rows.length}, источник ${table.source}`,
  );
  console.log(
    `   ${first?.position} ${first?.team} ${first?.played} ${first?.wins}-${first?.draws}-${first?.losses} ` +
      `${first?.goalsFor}:${first?.goalsAgainst} ${first?.points}п зона «${first?.zone?.label}»`,
  );
  console.log(
    `   ${last?.position} ${last?.team} ${last?.played} ${last?.wins}-${last?.draws}-${last?.losses} ` +
      `${last?.goalsFor}:${last?.goalsAgainst} ${last?.points}п зона «${last?.zone?.label}»`,
  );
  console.log(
    `   легенда: ${table.groups[0]?.legend.map((item) => item.label).join(", ")}`,
  );

  check(rows.length >= 30, `${code}: строк не меньше 30`);
  check(
    rows.every(
      (row) =>
        row.played >= 0 &&
        row.wins >= 0 &&
        row.draws >= 0 &&
        row.losses >= 0 &&
        Number.isFinite(row.points) &&
        row.logo,
    ),
    `${code}: строки заполнены и с логотипами`,
  );
  check(rows.some((row) => row.zone), `${code}: зоны размечены`);
}

for (const id of ids) {
  const details = await getMatchDetails(id, { force: true });
  const lineups = (side) => {
    const entry = details.lineups?.[side];
    if (!entry) return "нет";

    return `${entry.formation ?? "—"} ${entry.groups
      .map((group) => `${group.title}:${group.players.length}`)
      .join("/")}`;
  };

  console.log(
    `\n=== ${id}: ${details.homeTeam} ${details.homeScore}:${details.awayScore} ` +
      `${details.awayTeam} | ${details.status} | ${details.provider} ===`,
  );
  console.log(`   info: ${JSON.stringify(details.info)}`);
  console.log(`   логотипы: ${details.homeTeamLogo ?? "—"} | ${details.awayTeamLogo ?? "—"}`);
  console.log(
    `   показатели ${details.stats.length} | события ${details.timeline.length} | ` +
      `составы home ${lineups("home")} / away ${lineups("away")}`,
  );
  console.log(
    `   форма home ${details.form.home.length} / away ${details.form.away.length} | ` +
      `unsupported ${JSON.stringify(details.unsupported)} | degraded ${JSON.stringify(details.degraded)}`,
  );
  console.log(
    `   первые события: ${details.timeline
      .slice(0, 3)
      .map((item) => `${item.minute} ${item.player} ${item.detail}`)
      .join(" | ")}`,
  );

  check(details.stats.length >= 20, `${id}: статистика не меньше 20 показателей`);
  check(
    details.lineups?.home?.groups?.length > 0 &&
      details.lineups?.away?.groups?.length > 0,
    `${id}: составы обеих команд`,
  );
  check(details.timeline.length > 0, `${id}: ход матча заполнен`);
  check(
    details.form.home.length > 0 && details.form.away.length > 0,
    `${id}: форма обеих команд`,
  );
  check(
    details.homeTeamLogo && details.awayTeamLogo && details.leagueLogo,
    `${id}: логотипы клубов и турнира`,
  );
  check(details.info.venue && details.info.stage, `${id}: стадион и стадия`);
}

console.log(
  `\n${failures.length ? `ПРОВАЛЕНО проверок: ${failures.length}` : "Все проверки пройдены"}`,
);
process.exitCode = failures.length ? 1 : 0;
