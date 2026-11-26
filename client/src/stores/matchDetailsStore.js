import { defineStore } from "pinia";
import { ref } from "vue";
import axios from "axios";

const API_URL = "http://localhost:3000/api";

// Детали матча для Match Center. Сервер сам кэширует ответ, но повторное
// открытие карточки не должно ждать сеть, поэтому держим копию и на клиенте.
export const useMatchDetailsStore = defineStore("matchDetails", () => {
  const detailsById = ref({});
  const loadingId = ref(null);
  const error = ref(null);

  const fetchDetails = async (matchId, { force = false } = {}) => {
    if (!matchId) return null;
    if (!force && detailsById.value[matchId]) return detailsById.value[matchId];

    loadingId.value = matchId;
    error.value = null;

    try {
      const response = await axios.get(
        `${API_URL}/matches/${matchId}/details`,
        { params: force ? { force: 1 } : undefined },
      );

      // Если сервер вернул те же данные, не трогаем стор: обновление должно
      // быть незаметным и не вызывать лишнюю перерисовку деталей матча.
      if (JSON.stringify(response.data) !== JSON.stringify(detailsById.value[matchId] ?? null)) {
        detailsById.value = { ...detailsById.value, [matchId]: response.data };
      }

      return response.data;
    } catch (err) {
      // Ошибку не кэшируем: при следующем открытии пробуем снова.
      error.value =
        err.response?.data?.error ?? "Не удалось загрузить детали матча.";
      console.error("Failed to fetch match details:", err);
      return null;
    } finally {
      loadingId.value = null;
    }
  };

  const getDetails = (matchId) => detailsById.value[matchId] ?? null;

  const isLoading = (matchId) => loadingId.value === matchId;

  return {
    detailsById,
    loadingId,
    error,
    fetchDetails,
    getDetails,
    isLoading,
  };
});
