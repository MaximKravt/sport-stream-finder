<template>
  <!-- Панель начинается под шапкой (top-16 = высота header) и заканчивается у
       нижнего края окна: раньше h-screen сдвигала последние пункты меню за
       пределы экрана. Панель — flex-колонка, поэтому список лиг (flex-1) сам
       занимает оставшееся место и прокручивается внутри себя. -->
  <aside class="w-64 bg-flashscore-darker fixed left-0 top-16 bottom-0 flex flex-col overflow-y-auto">
    <nav class="p-4 flex flex-col flex-1 min-h-0">
      <div class="space-y-2 shrink-0">
        <button
          v-for="sport in sports"
          :key="sport.id"
          @click="$emit('select-sport', sport.id)"
          :class="[
            'w-full flex items-center space-x-3 px-4 py-3 rounded-lg transition-all duration-200',
            !standingsView && selectedSport === sport.id
              ? 'bg-flashscore-accent text-white shadow-lg'
              : 'text-gray-300 hover:bg-flashscore-dark hover:text-white',
          ]"
        >
          <component :is="sport.icon" class="w-5 h-5" />
          <span class="font-medium">{{ sport.name }}</span>
          <span
            v-if="sport.count > 0"
            :class="[
              'ml-auto px-2 py-1 text-xs rounded-full',
              !standingsView && selectedSport === sport.id
                ? 'bg-white/20'
                : 'bg-flashscore-dark text-gray-400',
            ]"
          >
            {{ sport.count }}
          </span>
        </button>
      </div>

      <div class="mt-8 pt-8 border-t border-gray-700 shrink-0">
        <h3 class="text-gray-400 text-xs uppercase font-semibold mb-3 px-4">
          Избранное
        </h3>
        <button
          @click="$emit('select-sport', 'favorites')"
          :class="[
            'w-full flex items-center space-x-3 px-4 py-3 rounded-lg transition-all duration-200',
            !standingsView && selectedSport === 'favorites'
              ? 'bg-flashscore-accent text-white shadow-lg'
              : 'text-gray-300 hover:bg-flashscore-dark hover:text-white',
          ]"
        >
          <Star class="w-5 h-5" :fill="!standingsView && selectedSport === 'favorites' ? 'currentColor' : 'none'" />
          <span class="font-medium">Избранные</span>
          <span
            v-if="favoritesCount > 0"
            :class="[
              'ml-auto px-2 py-1 text-xs rounded-full',
              !standingsView && selectedSport === 'favorites'
                ? 'bg-white/20'
                : 'bg-flashscore-dark text-gray-400',
            ]"
          >
            {{ favoritesCount }}
          </span>
        </button>
      </div>

      <!-- Турнирные таблицы: выпадающий список лиг. Секция забирает остаток
           высоты панели, а прокручивается только список — заголовок и меню
           спорта остаются на месте. -->
      <div class="mt-8 pt-8 border-t border-gray-700 flex flex-col flex-1 min-h-0">
        <button
          @click="standingsOpen = !standingsOpen"
          :class="[
            'w-full flex items-center space-x-3 px-4 py-3 rounded-lg transition-all duration-200 shrink-0',
            standingsView
              ? 'bg-flashscore-dark text-white'
              : 'text-gray-300 hover:bg-flashscore-dark hover:text-white',
          ]"
        >
          <ListOrdered class="w-5 h-5" />
          <span class="font-medium">Турнирные таблицы</span>
          <ChevronDown
            :class="[
              'w-4 h-4 ml-auto transition-transform duration-200',
              standingsOpen && 'rotate-180',
            ]"
          />
        </button>

        <!-- Список лиг длинный (14 турниров), поэтому он занимает остаток высоты
             панели и прокручивается: видны все турниры до последнего. -->
        <div
          v-show="standingsOpen"
          class="mt-1 space-y-1 flex-1 min-h-[7rem] overflow-y-auto overscroll-contain thin-scrollbar pr-1"
        >
          <button
            v-for="league in leagues"
            :key="league.id"
            @click="$emit('select-standings', league)"
            :title="league.fullName"
            :class="[
              'w-full flex items-center space-x-3 pl-6 pr-3 py-2 rounded-lg text-sm transition-all duration-200',
              standingsView && selectedLeague === league.id
                ? 'bg-flashscore-accent text-white shadow-lg'
                : 'text-gray-400 hover:bg-flashscore-dark hover:text-white',
            ]"
          >
            <!-- Логотип турнира: подложка (chip) нужна, потому что эмблемы
                 нарисованы для светлого фона и на тёмной панели сливаются;
                 без картинки клиент рисует кружок с инициалами. -->
            <TeamLogo
              :src="standingsStore.logoFor(league)"
              :name="league.name"
              size="w-6 h-6"
              text="text-[10px]"
              chip
            />
            <span>{{ league.name }}</span>
          </button>
        </div>
      </div>
    </nav>
  </aside>
</template>

<script setup>
import { computed, ref } from "vue";
import { ChevronDown, Goal, ListOrdered, Star, Trophy } from "lucide-vue-next";
import { useMatchesStore } from "../stores/matchesStore";
import { STANDINGS_LEAGUES, useStandingsStore } from "../stores/standingsStore";
import TeamLogo from "./TeamLogo.vue";

const props = defineProps({
  selectedSport: {
    type: String,
    required: true,
  },
  selectedLeague: {
    type: String,
    default: "",
  },
  view: {
    type: String,
    default: "matches",
  },
});

defineEmits(["select-sport", "select-standings"]);

const matchesStore = useMatchesStore();
const standingsStore = useStandingsStore();
const leagues = STANDINGS_LEAGUES;

// Список лиг свёрнут, пока пользователь его не раскрыл
const standingsOpen = ref(false);
const standingsView = computed(() => props.view === "standings");

const sports = computed(() => [
  {
    id: "all",
    name: "Все матчи",
    icon: Trophy,
    count: matchesStore.matches.length,
  },
  {
    id: "football",
    name: "Футбол",
    icon: Goal,
    count: matchesStore.matches.filter((m) => m.sport === "football").length,
  },
  {
    id: "nhl",
    name: "NHL",
    icon: Trophy,
    count: matchesStore.matches.filter((m) => m.sport === "nhl").length,
  },
  {
    id: "khl",
    name: "КХЛ",
    icon: Trophy,
    count: matchesStore.matches.filter((m) => m.sport === "khl").length,
  },
]);

const favoritesCount = computed(() => matchesStore.favorites.size);
</script>
