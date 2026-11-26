import { defineStore } from "pinia";
import { ref, computed } from "vue";
import axios from "axios";

const API_URL = "http://localhost:3000/api";

// Лиги, которые показывает интерфейс. `id` — код лиги на бэкенде
// (server/src/services/standingsService.js), `sport` — сегмент URL
// /api/standings/:sport. Таблицы футбола берутся из football-data.org
// (бесплатный TIER_ONE-токен покрывает топ-5 лиг, а также DED / PPL / BSA / ELC
// и Лигу чемпионов), поэтому в списке есть и они. Кубковые Евро/ЧМ не выведены:
// у национальных сборных сейчас нет таблицы (football-data.org отвечает 404).
//
// `logo` — логотип турнира для списка лиг: те же адреса, что отдаёт бэкенд
// (server/src/services/leagueLogos.js). Имена файлов на CDN football-data.org
// не единообразны (PL.png, но laliga.png и c111.png), поэтому они выписаны
// по ответу /v4/competitions; эмблема из ответа провайдера всегда в приоритете.
const FOOTBALL_CRESTS = "https://crests.football-data.org";

export const STANDINGS_LEAGUES = [
  {
    id: "PL",
    sport: "football",
    name: "АПЛ",
    fullName: "Премьер-лига (Англия)",
    logo: `${FOOTBALL_CRESTS}/PL.png`,
  },
  {
    id: "PD",
    sport: "football",
    name: "Ла Лига",
    fullName: "Ла Лига (Испания)",
    logo: `${FOOTBALL_CRESTS}/laliga.png`,
  },
  {
    id: "SA",
    sport: "football",
    name: "Серия A",
    fullName: "Серия A (Италия)",
    logo: `${FOOTBALL_CRESTS}/c111.png`,
  },
  {
    id: "BL1",
    sport: "football",
    name: "Бундеслига",
    fullName: "Бундеслига (Германия)",
    logo: `${FOOTBALL_CRESTS}/BL1.png`,
  },
  {
    id: "FL1",
    sport: "football",
    name: "Лига 1",
    fullName: "Лига 1 (Франция)",
    logo: `${FOOTBALL_CRESTS}/FL1.png`,
  },
  {
    id: "DED",
    sport: "football",
    name: "Эредивизи",
    fullName: "Эредивизи (Нидерланды)",
    logo: `${FOOTBALL_CRESTS}/ED.png`,
  },
  {
    id: "PPL",
    sport: "football",
    name: "Примейра",
    fullName: "Примейра-лига (Португалия)",
    logo: `${FOOTBALL_CRESTS}/PPL.png`,
  },
  {
    id: "BSA",
    sport: "football",
    name: "Бразилия",
    fullName: "Чемпионат Бразилии, Серия A",
    logo: `${FOOTBALL_CRESTS}/bsa.png`,
  },
  {
    id: "ELC",
    sport: "football",
    name: "Чемпионшип",
    fullName: "Чемпионшип (Англия)",
    logo: `${FOOTBALL_CRESTS}/ELC.png`,
  },
  {
    id: "CL",
    sport: "football",
    name: "ЛЧ",
    fullName: "Лига чемпионов УЕФА",
    logo: `${FOOTBALL_CRESTS}/CL.png`,
  },
  // Лига Европы и Лига конференций: football-data.org их не отдаёт, таблицы и
  // матчи приходят из ESPN (server/src/services/espnLeagueService.js), поэтому
  // и логотипы турниров лежат на его CDN.
  {
    id: "EL",
    sport: "football",
    name: "Лига Европы",
    fullName: "Лига Европы УЕФА",
    logo: "https://a.espncdn.com/i/leaguelogos/soccer/500/2310.png",
  },
  {
    id: "ECL",
    sport: "football",
    name: "Лига конференций",
    fullName: "Лига конференций УЕФА",
    logo: "https://a.espncdn.com/i/leaguelogos/soccer/500/20296.png",
  },
  {
    id: "NHL",
    sport: "nhl",
    name: "NHL",
    fullName: "National Hockey League",
    logo: "https://assets.nhle.com/logos/nhl/svg/NHL_light.svg",
  },
  {
    id: "KHL",
    sport: "khl",
    name: "КХЛ",
    fullName: "Континентальная хоккейная лига",
    logo: "https://www.khl.ru/local/templates/2025/images/logos/khl_ru.svg",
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

  // Логотип турнира для заголовка таблицы: провайдер отдаёт его вместе с
  // таблицей, а если нет — берётся картинка из списка лиг.
  const logo = computed(() => data.value?.logo ?? selected.value.logo ?? null);

  // Логотипы, которые уже пришли вместе с загруженными таблицами. Эмблема от
  // провайдера точнее статичной картинки, поэтому список лиг берёт её, как
  // только таблица лиги была открыта.
  const fetchedLogos = ref({});
  const logoFor = (league) =>
    fetchedLogos.value[league.id] ?? league.logo ?? null;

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

      // Запоминаем логотип турнира: список лиг показывает его и у тех лиг,
      // для которых статичной картинки нет.
      if (response.data?.logo) {
        fetchedLogos.value = {
          ...fetchedLogos.value,
          [target.id]: response.data.logo,
        };
      }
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
    logo,
    logoFor,
    fetchStandings,
  };
});
