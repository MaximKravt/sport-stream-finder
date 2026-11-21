import "dotenv/config";
import express from "express";
import cors from "cors";
import { join } from "node:path";
import { Low } from "lowdb";
import { JSONFile } from "lowdb/node";
import streamRouter from "./controllers/streamController.js";
import pushRouter from "./controllers/pushController.js";
import standingsRouter from "./routes/standings.js";
import { getAllMatches } from "./services/matchAggregator.js";
import { startLivePoller } from "./cron/livePoller.js";

const app = express();
const port = 3000;

app.use(cors());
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

app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
});

// Start background polling
startLivePoller();

export { db };
