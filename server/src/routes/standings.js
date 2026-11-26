import express from "express";
import {
  FOOTBALL_LEAGUES,
  StandingsError,
  getStandings,
} from "../services/standingsService.js";
import {
  KHL_LEAGUE_LOGO,
  NHL_LEAGUE_LOGO,
  footballLeagueLogo,
} from "../services/leagueLogos.js";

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
          // Логотип турнира (см. leagueLogos.js): клиент показывает его в
          // списке лиг и в заголовке таблицы.
          logo: footballLeagueLogo(code),
        })),
      },
      {
        sport: "nhl",
        leagues: [
          {
            code: "NHL",
            name: "National Hockey League",
            logo: NHL_LEAGUE_LOGO,
          },
        ],
      },
      {
        sport: "khl",
        leagues: [
          {
            code: "KHL",
            name: "Континентальная хоккейная лига",
            logo: KHL_LEAGUE_LOGO,
          },
        ],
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
