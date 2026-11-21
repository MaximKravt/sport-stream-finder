import express from "express";
import webPush from "web-push";
import { db } from "../index.js";
import {
  VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY,
  VAPID_SUBJECT,
} from "../config/vapid.js";

const router = express.Router();

webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

router.get("/vapid-public-key", (req, res) => {
  res.json({ publicKey: PUBLIC_VAPID_KEY });
});

router.post("/subscribe", async (req, res) => {
  const subscription = req.body;
  if (!subscription) return res.status(400).json({ error: "Missing subscription" });

  await db.read();
  
  // Check if subscription already exists
  const exists = db.data.subscriptions.some(
    (sub) => sub.endpoint === subscription.endpoint
  );
  
  if (!exists) {
    db.data.subscriptions.push(subscription);
    await db.write();
  }
  
  res.status(201).json({ message: "Subscription saved" });
});

router.post("/send", async (req, res) => {
  const { title, body } = req.body;
  if (!title || !body) return res.status(400).json({ error: "Missing title or body" });

  await db.read();
  const subscriptions = db.data.subscriptions;
  
  const results = await Promise.allSettled(
    subscriptions.map((subscription) =>
      webPush.sendNotification(subscription, JSON.stringify({ title, body }))
    )
  );
  
  // Remove failed subscriptions
  const failedIndexes = [];
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      failedIndexes.push(index);
    }
  });
  
  if (failedIndexes.length > 0) {
    failedIndexes.reverse().forEach((index) => {
      db.data.subscriptions.splice(index, 1);
    });
    await db.write();
  }
  
  res.json({ 
    message: "Notifications sent",
    sent: results.filter(r => r.status === "fulfilled").length,
    failed: failedIndexes.length
  });
});

export default router;
