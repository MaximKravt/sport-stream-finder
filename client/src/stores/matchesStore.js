import { defineStore } from "pinia";
import { ref, computed } from "vue";
import axios from "axios";

const API_URL = "http://localhost:3000/api";

export const useMatchesStore = defineStore("matches", () => {
  const matches = ref([]);
  const streams = ref([]);
  const favorites = ref(new Set());
  const loading = ref(false);
  const error = ref(null);

  const liveMatches = computed(() => {
    return matches.value.filter((m) => m.status === "LIVE");
  });

  const finishedMatches = computed(() => {
    return matches.value.filter((m) => m.status === "FINISHED");
  });

  const upcomingMatches = computed(() => {
    return matches.value.filter((m) => m.status === "UPCOMING");
  });

  // silent — фоновый опрос (раз в 30 сек): индикаторы не показываем, а список
  // подменяем только если сервер вернул другие данные. Так обновление проходит
  // незаметно — без спиннеров, мигания и лишней перерисовки карточек.
  const fetchMatches = async ({ silent = false } = {}) => {
    // Индикатор уместен только когда показывать больше нечего (первая загрузка).
    const showIndicator = !silent && matches.value.length === 0;

    if (showIndicator) loading.value = true;
    if (!silent) error.value = null;

    try {
      const response = await axios.get(`${API_URL}/matches`);
      const next = response.data;
      if (JSON.stringify(next) !== JSON.stringify(matches.value)) {
        matches.value = next;
      }
    } catch (err) {
      error.value = err.message;
      console.error("Failed to fetch matches:", err);
    } finally {
      if (showIndicator) loading.value = false;
    }
  };

  const fetchStreams = async () => {
    try {
      const response = await axios.get(`${API_URL}/streams`);
      streams.value = response.data;
    } catch (err) {
      console.error("Failed to fetch streams:", err);
    }
  };

  const getStreamsByMatchId = (matchId) => {
    return streams.value.filter((s) => s.matchId === matchId);
  };

  // Трансляции, которые сервер нашёл сам (LiveBall / Sportcast). Кэшируются по
  // id матча, чтобы открытие плеера не запрашивало их повторно.
  const resolvedStreams = ref({});
  const resolvingStreams = ref(false);

  // Список для плеера: сначала ручные записи из db.json, затем найденные.
  const getStreamsForMatch = (matchId) => [
    ...getStreamsByMatchId(matchId),
    ...(resolvedStreams.value[matchId] ?? []),
  ];

  const resolveStreams = async (match) => {
    if (!match?.id) return [];
    if (match.id in resolvedStreams.value) return resolvedStreams.value[match.id];

    resolvingStreams.value = true;
    try {
      const response = await axios.get(`${API_URL}/streams/resolve`, {
        params: {
          matchId: match.id,
          sport: match.sport,
          home: match.homeTeam,
          away: match.awayTeam,
          start: match.startTime ?? undefined,
          homeCode: match.homeTeamCode ?? undefined,
          awayCode: match.awayTeamCode ?? undefined,
        },
      });

      resolvedStreams.value = {
        ...resolvedStreams.value,
        [match.id]: response.data?.streams ?? [],
      };
    } catch (err) {
      // Ошибку не кэшируем: при следующем открытии плеера попробуем снова.
      console.error("Failed to resolve streams:", err);
      return [];
    } finally {
      resolvingStreams.value = false;
    }

    return resolvedStreams.value[match.id];
  };

  // Матч по id: используется, чтобы выбранный в плеере матч оставался
  // «живым» объектом и реагировал на фоновое обновление статуса (30 сек).
  const getMatchById = (matchId) => {
    return matches.value.find((m) => m.id === matchId) || null;
  };

  const toggleFavorite = (matchId) => {
    if (favorites.value.has(matchId)) {
      favorites.value.delete(matchId);
    } else {
      favorites.value.add(matchId);
    }
    // Save to localStorage
    localStorage.setItem("favorites", JSON.stringify([...favorites.value]));
  };

  const isFavorite = (matchId) => {
    return favorites.value.has(matchId);
  };

  const loadFavorites = () => {
    try {
      const saved = localStorage.getItem("favorites");
      if (saved) {
        favorites.value = new Set(JSON.parse(saved));
      }
    } catch (err) {
      console.error("Failed to load favorites:", err);
    }
  };

  return {
    matches,
    streams,
    favorites,
    loading,
    error,
    liveMatches,
    finishedMatches,
    upcomingMatches,
    fetchMatches,
    fetchStreams,
    getStreamsByMatchId,
    getStreamsForMatch,
    resolveStreams,
    resolvedStreams,
    resolvingStreams,
    getMatchById,
    toggleFavorite,
    isFavorite,
    loadFavorites,
  };
});
