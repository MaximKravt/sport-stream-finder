// Ручная проверка подбора трансляций телеканалов:
//   node smoke-streams.mjs [YYYY-MM-DD]
// Без даты берётся текущий день по Москве. Проверяются программа matchtv.ru
// (сетка всех каналов холдинга), сопоставление матча с передачей и
// переписывание ссылок HLS-прокси. Сервер для проверки не нужен: rewritePlaylist
// и разбор программы — чистые функции.
import "dotenv/config";
import {
  fetchGuide,
  findBroadcasts,
  moscowParts,
  normalizeTeamName,
} from "./src/services/streamSources/matchtvGuide.js";
import {
  HlsProxyError,
  fetchHls,
  isHlsStreamUrl,
  rewritePlaylist,
} from "./src/services/hlsProxy.js";

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

const argDate = process.argv.slice(2).find((value) => /^\d{4}-\d{2}-\d{2}$/.test(value));
const dateKey = argDate ?? moscowParts(new Date()).dateKey;

const isoFromMoscow = (dayKey, minutes) => {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, 0, minutes - 180)).toISOString();
};

const extractTeams = (title) => {
  const match = /["«]([^"»]+)["»]\s*[-–—]\s*["«]([^"»]+)["»]/.exec(title);
  return match ? { home: match[1].trim(), away: match[2].trim() } : null;
};

console.log(`=== программа matchtv.ru на ${dateKey} ===`);
const guide = await fetchGuide(dateKey);
const aliases = Object.keys(guide);

console.log(
  aliases
    .map((alias) => `${alias}: ${guide[alias].length}`)
    .join(" | "),
);

check(aliases.length >= 9, "в сетке девять каналов холдинга");
check(
  aliases.every((alias) => guide[alias].every((item) => item.title && item.minutes >= 0)),
  "у каждой передачи есть время и название",
);
check(
  aliases.every((alias) =>
    guide[alias].every((item) => item.minutes >= 0 && item.minutes < 24 * 60),
  ),
  "время передач в пределах суток (МСК)",
);

console.log("\n=== сопоставление матча с передачей ===");
const paired = aliases
  .flatMap((alias) => guide[alias].map((item) => ({ alias, ...item })))
  .map((item) => ({ ...item, teams: extractTeams(item.title) }))
  .filter((item) => item.teams);

check(paired.length > 0, "в программе есть передачи с двумя командами");

const sample = paired[0];
if (sample) {
  const found = await findBroadcasts({
    homeTeam: sample.teams.home,
    awayTeam: sample.teams.away,
    startTime: isoFromMoscow(dateKey, sample.minutes),
  });

  console.log(`   передача: [${sample.alias}] ${sample.title}`);
  console.log(`   найдено: ${found.map((item) => `${item.alias}(${item.score})`).join(", ") || "—"}`);

  check(found.length > 0, "матч из сетки находит свой канал");
  check(
    found.some((item) => item.alias === sample.alias),
    "в находках есть канал, где передача идёт",
  );
  check(
    found.every((item) =>
      [sample.teams.home, sample.teams.away].every((team) =>
        normalizeTeamName(item.title).includes(normalizeTeamName(team)),
      ),
    ),
    "все находки содержат обе команды",
  );
}

// Матч, которого в сетке нет: каналы холдинга не должны подставляться.
const absent = await findBroadcasts({
  homeTeam: "Амур",
  awayTeam: "Ак Барс",
  startTime: isoFromMoscow(dateKey, 12 * 60 + 30),
});
console.log(`   Амур — Ак Барс 12:30: ${absent.length ? absent.map((item) => item.alias) : "каналов нет"}`);
check(absent.length === 0, "к чужому матчу каналы холдинга не добавляются");

check(
  normalizeTeamName('«Динамо» (Москва) [6+]') === "динамо",
  "названия нормализуются: кавычки, скобки и рейтинг убраны",
);

console.log("\n=== HLS-прокси ===");
const masterUrl = "http://176.118.197.101/KHL/index.m3u8";
const master = `#EXTM3U
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="und t1",URI="tracks-t1/mono.ts.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=6230000,RESOLUTION=1024x576
tracks-v1a1/mono.ts.m3u8
`;
const rewritten = rewritePlaylist(master, masterUrl);
console.log(rewritten);

check(
  rewritten
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#"))
    .every((line) => line.startsWith("/api/hls?url=")),
  "ссылки на варианты качества переписаны на прокси",
);
check(
  rewritten.includes(
    `/api/hls?url=${encodeURIComponent("http://176.118.197.101/KHL/tracks-t1/mono.ts.m3u8")}`,
  ),
  "URI в #EXT-X-MEDIA разрешён относительно манифеста",
);
check(isHlsStreamUrl(masterUrl), "манифест распознаётся по .m3u8");
check(isHlsStreamUrl("http://host/live?format=m3u8"), "формат m3u8 в параметрах распознаётся");
check(!isHlsStreamUrl("http://host/segment.ts"), "сегмент манифестом не считается");

let privateBlocked = false;
try {
  await fetchHls("http://127.0.0.1:3000/internal.m3u8");
} catch (error) {
  privateBlocked = error instanceof HlsProxyError && error.status === 403;
}
check(privateBlocked, "локальные адреса прокси не отдаёт");

console.log(
  `\n${failures.length ? `ПРОВАЛЕНО проверок: ${failures.length}` : "Все проверки пройдены"}`,
);
process.exitCode = failures.length ? 1 : 0;