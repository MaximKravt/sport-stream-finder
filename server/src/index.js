import "dotenv/config";
import express from "express";
import cors from "cors";
import { join } from "node:path";
import { Low } from "lowdb";
import { JSONFile } from "lowdb/node";
import streamRouter from "./controllers/streamController.js";
import embedRouter, { assetsRouter } from "./controllers/embedController.js";
import hlsRouter from "./controllers/hlsController.js";
import pushRouter from "./controllers/pushController.js";
import standingsRouter from "./routes/standings.js";
import { getAllMatches } from "./services/matchAggregator.js";
import {
  getMatchDetails,
  MatchDetailsError,
} from "./services/matchDetailsService.js";
import { startLivePoller } from "./cron/livePoller.js";
import { getTeamProfile, TeamProfileError } from "./services/teamService.js";
import { warmUpStreamProviders } from "./services/streamResolver.js";

const app = express();
// Порт по умолчанию — 3000; PORT нужен для локальных проверок, когда 3000 уже
// занят запущенным `npm start`.
const port = Number(process.env.PORT) || 3000;

app.use(cors());
// Прокси плеера LiveBall (страница матча отдаётся с нашего origin) стоит до
// express.json(): тело запросов самой страницы пересылается upstream как есть.
app.use("/api/embed", embedRouter);
// Файлы страницы матча (/public/*, /albert, /favicon.ico) отдаёт она же: внутри
// плеера не остаётся кросс-сайтовых загрузок, которые блокирует браузер.
app.use(assetsRouter);
// HLS-прокси: манифест и сегменты телеканалов отдаются с нашего origin,
// потому что часть зеркал не пускает браузер (Referer/CORS/mixed content).
app.use("/api/hls", hlsRouter);
app.use(express.json());

const file = join(process.cwd(), "db.json");
const adapter = new JSONFile(file);
const defaultData = { streams: [], subscriptions: [] };
const db = new Low(adapter, defaultData);

await db.read();
db.data ||= defaultData;

app.use("/api/streams", streamRouter);
app.use("/api/push", pushRouter);
app.use("/api/standings", standingsRouter);

// Endpoint to get all matches
app.get("/api/matches", async (req, res) => {
  try {
    const matches = await getAllMatches();
    res.json(matches);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch matches" });
  }
});

// Match Center: детали одного матча (id приходит из /api/matches: fb_<id>,
// fs_<id>, uel_<id>, uecl_<id>, nhl-<id>, khl_<id>).
// ?force=1 — обновить живой матч, минуя кэш.
app.get("/api/matches/:id/details", async (req, res) => {
  try {
    const details = await getMatchDetails(req.params.id, {
      force: req.query.force === "1" || req.query.force === "true",
    });
    res.json(details);
  } catch (error) {
    if (error instanceof MatchDetailsError) {
      return res.status(error.status).json({ error: error.message });
    }

    console.error("Failed to fetch match details:", error);
    res.status(500).json({ error: "Не удалось загрузить детали матча." });
  }
});

// Профиль команды: результаты, календарь и состав (id приходит из /api/matches,
// /api/standings или деталей матча: fb_<id>, nhl-<abbrev>, khl_<id>).
// ?force=1 — обновить профиль, минуя кэш.
app.get("/api/teams/:id", async (req, res) => {
  try {
    const profile = await getTeamProfile(req.params.id, {
      force: req.query.force === "1" || req.query.force === "true",
    });
    res.json(profile);
  } catch (error) {
    if (error instanceof TeamProfileError) {
      return res.status(error.status).json({ error: error.message });
    }

    console.error("Failed to fetch team profile:", error);
    res.status(500).json({ error: "Не удалось загрузить профиль команды." });
  }
});

app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
});

// Start background polling
startLivePoller();

// Каталоги провайдеров трансляций (программа передач и плейлист зеркал «Матч ТВ»)
// качаются сразу, а не при первом открытии плеера.
warmUpStreamProviders();

export { db };
