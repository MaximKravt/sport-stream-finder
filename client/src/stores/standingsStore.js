import { defineStore } from "pinia";
import { ref, computed } from "vue";
import axios from "axios";

const API_URL = "http://localhost:3000/api";

// Лиги, которые показывает интерфейс. `id` — код лиги на бэкенде
// (server/src/services/standingsService.js), `sport` — сегмент URL
// /api/standings/:sport. Таблицы футбола берутся из football-data.org
// (бесплатный TIER_ONE-токен покрывает все топ-5 лиг), поэтому здесь есть
// и SA / BL1 / FL1.
export const STANDINGS_LEAGUES = [
  { id: "PL", sport: "football", name: "АПЛ", fullName: "Премьер-лига (Англия)" },
  { id: "PD", sport: "football", name: "Ла Лига", fullName: "Ла Лига (Испания)" },
  { id: "SA", sport: "football", name: "Серия A", fullName: "Серия A (Италия)" },
  {
    id: "BL1",
    sport: "football",
    name: "Бундеслига",
    fullName: "Бундеслига (Германия)",
  },
  { id: "FL1", sport: "football", name: "Лига 1", fullName: "Лига 1 (Франция)" },
  { id: "NHL", sport: "nhl", name: "NHL", fullName: "National Hockey League" },
  {
    id: "KHL",
    sport: "khl",
    name: "КХЛ",
    fullName: "Континентальная хоккейная лига",
  },
];

export const useStandingsStore = defineStore("standings", () => {
  const data = ref(null);
  const loading = ref(false);
  const error = ref(null);
  const selected = ref(STANDINGS_LEAGUES[0]);

  const groups = computed(() => data.value?.groups ?? []);
  const leagueName = computed(
    () => data.value?.leagueName ?? selected.value.fullName,
  );
  const country = computed(() => data.value?.country ?? "");
  const season = computed(() => data.value?.season ?? "");

  const fetchStandings = async (league) => {
    const target = league ?? selected.value;
    selected.value = target;

    loading.value = true;
    error.value = null;

    try {
      // `league` нужен только футболу: у хоккея таблица одна на весь турнир.
      const params =
        target.sport === "football" ? { league: target.id } : undefined;
      const response = await axios.get(
        `${API_URL}/standings/${target.sport}`,
        { params },
      );

      data.value = response.data;
    } catch (err) {
      // Сервис отвечает 400/403/502 с готовым русским текстом ошибки.
      data.value = null;
      error.value = err.response?.data?.error || err.message;
      console.error("Failed to fetch standings:", err);
    } finally {
      loading.value = false;
    }
  };

  return {
    data,
    loading,
    error,
    selected,
    groups,
    leagueName,
    country,
    season,
    fetchStandings,
  };
});
