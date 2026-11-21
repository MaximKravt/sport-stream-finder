import { getFootballMatches } from "./footballService.js";
import { getKhlMatches } from "./khlService.js";
import { fetchNHLMatches } from "./nhlService.js";

export const getAllMatches = async () => {
  // All three sources are real APIs and are fetched in parallel
  const [footballMatches, nhlMatches, khlMatches] = await Promise.all([
    getFootballMatches(),
    fetchNHLMatches(),
    getKhlMatches(),
  ]);

  return [...footballMatches, ...nhlMatches, ...khlMatches];
};
