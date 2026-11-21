import axios from "axios";

const API_URL = "http://localhost:3000/api";

export const getVapidPublicKey = async () => {
  try {
    const response = await axios.get(`${API_URL}/push/vapid-public-key`);
    return response.data.publicKey;
  } catch (error) {
    console.error("Failed to get VAPID public key:", error);
    throw error;
  }
};

export const subscribeToPush = async () => {
  try {
    // Check if service worker is supported
    if (!("serviceWorker" in navigator)) {
      throw new Error("Service Worker not supported");
    }

    // Check if push is supported
    if (!("PushManager" in window)) {
      throw new Error("Push notifications not supported");
    }

    // Wait for service worker to be ready
    const registration = await navigator.serviceWorker.ready;

    // Get VAPID public key from server
    const vapidPublicKey = await getVapidPublicKey();

    // Convert VAPID key to Uint8Array
    const convertedVapidKey = urlBase64ToUint8Array(vapidPublicKey);

    // Subscribe to push notifications
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: convertedVapidKey,
    });

    // Send subscription to server
    await axios.post(`${API_URL}/push/subscribe`, subscription);

    console.log("Push subscription successful:", subscription);
    return subscription;
  } catch (error) {
    console.error("Failed to subscribe to push notifications:", error);
    throw error;
  }
};

export const unsubscribeFromPush = async () => {
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();

    if (subscription) {
      await subscription.unsubscribe();
      console.log("Push subscription cancelled");
      return true;
    }

    return false;
  } catch (error) {
    console.error("Failed to unsubscribe from push notifications:", error);
    throw error;
  }
};

export const checkPushSubscription = async () => {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      return false;
    }

    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();

    return subscription !== null;
  } catch (error) {
    console.error("Failed to check push subscription:", error);
    return false;
  }
};

// Helper function to convert VAPID key
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/\-/g, "+").replace(/_/g, "/");

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }

  return outputArray;
}
