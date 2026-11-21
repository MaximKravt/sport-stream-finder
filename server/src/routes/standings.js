import express from "express";
import {
  FOOTBALL_LEAGUES,
  StandingsError,
  getStandings,
} from "../services/standingsService.js";

const router = express.Router();

// Discovery endpoint: everything this service can serve, so the client (or a
// human with curl) does not have to guess the league codes.
router.get("/", (req, res) => {
  res.json({
    usage: "GET /api/standings/:sport?league=PL",
    sports: [
      {
        sport: "football",
        leagues: Object.entries(FOOTBALL_LEAGUES).map(([code, league]) => ({
          code,
          name: league.name,
          country: league.country,
        })),
      },
      { sport: "nhl", leagues: [{ code: "NHL", name: "National Hockey League" }] },
      {
        sport: "khl",
        leagues: [{ code: "KHL", name: "Континентальная хоккейная лига" }],
      },
    ],
  });
});

// GET /api/standings/:sport?league=:leagueCode
// `league` is only needed for football (PL, PD, SA, BL1, FL1).
router.get("/:sport", async (req, res) => {
  const sport = String(req.params.sport).toLowerCase();
  const league = typeof req.query.league === "string" ? req.query.league : "";

  try {
    const standings = await getStandings(sport, league);
    res.json(standings);
  } catch (error) {
    if (error instanceof StandingsError) {
      console.warn(`[Standings] ${sport} ${league}: ${error.message}`);
      res.status(error.status).json({ error: error.message });
      return;
    }

    console.error("[Standings] Unexpected error:", error.message);
    res.status(500).json({ error: "Не удалось получить турнирную таблицу." });
  }
});

export default router;
