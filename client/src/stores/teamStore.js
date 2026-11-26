import { defineStore } from "pinia";
import { ref } from "vue";
import axios from "axios";

const API_URL = "http://localhost:3000/api";

// Профиль команды (результаты, календарь, состав). Сервер кэширует ответ, но
// повторный клик по команде не должен ждать сеть — держим копию и на клиенте.
export const useTeamStore = defineStore("team", () => {
  const profilesById = ref({});
  const loadingId = ref(null);
  const error = ref(null);

  const fetchTeam = async (teamId, { force = false } = {}) => {
    if (!teamId) return null;
    if (!force && profilesById.value[teamId]) return profilesById.value[teamId];

    loadingId.value = teamId;
    error.value = null;

    try {
      const response = await axios.get(`${API_URL}/teams/${teamId}`, {
        params: force ? { force: 1 } : undefined,
      });

      // Те же данные — стор не трогаем: обновление должно быть незаметным и не
      // вызывать лишнюю перерисовку открытого окна профиля.
      if (
        JSON.stringify(response.data) !==
        JSON.stringify(profilesById.value[teamId] ?? null)
      ) {
        profilesById.value = { ...profilesById.value, [teamId]: response.data };
      }

      return response.data;
    } catch (err) {
      // Ошибку не кэшируем: при следующем открытии пробуем снова.
      error.value =
        err.response?.data?.error ?? "Не удалось загрузить профиль команды.";
      console.error("Failed to fetch team profile:", err);
      return null;
    } finally {
      loadingId.value = null;
    }
  };

  const getTeam = (teamId) => profilesById.value[teamId] ?? null;

  const isLoading = (teamId) => loadingId.value === teamId;

  return {
    profilesById,
    loadingId,
    error,
    fetchTeam,
    getTeam,
    isLoading,
  };
});
