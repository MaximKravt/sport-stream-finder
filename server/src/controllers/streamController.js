import express from "express";
import { db } from "../index.js";
import { resolveStreams } from "../services/streamResolver.js";

const router = express.Router();

router.get("/", async (req, res) => {
  await db.read();
  res.json(db.data.streams);
});

// Stream lookup for one event: it takes the match from the client (which already
// has it) so the aggregators are never asked for the whole schedule on our
// side. Must stay above "/:matchId", otherwise the literal path would be read
// as a match id.
router.get("/resolve", async (req, res) => {
  const { matchId, sport, home, away, start, homeCode, awayCode } = req.query;

  if (!matchId || !sport || !home || !away) {
    return res.status(400).json({ error: "matchId, sport, home and away are required" });
  }

  try {
    const result = await resolveStreams({
      id: matchId,
      sport,
      homeTeam: home,
      awayTeam: away,
      startTime: start ?? null,
      homeTeamCode: homeCode || null,
      awayTeamCode: awayCode || null,
    });

    res.json({ matchId, ...result });
  } catch (error) {
    console.error("[streams] resolve failed:", error.message);
    res.status(502).json({ error: "Stream lookup failed" });
  }
});

router.get("/:matchId", async (req, res) => {
  const { matchId } = req.params;
  await db.read();
  const matchStreams = db.data.streams.filter((s) => s.matchId === matchId);
  res.json(matchStreams);
});

export default router;
