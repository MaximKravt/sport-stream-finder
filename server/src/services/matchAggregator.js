import { getFootballMatches } from "./footballService.js";
import {
  getFlashscoreMatches,
  isFlashscoreEnabled,
} from "./flashscoreService.js";
// Лига Европы и Лига конференций УЕФА: football-data.org их не отдаёт, поэтому
// матчи этих двух турниров приходят из ESPN (espnLeagueService.js).
import { getEspnLeagueMatches } from "./espnLeagueService.js";
import { getKhlMatches } from "./khlService.js";
import { fetchNHLMatches } from "./nhlService.js";

// Футбольная лента: Flashscore — необязательный основной провайдер (флаг
// FLASHSCORE_SCRAPER_URL), football-data.org — основной по умолчанию и резерв
// на случай, когда сервис-скрапер выключен, не отвечает или не отдал ни одного
// матча наших десяти лиг.
const loadFootballMatches = async () => {
  if (!isFlashscoreEnabled()) return getFootballMatches();

  const flashscoreMatches = await getFlashscoreMatches();

  if (flashscoreMatches.length > 0) return flashscoreMatches;

  console.warn(
    "[Football] Flashscore не отдал матчей — лента берётся из football-data.org.",
  );

  return getFootballMatches();
};

export const getAllMatches = async () => {
  // All four sources are real APIs and are fetched in parallel
  const [footballMatches, espnLeagueMatches, nhlMatches, khlMatches] =
    await Promise.all([
      loadFootballMatches(),
      getEspnLeagueMatches(),
      fetchNHLMatches(),
      getKhlMatches(),
    ]);

  return [
    ...footballMatches,
    ...espnLeagueMatches,
    ...nhlMatches,
    ...khlMatches,
  ];
};
