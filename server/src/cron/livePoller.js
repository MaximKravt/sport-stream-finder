import cron from "node-cron";
import webPush from "web-push";
import { getAllMatches } from "../services/matchAggregator.js";
import { db } from "../index.js";
import {
  VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY,
  VAPID_SUBJECT,
} from "../config/vapid.js";

// Ensure VAPID details are configured for the push sender
webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

let lastLiveMatchesCount = 0;

export const startLivePoller = () => {
  // Run every 2 minutes
  cron.schedule("*/2 * * * *", async () => {
    try {
      const matches = await getAllMatches();
      const liveMatches = matches.filter((match) => match.status === "LIVE");

      console.log(`[Live Poller] Found ${liveMatches.length} live matches`);

      await db.read();
      const subscriptions = db.data.subscriptions;

      // Only send notification if there are new live matches
      if (liveMatches.length > lastLiveMatchesCount && subscriptions.length > 0) {
        const newMatches = liveMatches.slice(0, 3); // Send top 3 matches
        const message = newMatches
          .map((m) => `${m.homeTeam} ${m.homeScore}-${m.awayScore} ${m.awayTeam}`)
          .join(", ");

        console.log(`[Live Poller] Sending notifications to ${subscriptions.length} subscribers`);

        const results = await Promise.allSettled(
          subscriptions.map((subscription) =>
            webPush.sendNotification(
              subscription,
              JSON.stringify({
                title: `${liveMatches.length} Live Match${liveMatches.length > 1 ? "es" : ""}`,
                body: message,
              })
            )
          )
        );

        // Remove failed subscriptions
        const failedIndexes = [];
        results.forEach((result, index) => {
          if (result.status === "rejected") {
            console.error(`[Live Poller] Failed to send to subscription ${index}:`, result.reason);
            failedIndexes.push(index);
          }
        });

        if (failedIndexes.length > 0) {
          failedIndexes.reverse().forEach((index) => {
            db.data.subscriptions.splice(index, 1);
          });
          await db.write();
          console.log(`[Live Poller] Removed ${failedIndexes.length} failed subscriptions`);
        }
      }

      lastLiveMatchesCount = liveMatches.length;
    } catch (error) {
      console.error("[Live Poller] Error:", error);
    }
  });

  console.log("[Live Poller] Started - checking every 2 minutes");
};
