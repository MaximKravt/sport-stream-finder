// Ручная проверка подбора трансляций телеканалов:
//   node smoke-streams.mjs [YYYY-MM-DD]
// Без даты берётся текущий день по Москве. Проверяются программа matchtv.ru
// (сетка всех каналов холдинга), сопоставление матча с передачей, телегид
// sport-tv.by и переписывание ссылок HLS-прокси. Сервер для проверки не нужен:
// rewritePlaylist, разбор программы и расписания — чистые функции.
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
import {
  broadcastStart,
  parseSchedule,
  sporttvSource,
} from "./src/services/streamSources/sporttvSource.js";
import {
  findBroadcasts as findSetantaBroadcasts,
  parseProgramme,
  setantaSource,
  splitTitle,
} from "./src/services/streamSources/setantaSource.js";
import { pairingScore } from "./src/services/streamSources/nameMatching.js";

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
const masterUrl = "http://example.com/KHL/index.m3u8";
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
    `/api/hls?url=${encodeURIComponent(new URL("tracks-t1/mono.ts.m3u8", masterUrl).href)}`,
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

console.log("\n=== Sport-TV (sport-tv.by) ===");

const SPORTTV_HOST = "https://sport-tv.by";
const SMOKE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Разметка телегида: время, команды и адрес страницы передачи.
const scheduleFixture = `
<div class="item">
  <a href="/hokkey/khokkey-kkhl-2026-2027-amur-ak-bars/">11:50</a>
  <img src="/upload/resize_cache/iblock/72e/20_16_1/72ee5d88ceed29ae834d0b4af17853db.png" alt="">
  <a href="/hokkey/khokkey-kkhl-2026-2027-amur-ak-bars/">Амур - Ак Барс</a>
</div>
<div class="item">
  <a href="/futbol/futbol-liga-evropy-sanderlend-yagelloniya/">23:00</a>
  <img src="/upload/x.png" alt="">
  <a href="/futbol/futbol-liga-evropy-sanderlend-yagelloniya/">Сандерленд &ndash; Ягеллония</a>
</div>
`;

const fixture = parseSchedule(scheduleFixture);
check(fixture.length === 2, "расписание Sport-TV разбирается построчно");
check(
  fixture[0]?.time === "11:50" && fixture[0]?.title === "Амур - Ак Барс",
  "у передачи есть время и команды",
);
check(fixture[1]?.title === "Сандерленд – Ягеллония", "HTML-сущности в заголовке раскрываются");
check(
  broadcastStart("11:50", new Date("2026-11-26T09:00:00.000Z")).toISOString() ===
    "2026-11-26T08:50:00.000Z",
  "время эфира переводится из Минска (UTC+3) в UTC",
);

// Живой эфир: у идущей передачи на странице лежит подписанная ссылка на HLS,
// у прошедшей и будущей её нет — источник в таком случае молчит.
const scheduleHtml = await fetch(`${SPORTTV_HOST}/hokkey/`, {
  headers: { "User-Agent": SMOKE_UA, Accept: "text/html" },
}).then((response) => response.text());

const liveSchedule = parseSchedule(scheduleHtml);
check(liveSchedule.length >= 10, `расписание дня приходит с сайта (${liveSchedule.length} передач)`);

let liveItem = null;

