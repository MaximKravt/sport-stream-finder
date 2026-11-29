<template>
  <div class="min-h-screen bg-flashscore-dark">
    <!-- open-team и open-details приходят из глобального поиска в шапке -->
    <Header
      @open-standings="handleOpenStandings"
      @open-team="handleOpenTeam"
      @open-details="handleOpenDetails"
    />
    <div class="flex">
      <Sidebar
        :selected-sport="selectedSport"
        :selected-league="selectedLeague"
        :view="activeView"
        @select-sport="handleSportSelect"
        @select-standings="handleStandingsSelect"
      />
      <main class="flex-1 p-4 ml-64">
        <!-- Турнирные таблицы / список матчей / Match Center -->
        <StandingsTable
          v-if="activeView === 'standings'"
          @open-team="handleOpenTeam"
        />
        <MatchDetail
          v-else-if="activeView === 'details' && selectedDetailId"
          :match-id="selectedDetailId"
          :match="selectedDetailMatch"
          @close="handleCloseDetails"
          @open-stream="handleOpenStreamFromDetails($event)"
          @open-team="handleOpenTeam"
        />
        <MatchList
          v-else
          :sport="selectedSport"
          @open-stream="handleOpenStream"
          @open-details="handleOpenDetails"
          @open-team="handleOpenTeam"
        />
      </main>
    </div>
    <StreamModal
      v-if="showStreamModal && selectedMatch"
      :match="selectedMatch"
      @close="handleCloseStream"
    />
    <!-- Профиль команды: результаты, календарь и состав -->
    <TeamProfile
      v-if="showTeamProfile && selectedTeamId"
      :team-id="selectedTeamId"
      @close="handleCloseTeam"
      @open-match="handleOpenMatchFromTeam"
    />
  </div>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import Header from "./components/Header.vue";
import Sidebar from "./components/Sidebar.vue";
import MatchList from "./components/MatchList.vue";
import MatchDetail from "./components/MatchDetail.vue";
import StandingsTable from "./components/StandingsTable.vue";
import StreamModal from "./components/StreamModal.vue";
import TeamProfile from "./components/TeamProfile.vue";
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

// Match Center: id матча, открытого в детальном виде. Снимок карточки храним
// отдельно — если матч исчезнет из фоновой выдачи, страница останется рабочей.
const selectedDetailId = ref(null);
const selectedDetailFallback = ref(null);

// Профиль команды (результаты, календарь, состав): id команды из /api/matches,
// /api/standings или деталей матча — fb_<id>, nhl-<abbrev>, khl_<id>.
const selectedTeamId = ref(null);
const showTeamProfile = ref(false);

const selectedDetailMatch = computed(() => {
  if (!selectedDetailId.value) return null;

  return (
    matchesStore.getMatchById(selectedDetailId.value) ??
    selectedDetailFallback.value
  );
});

const selectedLeague = computed(() => standingsStore.selected.id);

// Матч для плеера — живой объект из стора, а не устаревшая копия. Если матча в
// текущей выдаче нет (его открыли из профиля команды), берём снимок, с которым
// плеер был вызван.
const selectedStreamFallback = ref(null);
const selectedMatch = computed(() => {
  if (!selectedMatchId.value) return null;

  return (
    matchesStore.getMatchById(selectedMatchId.value) ??
    selectedStreamFallback.value
  );
});

const handleSportSelect = (sport) => {
  activeView.value = "matches";
  selectedSport.value = sport;
};

const handleStandingsSelect = (league) => {
  activeView.value = "standings";
  standingsStore.fetchStandings(league);
};

// Кнопка в шапке: не повторяем запрос, если таблица уже загружена.
// Из глобального поиска приходит конкретная лига — её и открываем.
const handleOpenStandings = (league) => {
  activeView.value = "standings";

  if (league) {
    standingsStore.fetchStandings(league);
    return;
  }

  if (!standingsStore.data) standingsStore.fetchStandings();
};

// Автоматический режим просмотра: плеер открывается кликом по матчу и
// доступен, начиная с 15 минут до старта. Завершённые матчи не открываются.
const handleOpenStream = (match) => {
  if (!match) return;
  if (getWatchPhase(match, now.value) === "finished") return;

  selectedMatchId.value = match.id;
  selectedStreamFallback.value = match;
  showStreamModal.value = true;
};

const handleCloseStream = () => {
  showStreamModal.value = false;
  selectedMatchId.value = null;
  selectedStreamFallback.value = null;
};

// «Смотреть» из Match Center: если матч открыт из профиля команды, карточки в
// выдаче нет — в этом случае MatchDetail отдаёт снимок, собранный из деталей.
const handleOpenStreamFromDetails = (match) => {
  handleOpenStream(match ?? selectedDetailMatch.value);
};

// Клик по матчу открывает Match Center (доступен и для завершённых матчей).
// Матч может прийти из глобального поиска при открытом профиле команды —
// тогда профиль закрываем, иначе он остался бы поверх открытой страницы.
const handleOpenDetails = (match) => {
  if (!match) return;

  selectedDetailId.value = match.id;
  selectedDetailFallback.value = match;
  activeView.value = "details";
  handleCloseTeam();
};

const handleCloseDetails = () => {
  selectedDetailId.value = null;
  selectedDetailFallback.value = null;
  activeView.value = "matches";
};

// Клик по команде (карточка матча, шапка Match Center, составы, турнирная
// таблица) открывает её профиль — это отдельное окно поверх текущего вида.
const handleOpenTeam = (teamId) => {
  if (!teamId) return;

  selectedTeamId.value = teamId;
  showTeamProfile.value = true;
};

const handleCloseTeam = () => {
  showTeamProfile.value = false;
  selectedTeamId.value = null;
};

// Матч из профиля команды открываем в Match Center: в текущей выдаче его может
// и не быть, поэтому снимок карточки берём из стора, если он там есть.
const handleOpenMatchFromTeam = (matchId) => {
  if (!matchId) return;

  selectedDetailId.value = matchId;
  selectedDetailFallback.value = matchesStore.getMatchById(matchId) ?? null;
  activeView.value = "details";
  handleCloseTeam();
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
