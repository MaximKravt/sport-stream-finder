<template>
  <div class="min-h-screen bg-flashscore-dark">
    <Header @open-standings="handleOpenStandings" />
    <div class="flex">
      <Sidebar
        :selected-sport="selectedSport"
        :selected-league="selectedLeague"
        :view="activeView"
        @select-sport="handleSportSelect"
        @select-standings="handleStandingsSelect"
      />
      <main class="flex-1 p-4 ml-64">
        <!-- Турнирные таблицы / список матчей -->
        <StandingsTable v-if="activeView === 'standings'" />
        <MatchList
          v-else
          :sport="selectedSport"
          @open-stream="handleOpenStream"
        />
      </main>
    </div>
    <StreamModal
      v-if="showStreamModal && selectedMatch"
      :match="selectedMatch"
      @close="handleCloseStream"
    />
  </div>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import Header from "./components/Header.vue";
import Sidebar from "./components/Sidebar.vue";
import MatchList from "./components/MatchList.vue";
import StandingsTable from "./components/StandingsTable.vue";
import StreamModal from "./components/StreamModal.vue";
import { useStandingsStore } from "./stores/standingsStore";
import { useMatchesStore } from "./stores/matchesStore";
import { getWatchPhase } from "./utils/matchTime";
import { useNow } from "./utils/useNow";

const standingsStore = useStandingsStore();
const matchesStore = useMatchesStore();
const now = useNow();

// "matches" — список матчей, "standings" — турнирные таблицы
const activeView = ref("matches");
const selectedSport = ref("all");
const showStreamModal = ref(false);
// Храним id, а не сам объект: матч перечитывается из стора и обновляется
// фоновым опросом (каждые 30 секунд), поэтому окно плеера «видит» смену статуса.
const selectedMatchId = ref(null);

const selectedLeague = computed(() => standingsStore.selected.id);

// Матч для плеера — живой объект из стора, а не устаревшая копия.
const selectedMatch = computed(() =>
  selectedMatchId.value ? matchesStore.getMatchById(selectedMatchId.value) : null,
);

const handleSportSelect = (sport) => {
  activeView.value = "matches";
  selectedSport.value = sport;
};

const handleStandingsSelect = (league) => {
  activeView.value = "standings";
  standingsStore.fetchStandings(league);
};

// Кнопка в шапке: не повторяем запрос, если таблица уже загружена
const handleOpenStandings = () => {
  activeView.value = "standings";
  if (!standingsStore.data) standingsStore.fetchStandings();
};

// Автоматический режим просмотра: плеер открывается кликом по матчу и
// доступен, начиная с 15 минут до старта. Завершённые матчи не открываются.
const handleOpenStream = (match) => {
  if (!match) return;
  if (getWatchPhase(match, now.value) === "finished") return;

  selectedMatchId.value = match.id;
  showStreamModal.value = true;
};

const handleCloseStream = () => {
  showStreamModal.value = false;
  selectedMatchId.value = null;
};

// Как только матч завершается, плеер автоматически скрывается. Если матч
// исчез из выдачи (устаревшее событие), окно тоже закрываем.
watch(
  () => {
    if (!selectedMatch.value) return "missing";
    return getWatchPhase(selectedMatch.value, now.value);
  },
  (phase) => {
    if ((phase === "finished" || phase === "missing") && showStreamModal.value) {
      handleCloseStream();
    }
  },
);
</script>
