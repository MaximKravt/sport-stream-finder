<template>
  <div class="space-y-4">
    <!-- Tabs -->
    <div class="flex space-x-2 border-b border-gray-700 pb-2">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        @click="activeTab = tab.id"
        :class="[
          'px-4 py-2 rounded-t-lg font-medium transition-all duration-200',
          activeTab === tab.id
            ? 'bg-flashscore-accent text-white'
            : 'text-gray-400 hover:text-white hover:bg-flashscore-darker',
        ]"
      >
        {{ tab.name }}
        <span v-if="tab.count > 0" class="ml-2 text-sm opacity-75">({{ tab.count }})</span>
      </button>
    </div>

    <!-- Loading State -->
    <div v-if="loading" class="flex justify-center items-center py-12">
      <Loader class="w-8 h-8 animate-spin text-flashscore-accent" />
    </div>

    <!-- Error State -->
    <div v-else-if="error" class="bg-red-900/20 border border-red-500 rounded-lg p-4 text-red-400">
      <p>Ошибка загрузки: {{ error }}</p>
    </div>

    <!-- Empty State -->
    <div v-else-if="filteredMatches.length === 0" class="text-center py-12 text-gray-400">
      <Trophy class="w-16 h-16 mx-auto mb-4 opacity-50" />
      <p class="text-lg">Матчи не найдены</p>
    </div>

    <!-- Matches by League -->
    <div v-else class="space-y-6">
      <div v-for="(matches, league) in matchesByLeague" :key="league" class="space-y-2">
        <h2 class="text-lg font-semibold text-gray-300 px-2 flex items-center space-x-2">
          <span>{{ league }}</span>
          <span class="text-sm text-gray-500">({{ matches.length }})</span>
        </h2>
        <div class="space-y-2">
          <MatchCard
            v-for="match in matches"
            :key="match.id"
            :match="match"
            @open-stream="$emit('open-stream', match)"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from "vue";
import { Trophy, Loader } from "lucide-vue-next";
import { useMatchesStore } from "../stores/matchesStore";
import MatchCard from "./MatchCard.vue";

const props = defineProps({
  sport: {
    type: String,
    required: true,
  },
});

defineEmits(["open-stream"]);

const matchesStore = useMatchesStore();
const activeTab = ref("all");

const tabs = computed(() => [
  { id: "all", name: "Все", count: filteredBySport.value.length },
  { id: "live", name: "LIVE", count: filteredBySport.value.filter((m) => m.status === "LIVE").length },
  { id: "finished", name: "Завершенные", count: filteredBySport.value.filter((m) => m.status === "FINISHED").length },
  { id: "upcoming", name: "Предстоящие", count: filteredBySport.value.filter((m) => m.status === "UPCOMING").length },
]);

const loading = computed(() => matchesStore.loading);
const error = computed(() => matchesStore.error);

const filteredBySport = computed(() => {
  if (props.sport === "all") {
    return matchesStore.matches;
  }
  if (props.sport === "favorites") {
    return matchesStore.matches.filter((m) => matchesStore.isFavorite(m.id));
  }
  return matchesStore.matches.filter((m) => m.sport === props.sport);
});

const filteredMatches = computed(() => {
  let matches = filteredBySport.value;

  if (activeTab.value === "live") {
    matches = matches.filter((m) => m.status === "LIVE");
  } else if (activeTab.value === "finished") {
    matches = matches.filter((m) => m.status === "FINISHED");
  } else if (activeTab.value === "upcoming") {
    matches = matches.filter((m) => m.status === "UPCOMING");
  }

  return matches;
});

const matchesByLeague = computed(() => {
  const grouped = {};
  filteredMatches.value.forEach((match) => {
    if (!grouped[match.league]) {
      grouped[match.league] = [];
    }
    grouped[match.league].push(match);
  });
  return grouped;
});

onMounted(() => {
  matchesStore.loadFavorites();
});
</script>
