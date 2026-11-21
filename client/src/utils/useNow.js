import { ref } from "vue";

// Единый источник «текущего времени» для всего приложения: один общий таймер,
// чтобы карточки матчей и модальное окно плеера не создавали собственные
// setInterval и синхронно пересчитывали окно прямого эфира.
const now = ref(Date.now());

if (typeof window !== "undefined") {
  setInterval(() => {
    now.value = Date.now();
  }, 15000);
}

export const useNow = () => now;
