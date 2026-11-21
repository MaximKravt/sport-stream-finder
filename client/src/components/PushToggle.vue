<template>
  <div>
    <button
      @click="togglePush"
      :disabled="loading"
      :class="[
        'flex items-center space-x-2 px-4 py-2 rounded-lg font-medium transition-all duration-200',
        isSubscribed
          ? 'bg-live-green/20 text-live-green hover:bg-live-green/30'
          : 'bg-gray-700 text-gray-300 hover:bg-gray-600',
        loading && 'opacity-50 cursor-not-allowed',
      ]"
      :title="isSubscribed ? 'Отключить уведомления' : 'Включить уведомления'"
    >
      <Bell :class="['w-5 h-5', isSubscribed && 'fill-current']" />
      <span class="text-sm hidden md:inline">
        {{ isSubscribed ? "Уведомления включены" : "Включить уведомления" }}
      </span>
    </button>

    <!-- Error Toast -->
    <div
      v-if="error"
      class="fixed bottom-4 right-4 bg-red-900 border border-red-500 text-white px-4 py-3 rounded-lg shadow-lg z-50 max-w-sm"
    >
      <div class="flex items-start space-x-3">
        <AlertCircle class="w-5 h-5 flex-shrink-0 mt-0.5" />
        <div>
          <p class="font-medium">Ошибка</p>
          <p class="text-sm text-red-200">{{ error }}</p>
        </div>
        <button @click="error = null" class="ml-auto">
          <X class="w-5 h-5" />
        </button>
      </div>
    </div>

    <!-- Success Toast -->
    <div
      v-if="success"
      class="fixed bottom-4 right-4 bg-green-900 border border-green-500 text-white px-4 py-3 rounded-lg shadow-lg z-50 max-w-sm"
    >
      <div class="flex items-start space-x-3">
        <CheckCircle class="w-5 h-5 flex-shrink-0 mt-0.5" />
        <div>
          <p class="font-medium">Успешно</p>
          <p class="text-sm text-green-200">{{ success }}</p>
        </div>
        <button @click="success = null" class="ml-auto">
          <X class="w-5 h-5" />
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from "vue";
import { Bell, AlertCircle, CheckCircle, X } from "lucide-vue-next";
import { subscribeToPush, unsubscribeFromPush, checkPushSubscription } from "../utils/pushSubscriber";

const isSubscribed = ref(false);
const loading = ref(false);
const error = ref(null);
const success = ref(null);

const checkSubscription = async () => {
  try {
    isSubscribed.value = await checkPushSubscription();
  } catch (err) {
    console.error("Failed to check subscription:", err);
  }
};

const togglePush = async () => {
  loading.value = true;
  error.value = null;
  success.value = null;

  try {
    if (isSubscribed.value) {
      await unsubscribeFromPush();
      isSubscribed.value = false;
      success.value = "Уведомления отключены";
    } else {
      await subscribeToPush();
      isSubscribed.value = true;
      success.value = "Уведомления включены! Вы будете получать уведомления о live-матчах";
    }

    // Auto-hide success message
    setTimeout(() => {
      success.value = null;
    }, 5000);
  } catch (err) {
    console.error("Push toggle error:", err);
    error.value = err.message || "Не удалось изменить настройки уведомлений";
    
    // Auto-hide error message
    setTimeout(() => {
      error.value = null;
    }, 5000);
  } finally {
    loading.value = false;
  }
};

onMounted(() => {
  checkSubscription();
});
</script>