for (const item of liveSchedule.slice(0, 12)) {
  // Передачи без пары команд (обзоры, санный спорт) матчу не соответствуют.
  if (!/\s+[-–—]\s+/.test(item.title)) continue;

  const page = await fetch(`${SPORTTV_HOST}${item.href}`, {
    headers: { "User-Agent": SMOKE_UA, Accept: "text/html" },
  }).then((response) => response.text());

  if (/file:\s*["']https?:\/\/[^"']+\.m3u8/i.test(page)) {
    liveItem = item;
    break;
  }
}

if (liveItem) {
  const teams = liveItem.title.split(/\s+[-–—]\s+/);
  const found = await sporttvSource.resolve(
    {
      id: "smoke-sporttv",
      sport: "khl",
      homeTeam: teams[0],
      awayTeam: teams.slice(1).join(" - "),
      startTime: broadcastStart(liveItem.time).toISOString(),
    },
    {},
  );

  console.log(`   ${liveItem.time} ${liveItem.title} → ${found[0]?.url.slice(0, 64) ?? "—"}…`);
  check(found.length === 1, "у идущей передачи источник находит поток");
  check(Boolean(found[0]?.url.includes(".m3u8")), "поток отдаётся как HLS");
  check(found[0]?.confirmed === true, "поток помечен подтверждённым (страница этого матча)");
} else {
  console.log("   идущих эфиров сейчас нет — проверка потока пропущена");
}

console.log("\n=== Setanta (hqtv.su) ===");

// Разметка канала: передача — `data-start-timestamp` (метка Unix) и название в
// `<span itemprop="name">`, прямая трансляция помечена символом «⋗».
const setantaFixture = `
<div class="day-program" data-day="2026-11-29">
  <div class="program-item past" data-start-timestamp="1795957200" data-stop-timestamp="1795964400">
    <h3><time itemprop="startDate" datetime="2026-11-29T16:00:00+03:00">16:00</time> &#150;
      <span itemprop="name">Футбол. Англия. Премьер-лига. Эвертон &ndash; Ливерпуль</span></h3>
  </div>
  <div class="program-item future" data-start-timestamp="1795971600" data-stop-timestamp="1795978800">
    <h3><time itemprop="startDate" datetime="2026-11-29T20:00:00+03:00">20:00</time> &#150;
      <span itemprop="name">Футбол. Испания. <span class="live">⋗</span> Барселона – Вильярреал</span></h3>
  </div>
</div>
`;

const parsedProgramme = parseProgramme(setantaFixture);
check(parsedProgramme.length === 2, "сетка канала разбирается построчно");
check(
  parsedProgramme[0]?.startAt === "2026-11-29T13:00:00.000Z",
  "начало передачи переводится из метки Unix в ISO",
);
check(
  parsedProgramme[0]?.title === "Футбол. Англия. Премьер-лига. Эвертон – Ливерпуль",
  "HTML-сущности в названии раскрываются",
);
check(
  parsedProgramme[0]?.live === false && parsedProgramme[1]?.live === true,
  "метка «⋗» отличает прямой эфир от повтора",
);
check(
  parsedProgramme[1]?.title === "Футбол. Испания. Барселона – Вильярреал",
  "метка эфира не мешает названию передачи",
);
check(
  splitTitle(parsedProgramme[0].title)?.away === "Ливерпуль",
  "из названия выделяется пара команд",
);
check(
  splitTitle("Теннис. ATP. Итоговый турнир в Турине, Италия. Финал") === null,
  "передача без пары команд пары не даёт",
);

// Транслитерация латиницы в кириллицу: клуб из ленты должен находиться по
// названию из русской сетки.
const eplPair = pairingScore("Everton FC", "Liverpool FC", "Эвертон", "Ливерпуль");
check(
  eplPair.score >= 0.9 && eplPair.worst >= 0.85,
  `«Everton – Liverpool» сверяется с «Эвертон – Ливерпуль» (${eplPair.score.toFixed(2)})`,
);

const SETANTA_SLUG = "setantasportshd";
const setantaHtml = await fetch(`http://hqtv.su/${SETANTA_SLUG}`, {
  headers: { "User-Agent": SMOKE_UA, Accept: "text/html", Referer: "http://hqtv.su/" },
}).then((response) => response.text());

const liveProgramme = parseProgramme(setantaHtml);
check(liveProgramme.length >= 40, `сетка канала приходит с сайта (${liveProgramme.length} передач)`);

const footballItems = liveProgramme.filter(
  (item) => item.title.includes("Футбол") && splitTitle(item.title),
);
const livePairs = footballItems.filter((item) => item.live);
const repeatPairs = footballItems.filter((item) => !item.live);

const toMatch = (item) => {
  const teams = splitTitle(item.title);
  return {
    id: "smoke-setanta",
    sport: "football",
    homeTeam: teams.home,
    awayTeam: teams.away,
    startTime: item.startAt,
  };
};

if (livePairs.length) {
  const item = livePairs[0];
  const match = toMatch(item);
  const found = await findSetantaBroadcasts(match, {});
  console.log(`   ${item.startAt} ${item.title}`);
  console.log(`   найдено: ${found.map((entry) => `${entry.slug}(${entry.score})`).join(", ") || "—"}`);

  check(
    found.some((entry) => entry.slug === SETANTA_SLUG),
    "живой эфир канала находит свой матч",
  );

  const streams = await setantaSource.resolve(match, {});

  if (streams.length) {
    console.log(`   поток: ${streams[0].url.slice(0, 56)}…`);
    check(
      streams.every((stream) => stream.url.includes(".m3u8")),
      "поток отдаётся как HLS",
    );
    check(
      streams.every((stream) => stream.confirmed === true),
      "поток помечен подтверждённым (сверен с сеткой)",
    );
    check(
      streams.every((stream) => stream.source === "setanta" && stream.channel),
      "в потоке есть источник и имя канала",
    );
  } else {
    console.log("   зеркало канала сейчас не отвечает — проверка потока пропущена");
  }
} else {
  console.log("   живых передач в сетке нет — проверка сопоставления пропущена");
}

if (repeatPairs.length) {
  const item = repeatPairs[0];
  const found = await findSetantaBroadcasts(toMatch(item), {});
  check(
    found.every((entry) => entry.title !== item.title),
    `повтор не считается эфиром матча («${item.title.slice(0, 40)}…»)`,
  );
}

check(
  (await setantaSource.resolve(
    { id: "smoke-khl", sport: "khl", homeTeam: "Амур", awayTeam: "Ак Барс", startTime: new Date().toISOString() },
    {},
  )).length === 0,
  "для хоккея источник молчит (в сетке Setanta его нет)",
);

console.log(
  `\n${failures.length ? `ПРОВАЛЕНО проверок: ${failures.length}` : "Все проверки пройдены"}`,
);
process.exitCode = failures.length ? 1 : 0;