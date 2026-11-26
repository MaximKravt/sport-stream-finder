import axios from "axios";
import { codeFromLogo, minutesBetween, pairingScore } from "./nameMatching.js";

// ---------------------------------------------------------------------------
// Sportcast
// ---------------------------------------------------------------------------
// Unlike LiveBall this one exposes a JSON feed (GET /api/events, ~0.5 MB, 250+
// events across football/hockey/basketball/tennis/F1/NFL) with Russian team
// names, an absolute kick-off with the +03:00 offset and the club abbreviation
// inside the logo path — the latter lets NHL games be pinned by code.
//
// Two usable outputs per event:
//   * the VK video behind vkVideoUrl ("/live-<oid>_<vid>") converted into the
//     official https://vk.com/video_ext.php embed, which is iframe-friendly;
//   * the event page itself as a plain link, because sportcast answers with
//     "X-Frame-Options: DENY" and cannot be framed.
// Their own embed.new.video player is intentionally not used: it validates the
// Referer header and answers 403 to any other origin.
//
// VK — соцсеть, а соцсети в приложении больше не источники трансляций (эфир
// легко закрывают или прячут за «ссылкой в чате»), поэтому по умолчанию
// отдаётся только страница события. Вернуть VK-плеер можно переменной
// STREAM_SPORTCAST_VK=1 — см. README, «Автоматический поиск трансляций».

const HOST = "https://sportcast.online";
const EVENTS_URL = `${HOST}/api/events`;

// VK-embed включается только явно: по умолчанию Sportcast даёт ссылку на событие.
const vkEnabled = () => process.env.STREAM_SPORTCAST_VK === "1";

// Our sport ids against sportcast ones.
const SPORTS = {
  football: "football",
  nhl: "hockey",
};

const CACHE_TTL_MS = 3 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15000;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const cache = new Map();

const readCache = (key) => {
  const entry = cache.get(key);

  if (!entry) return null;

  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }

  return entry.value;
};

const writeCache = (key, value) => {
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
};

const fetchEvents = async () => {
  const cached = readCache(EVENTS_URL);
  if (cached) return cached;

  const response = await axios.get(EVENTS_URL, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
  });

  const events = Array.isArray(response.data) ? response.data : [];

  return writeCache(EVENTS_URL, events);
};

// "https://vksport.vkvideo.ru/live-214218677_456253553" → VK's embed endpoint.
const toVkEmbed = (vkVideoUrl) => {
  const match = String(vkVideoUrl ?? "").match(/\/(?:live|video)(-?\d+)_(\d+)/);
  return match ? `https://vk.com/video_ext.php?oid=${match[1]}&id=${match[2]}` : null;
};

const eventPage = (event) => `${HOST}/event/${event.id}`;

const toStreams = (event) => {
  const streams = [];
  const names = `${event.homeTeam?.name ?? ""} – ${event.awayTeam?.name ?? ""}`.trim();
  const vk = vkEnabled() ? toVkEmbed(event.vkVideoUrl) : null;

  if (vk) {
    streams.push({
      id: `sportcast:vk:${event.id}`,
      url: vk,
      title: `Sportcast (VK) · ${names}`,
      kind: "embed",
      source: "sportcast",
      sourceUrl: eventPage(event),
      match: event.matchScore ?? null,
    });
  }

  streams.push({
    id: `sportcast:page:${event.id}`,
    url: eventPage(event),
    title: `Sportcast · ${names}`,
    kind: "link",
    source: "sportcast",
    sourceUrl: eventPage(event),
    match: event.matchScore ?? null,
  });

  return streams;
};

export const sportcastSource = {
  id: "sportcast",
  label: "Sportcast",
  supports: (sport) => Boolean(SPORTS[sport]),

  async resolve(match, { windowMinutes, minScore, alias }) {
    const sport = SPORTS[match.sport];
    if (!sport) return [];

    const events = (await fetchEvents()).filter((event) => event.sport === sport);

    if (alias) {
      const id = String(alias).match(/\/event\/([a-z0-9_]+)/i)?.[1] ?? String(alias);
      const forced = events.find((event) => event.id === id);
      if (forced) return toStreams(forced);
    }

    const candidates = events.filter(
      (event) => minutesBetween(event.datetime, match.startTime) <= windowMinutes,
    );

    let best = null;

    for (const event of candidates) {
      const { score, worst } = pairingScore(
        match.homeTeam,
        match.awayTeam,
        event.homeTeam?.name,
        event.awayTeam?.name,
        match.homeTeamCode,
        match.awayTeamCode,
        codeFromLogo(event.homeTeam?.logo),
        codeFromLogo(event.awayTeam?.logo),
      );

      // Both clubs have to look right: a single accidental hit is not enough.
      if (score >= minScore && worst >= minScore && (!best || score > best.score)) {
        best = { ...event, matchScore: Number(score.toFixed(3)) };
      }
    }

    return best ? toStreams(best) : [];
  },
};
