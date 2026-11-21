<template>
  <aside class="w-64 bg-flashscore-darker h-screen fixed left-0 top-16 overflow-y-auto">
    <nav class="p-4">
      <div class="space-y-2">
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

      <div class="mt-8 pt-8 border-t border-gray-700">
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

      <!-- Турнирные таблицы: выпадающий список лиг -->
      <div class="mt-8 pt-8 border-t border-gray-700">
        <button
          @click="standingsOpen = !standingsOpen"
          :class="[
            'w-full flex items-center space-x-3 px-4 py-3 rounded-lg transition-all duration-200',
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

        <div v-show="standingsOpen" class="mt-1 space-y-1">
          <button
            v-for="league in leagues"
            :key="league.id"
            @click="$emit('select-standings', league)"
            :class="[
              'w-full flex items-center space-x-3 pl-10 pr-4 py-2 rounded-lg text-sm transition-all duration-200',
              standingsView && selectedLeague === league.id
                ? 'bg-flashscore-accent text-white shadow-lg'
                : 'text-gray-400 hover:bg-flashscore-dark hover:text-white',
            ]"
          >
            <component
              :is="league.sport === 'football' ? Goal : Trophy"
              class="w-4 h-4"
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
import { STANDINGS_LEAGUES } from "../stores/standingsStore";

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
