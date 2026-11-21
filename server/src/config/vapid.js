// VAPID keys for Web Push notifications.
// Generated with: npx web-push generate-vapid-keys
// For production, override these with environment variables.
export const VAPID_PUBLIC_KEY =
  process.env.VAPID_PUBLIC_KEY ||
  "BNJa3YIKnOX_9nxXVQ_3aQbZTlHn-5Is9uZOXD4cGceGikexj_4GHWy9_xLv7_Nfo9c486qZpZMa9-UNv0apPk0";

export const VAPID_PRIVATE_KEY =
  process.env.VAPID_PRIVATE_KEY ||
  "mUDvC9T0UyXik8B7T3Qmz7AbBtnMyhl3a4sF5DNv4R4";

export const VAPID_SUBJECT =
  process.env.VAPID_SUBJECT || "mailto:admin@flashscore-app.local";
