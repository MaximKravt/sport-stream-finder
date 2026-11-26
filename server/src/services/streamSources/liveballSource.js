import axios from "axios";
import { minutesBetween, pairingScore } from "./nameMatching.js";
import { liveballEmbedUrl } from "../embedProxy.js";

// ---------------------------------------------------------------------------
// LiveBall
// ---------------------------------------------------------------------------
// LiveBall renders its schedule server-side: every fixture is an <a> element
// that carries the kick-off as a UNIX timestamp (data-ts), so time matching is
// exact and only the names need fuzzy comparison. Match pages send neither
// X-Frame-Options nor CSP, which is what makes them embeddable in the player.
//
// Hockey covers both KHL and NHL; football sits on the home page. URLs differ by
// sport too: "/hockey/match/<id>" against a bare "/match/<id>".

const HOST = "https://liveball.sx";

const LISTINGS = {
  khl: "/hockey",
  nhl: "/hockey",
  football: "/",
};

const CACHE_TTL_MS = 3 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 12000;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const cache = new Map();

// The listing is a few hundred kilobytes of HTML, so it is cached per sport:
// several matches open in the same minute still produce a single request.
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

// A fixture block looks like:
//   <a class="lb-fixture" href="/match/1557474" data-st="up" data-ts="1795264200">
//     ...<span class="lb-fixture__home"><span>Манчестер Сити</span><img ...></span>
//     <span class="lb-fixture__score lb-score">– : –</span>
//     <span class="lb-fixture__away"><img ...><span>Фулхэм</span></span>
const FIXTURE_RE =
  /<a class="lb-fixture" href="([^"]+)"[^>]*data-ts="(\d+)"[\s\S]{0,1200}?lb-fixture__home"><span>([^<]*)<\/span>[\s\S]{0,300}?lb-fixture__away">[\s\S]{0,120}?<span>([^<]*)<\/span>/g;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const decodeEntities = (value) =>
  value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (entity, code) => {
    if (code[0] === "#") {
      const hex = code[1].toLowerCase() === "x";
      const parsed = Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(parsed) ? String.fromCodePoint(parsed) : entity;
    }

    return ENTITIES[code.toLowerCase()] ?? entity;
  });

const parseFixtures = (html) => {
  const fixtures = [];

  for (const match of html.matchAll(FIXTURE_RE)) {
    fixtures.push({
      href: match[1],
      startTime: new Date(Number(match[2]) * 1000).toISOString(),
      home: decodeEntities(match[3]).trim(),
      away: decodeEntities(match[4]).trim(),
    });
  }

  return fixtures;
};

const fetchFixtures = async (listing) => {
  const cached = readCache(listing);
  if (cached) return cached;

  const response = await axios.get(`${HOST}${listing}`, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: {
      "User-Agent": BROWSER_UA,
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "ru-RU,ru;q=0.9",
    },
  });

  return writeCache(listing, parseFixtures(String(response.data ?? "")));
};

const toStream = (fixture) => ({
  id: `liveball:${fixture.href}`,
  url: `${HOST}${fixture.href}`,
  // Плеер открывает матч через наш прокси: в кадре виден только сам матч, а не
  // вся страница сайта (см. services/embedProxy.js).
  embedUrl: liveballEmbedUrl(`${HOST}${fixture.href}`),
  title: `LiveBall · ${fixture.home} – ${fixture.away}`,
  kind: "embed",
  source: "liveball",
  sourceUrl: `${HOST}${fixture.href}`,
  match: fixture.score ?? null,
});

export const liveballSource = {
  id: "liveball",
  label: "LiveBall",
  supports: (sport) => Boolean(LISTINGS[sport]),

  async resolve(match, { windowMinutes, minScore, alias }) {
    const listing = LISTINGS[match.sport];
    if (!listing) return [];

    const fixtures = await fetchFixtures(listing);

    // An alias in server/stream-aliases.json pins one exact page and skips the
    // scoring entirely — the escape hatch for names the heuristic cannot read.
    if (alias) {
      const forced = fixtures.find(
        (fixture) => fixture.href === alias || `${HOST}${fixture.href}` === alias,
      );
      if (forced) return [toStream(forced)];
    }

    let best = null;

    for (const fixture of fixtures) {
      if (minutesBetween(fixture.startTime, match.startTime) > windowMinutes) continue;

      const { score, worst } = pairingScore(
        match.homeTeam,
        match.awayTeam,
        fixture.home,
        fixture.away,
        match.homeTeamCode,
        match.awayTeamCode,
      );

      // Both clubs have to look right: a single accidental hit is not enough.
      if (score >= minScore && worst >= minScore && (!best || score > best.score)) {
        best = { ...fixture, score: Number(score.toFixed(3)) };
      }
    }

    return best ? [toStream(best)] : [];
  },
};
