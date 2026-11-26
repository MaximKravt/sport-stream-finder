<template>
  <div class="space-y-4">
    <!-- Переключение лиг -->
    <div class="flex flex-wrap gap-2 border-b border-gray-700 pb-2">
      <button
        v-for="league in leagues"
        :key="league.id"
        @click="standingsStore.fetchStandings(league)"
        :class="[
          'flex items-center space-x-2 px-4 py-2 rounded-t-lg font-medium transition-all duration-200',
          standingsStore.selected.id === league.id
            ? 'bg-flashscore-accent text-white'
            : 'text-gray-400 hover:text-white hover:bg-flashscore-darker',
        ]"
      >
        <component :is="iconFor(league.sport)" class="w-4 h-4" />
        <span>{{ league.name }}</span>
      </button>
    </div>

    <!-- Загрузка -->
    <div v-if="standingsStore.loading" class="flex justify-center items-center py-12">
      <Loader2 class="w-8 h-8 animate-spin text-flashscore-accent" />
    </div>

    <!-- Ошибка -->
    <div
      v-else-if="standingsStore.error"
      class="bg-red-900/20 border border-red-500 rounded-lg p-4 text-red-400"
    >
      <p class="font-medium">Таблица недоступна</p>
      <p class="text-sm mt-1">{{ standingsStore.error }}</p>
    </div>

    <!-- Пусто -->
    <div v-else-if="!groups.length" class="text-center py-12 text-gray-400">
      <Trophy class="w-16 h-16 mx-auto mb-4 opacity-50" />
      <p class="text-lg">Таблица пуста</p>
    </div>

    <template v-else>
      <!-- Заголовок -->
      <div class="flex flex-wrap items-end justify-between gap-2">
        <div class="flex items-center gap-3 min-w-0">
          <!-- Логотип турнира: приходит вместе с таблицей, запасной вариант —
               картинка из списка лиг; без картинки рисуется кружок с инициалами.
               chip — светлая подложка: эмблемы нарисованы для светлого фона. -->
          <TeamLogo
            :src="standingsStore.logo"
            :name="standingsStore.leagueName"
            size="w-10 h-10"
            text="text-sm"
            chip
          />
          <div class="min-w-0">
            <h2 class="text-xl font-semibold text-white">{{ standingsStore.leagueName }}</h2>
            <p class="text-sm text-gray-400">
              <span v-if="standingsStore.season">Сезон {{ standingsStore.season }} · </span>
              <span v-if="standingsStore.country">{{ standingsStore.country }} · </span>
              обновлено {{ updatedAtText }}<span v-if="standingsStore.data.cached"> · кэш 20 мин</span>
            </p>
          </div>
        </div>
        <button
          @click="standingsStore.fetchStandings()"
          :disabled="standingsStore.loading"
          class="p-2 hover:bg-flashscore-darker rounded-lg text-gray-400 hover:text-white transition-colors"
          title="Обновить таблицу"
        >
          <RefreshCw class="w-4 h-4" />
        </button>
      </div>

      <!-- Общая таблица / конференции / дивизионы -->
      <div v-if="groups.length > 1" class="flex flex-wrap gap-2">
        <button
          v-for="group in groups"
          :key="group.id"
          @click="activeGroupId = group.id"
          :class="[
            'px-3 py-1.5 text-sm rounded-lg transition-colors',
            activeGroup && activeGroup.id === group.id
              ? 'bg-flashscore-dark text-white'
              : 'text-gray-400 hover:text-white hover:bg-flashscore-darker',
          ]"
        >
          {{ group.name }}
        </button>
      </div>

      <!-- Таблица -->
      <div class="overflow-x-auto rounded-lg border border-gray-700 bg-flashscore-darker">
        <table class="w-full text-sm">
          <thead class="text-xs uppercase text-gray-400 border-b border-gray-700">
            <tr>
              <th class="w-10 px-3 py-3 text-left font-semibold">#</th>
              <th class="px-3 py-3 text-left font-semibold">Команда</th>
              <th class="w-12 px-2 py-3 text-center font-semibold" title="Игры">И</th>
              <th class="w-12 px-2 py-3 text-center font-semibold" :title="columns.wins">В</th>
              <th class="w-16 px-2 py-3 text-center font-semibold" :title="columns.draws">
                {{ columns.drawsShort }}
              </th>
              <th class="w-12 px-2 py-3 text-center font-semibold" title="Поражения">П</th>
              <th class="w-20 px-2 py-3 text-center font-semibold" :title="columns.goals">ЗШ:ПШ</th>
              <th class="w-14 px-2 py-3 text-center font-semibold" title="Очки">О</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-800">
            <tr
              v-for="row in activeGroup.rows"
              :key="`${row.position}-${row.team}`"
              :class="['transition-colors hover:bg-flashscore-dark', zoneRowClass(row.zone)]"
            >
              <td :class="['px-3 py-2 border-l-4 text-gray-400', zoneBarClass(row.zone)]">
                {{ row.position }}
              </td>
              <td class="px-3 py-2">
                <!-- Клик по клубу открывает его профиль (результаты, календарь,
                     состав); id команды приходит из таблицы (teamKey). -->
                <button
                  v-if="row.teamKey"
                  @click="$emit('open-team', row.teamKey)"
                  class="flex items-center space-x-2 text-left hover:text-flashscore-accent transition-colors"
                  title="Профиль команды: результаты, календарь, состав"
                >
                  <TeamLogo :src="row.logo" :name="row.team" />
                  <span class="text-white">{{ row.team }}</span>
                </button>
                <div v-else class="flex items-center space-x-2">
                  <TeamLogo :src="row.logo" :name="row.team" />
                  <span class="text-white">{{ row.team }}</span>
                </div>
              </td>
              <td class="px-2 py-2 text-center text-gray-300">{{ row.played }}</td>
              <td class="px-2 py-2 text-center text-gray-300">{{ row.wins }}</td>
              <td class="px-2 py-2 text-center text-gray-300">{{ row.draws }}</td>
              <td class="px-2 py-2 text-center text-gray-300">{{ row.losses }}</td>
              <td class="px-2 py-2 text-center text-gray-300">
                {{ row.goalsFor }}:{{ row.goalsAgainst }}
              </td>
              <td class="px-2 py-2 text-center font-bold text-white">{{ row.points }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Легенда зон -->
      <div v-if="activeGroup.legend.length" class="flex flex-wrap gap-4 text-xs text-gray-400">
        <div
          v-for="item in activeGroup.legend"
          :key="item.label"
          class="flex items-center space-x-2"
        >
          <span :class="['w-3 h-3 rounded-sm', legendColor(item.type)]"></span>
          <span>{{ item.label }}</span>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { Goal, Loader2, RefreshCw, Trophy } from "lucide-vue-next";
import {
  STANDINGS_LEAGUES,
  useStandingsStore,
} from "../stores/standingsStore";
import TeamLogo from "./TeamLogo.vue";

const standingsStore = useStandingsStore();
const leagues = STANDINGS_LEAGUES;
const activeGroupId = ref(null);

// Клик по клубу в таблице открывает профиль команды (App.vue показывает окно).
defineEmits(["open-team"]);

const groups = computed(() => standingsStore.groups);
const activeGroup = computed(
  () =>
    groups.value.find((group) => group.id === activeGroupId.value) ??
    groups.value[0] ??
    null,
);

// Заголовки зависят от вида спорта: у футбола Н — ничьи, у хоккея Н/ОТ —
// исходы в овертайме и по буллитам.
const columns = computed(() => {
  const hockey = standingsStore.selected.sport !== "football";

  return {
    drawsShort: hockey ? "Н/ОТ" : "Н",
    wins: hockey ? "Выигрыши в основное время" : "Выигрыши",
    draws: hockey ? "Овертаймы и буллиты" : "Ничьи",
    goals: hockey ? "Забитые:пропущенные шайбы" : "Забитые:пропущенные мячи",
  };
});

const iconFor = (sport) => (sport === "football" ? Goal : Trophy);

// Пришла новая таблица — показываем первую группу (обычно «Общая таблица»).
watch(groups, (value) => {
  if (!value.some((group) => group.id === activeGroupId.value)) {
    activeGroupId.value = value[0]?.id ?? null;
  }
});

const zoneBarClass = (zone) => {
  if (!zone) return "border-l-transparent";
  return zone.type === "relegation"
    ? "border-l-live-red"
    : "border-l-live-green";
};

const zoneRowClass = (zone) => {
  if (!zone) return "";
  return zone.type === "relegation" ? "bg-live-red/5" : "bg-live-green/5";
};

const legendColor = (type) =>
  type === "relegation" ? "bg-live-red" : "bg-live-green";

const updatedAtText = computed(() => {
  const raw = standingsStore.data?.updatedAt;
  if (!raw) return "—";

  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;

  return date.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
});

onMounted(() => {
  if (!standingsStore.data) standingsStore.fetchStandings();
});
</script>
