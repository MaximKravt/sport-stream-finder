<template>
  <div class="space-y-4">
    <!-- Шапка матча -->
    <div
      :class="[
        'bg-flashscore-darker rounded-lg p-4 border-l-4',
        status === 'LIVE'
          ? 'border-live-green'
          : status === 'FINISHED'
          ? 'border-gray-600'
          : 'border-gray-700',
      ]"
    >
      <div class="flex items-start justify-between gap-4">
        <div class="flex-1 min-w-0">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3">
            <button
              @click="$emit('close')"
              class="flex items-center space-x-1 px-3 py-1.5 bg-flashscore-dark hover:bg-flashscore-dark/70 rounded-lg text-sm text-gray-300 transition-colors"
            >
              <ArrowLeft class="w-4 h-4" />
              <span>К матчам</span>
            </button>
            <!-- chip — светлая подложка: эмблема турнира нарисована для светлого
                 фона и на тёмной шапке сливается. -->
            <TeamLogo
              :src="leagueLogo"
              :name="leagueLabel"
              size="w-6 h-6"
              text="text-[10px]"
              chip
            />
            <span class="text-sm text-gray-400">{{ leagueLabel }}</span>
            <span :class="['px-2 py-1 rounded text-xs font-semibold', statusBadgeClass]">
              {{ statusText }}
            </span>
            <span v-if="period" class="text-xs text-gray-400">{{ period }}</span>
          </div>

          <div class="flex items-center justify-between gap-4">
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex items-center gap-2 min-w-0">
                <TeamLogo
                  :src="homeTeamLogo"
                  :name="homeTeam"
                  size="w-8 h-8"
                  text="text-sm"
                />
                <!-- Клик по названию команды открывает её профиль: результаты,
                     календарь и состав. -->
                <button
                  v-if="homeTeamId"
                  @click="$emit('open-team', homeTeamId)"
                  class="block w-full text-left text-lg text-white font-medium truncate hover:text-flashscore-accent transition-colors"
                  title="Профиль команды: результаты, календарь, состав"
                >
                  {{ homeTeam }}
                </button>
                <div v-else class="min-w-0 text-lg text-white font-medium truncate">{{ homeTeam }}</div>
              </div>
              <div class="flex items-center gap-2 min-w-0">
                <TeamLogo
                  :src="awayTeamLogo"
                  :name="awayTeam"
                  size="w-8 h-8"
                  text="text-sm"
                />
                <button
                  v-if="awayTeamId"
                  @click="$emit('open-team', awayTeamId)"
                  class="block w-full text-left text-lg text-white font-medium truncate hover:text-flashscore-accent transition-colors"
                  title="Профиль команды: результаты, календарь, состав"
                >
                  {{ awayTeam }}
                </button>
                <div v-else class="min-w-0 text-lg text-white font-medium truncate">{{ awayTeam }}</div>
              </div>
            </div>
            <div class="text-right">
              <div :class="['text-3xl font-bold', scoreClass]">{{ homeScore }}</div>
              <div :class="['text-3xl font-bold', scoreClass]">{{ awayScore }}</div>
            </div>
          </div>

          <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-400">
            <span>{{ formatDateTime(startTime) }}</span>
            <span v-if="info.venue">• {{ info.venue }}</span>
            <span v-if="info.location">• {{ info.location }}</span>
            <span v-if="info.season">• {{ info.season }}</span>
          </div>
        </div>

        <div class="flex flex-col items-end space-y-2">
          <button
            v-if="watchPhase !== 'finished'"
            @click="$emit('open-stream', streamMatch)"
            class="flex items-center space-x-2 px-4 py-2 rounded-lg bg-flashscore-accent hover:bg-flashscore-accent/80 text-white transition-colors"
          >
            <Tv class="w-4 h-4" />
            <span class="text-sm font-medium">Смотреть</span>
          </button>
          <!-- Обновление тихое: без спиннера и блокировки кнопки, данные
               просто подменяются, если на сервере что-то изменилось. -->
          <button
            @click="reload"
            class="flex items-center space-x-2 px-4 py-2 rounded-lg bg-flashscore-dark hover:bg-flashscore-dark/70 text-gray-300 transition-colors"
            title="Обновить данные матча"
          >
            <RefreshCw class="w-4 h-4" />
            <span class="text-sm">Обновить</span>
          </button>
        </div>
      </div>

      <!-- Детали проведения -->
      <div
        v-if="infoRows.length > 0"
        class="mt-4 pt-4 border-t border-gray-700 grid gap-x-6 gap-y-2 sm:grid-cols-2"
      >
        <div v-for="row in infoRows" :key="row.label" class="text-sm">
          <span class="text-gray-500">{{ row.label }}: </span>
          <span class="text-gray-300">{{ row.value }}</span>
        </div>
      </div>
    </div>

    <!-- Загрузка -->
    <div v-if="loading && !details" class="flex justify-center items-center py-12">
      <Loader class="w-8 h-8 animate-spin text-flashscore-accent" />
    </div>

    <!-- Ошибка -->
    <div
      v-else-if="error && !details"
      class="bg-red-900/20 border border-red-500 rounded-lg p-4 text-red-400"
    >
      <p>{{ error }}</p>
      <button
        @click="reload"
        class="mt-3 px-4 py-2 bg-flashscore-dark hover:bg-flashscore-dark/70 rounded-lg text-gray-300 transition-colors"
      >
        Повторить
      </button>
    </div>

    <template v-else>
      <!-- Разделы Match Center -->
      <div class="flex flex-wrap gap-2 border-b border-gray-700 pb-2">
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
        </button>
      </div>

      <!-- Ход матча -->
      <section v-if="activeTab === 'timeline'" class="space-y-2">
        <SectionNote v-if="sectionState('timeline')" :state="sectionState('timeline')" />
        <template v-else>
          <template v-for="(event, index) in timeline" :key="index">
            <div
              v-if="index === 0 || timeline[index - 1].period !== event.period"
              class="pt-2 px-2 text-xs uppercase tracking-wide text-gray-500"
            >
              {{ event.periodLabel }}
            </div>
            <div class="bg-flashscore-darker rounded-lg p-3 flex items-center gap-3">
              <span class="w-14 shrink-0 text-sm text-gray-400 tabular-nums">
                {{ event.minute }}
              </span>
              <component
                :is="eventIcon(event)"
                :class="['w-5 h-5 shrink-0', eventIconClass(event)]"
              />
              <div class="min-w-0 flex-1">
                <div class="text-white font-medium truncate">
                  {{ event.player || "—" }}
                </div>
                <div class="text-xs text-gray-400 truncate">
                  {{ eventSubtitle(event) }}
                </div>
              </div>
              <span
                v-if="event.score"
                class="shrink-0 px-2 py-1 rounded bg-flashscore-dark text-white text-sm font-semibold tabular-nums"
              >
                {{ event.score }}
              </span>
            </div>
          </template>
        </template>
      </section>

      <!-- Статистика -->
      <section v-else-if="activeTab === 'stats'" class="space-y-6">
        <div>
          <h3 class="text-lg font-semibold text-gray-300 px-2 mb-3">Статистика матча</h3>
          <SectionNote v-if="sectionState('stats')" :state="sectionState('stats')" />
          <div v-else class="bg-flashscore-darker rounded-lg p-4 space-y-4">
            <div v-for="stat in stats" :key="stat.label" class="space-y-1">
              <div class="flex items-center justify-between text-sm">
                <span class="w-16 text-white font-semibold tabular-nums">
                  {{ stat.home }}
                </span>
                <span class="flex-1 text-center text-gray-400">{{ stat.label }}</span>
                <span class="w-16 text-right text-white font-semibold tabular-nums">
                  {{ stat.away }}
                </span>
              </div>
              <div class="flex h-1.5 rounded overflow-hidden bg-flashscore-dark">
                <div class="bg-flashscore-accent" :style="{ width: `${statHomeShare(stat)}%` }"></div>
                <div class="flex-1 bg-blue-500/70"></div>
              </div>
            </div>
          </div>
        </div>

        <div>
          <h3 class="text-lg font-semibold text-gray-300 px-2 mb-3">Составы</h3>
          <SectionNote v-if="sectionState('lineups')" :state="sectionState('lineups')" />
          <div v-else class="grid gap-4 lg:grid-cols-2">
            <LineupColumn
              :lineup="lineups.home"
              :fallback="homeTeam"
              :logo="homeTeamLogo"
              :team-id="homeTeamId"
              @open-team="$emit('open-team', $event)"
            />
            <LineupColumn
              :lineup="lineups.away"
              :fallback="awayTeam"
              :logo="awayTeamLogo"
              :team-id="awayTeamId"
              @open-team="$emit('open-team', $event)"
            />
          </div>
        </div>
      </section>

      <!-- Очные встречи и форма -->
      <section v-else class="space-y-6">
        <div>
          <h3 class="text-lg font-semibold text-gray-300 px-2 mb-3">
            {{ h2h.title || "Очные встречи" }}
          </h3>
          <SectionNote v-if="sectionState('h2h')" :state="sectionState('h2h')" />
          <template v-else>
            <div class="bg-flashscore-darker rounded-lg p-4 grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div class="text-center">
                <div class="text-2xl font-bold text-white">{{ h2h.summary.total }}</div>
                <div class="text-xs text-gray-400">матчей</div>
              </div>
              <div class="text-center">
                <div class="text-2xl font-bold text-live-green">{{ h2h.summary.homeWins }}</div>
                <div class="text-xs text-gray-400 truncate">победы {{ homeTeam }}</div>
              </div>
              <div class="text-center">
                <div class="text-2xl font-bold text-gray-300">{{ h2h.summary.draws }}</div>
                <div class="text-xs text-gray-400">ничьи</div>
              </div>
              <div class="text-center">
                <div class="text-2xl font-bold text-blue-400">{{ h2h.summary.awayWins }}</div>
                <div class="text-xs text-gray-400 truncate">победы {{ awayTeam }}</div>
              </div>
              <div class="col-span-2 sm:col-span-4 text-center text-sm text-gray-400">
                Голы: {{ h2h.summary.homeGoals }} : {{ h2h.summary.awayGoals }}
              </div>
            </div>

            <div v-if="h2h.meetings.length > 0" class="mt-2 space-y-2">
              <div
                v-for="(meeting, index) in h2h.meetings"
                :key="index"
                class="bg-flashscore-darker rounded-lg p-3 flex items-center gap-3 text-sm"
              >
                <span class="w-24 shrink-0 text-gray-400">{{ formatDate(meeting.date) }}</span>
                <span class="flex-1 flex items-center gap-2 min-w-0">
                  <TeamLogo :src="meeting.homeLogo" :name="meeting.homeTeam" />
                  <span class="text-white truncate">{{ meeting.homeTeam }}</span>
                </span>
                <span class="shrink-0 px-2 py-1 rounded bg-flashscore-dark text-white font-semibold tabular-nums">
                  {{ meeting.homeScore }}:{{ meeting.awayScore }}
                </span>
                <span class="flex-1 flex items-center justify-end gap-2 min-w-0">
                  <span class="text-white truncate">{{ meeting.awayTeam }}</span>
                  <TeamLogo :src="meeting.awayLogo" :name="meeting.awayTeam" />
                </span>
                <span v-if="meeting.note" class="w-32 shrink-0 text-right text-xs text-gray-500">
                  {{ meeting.note }}
                </span>
              </div>
            </div>
          </template>
        </div>

        <div>
          <h3 class="text-lg font-semibold text-gray-300 px-2 mb-3">Форма команд</h3>
          <SectionNote v-if="sectionState('form')" :state="sectionState('form')" />
          <div v-else class="grid gap-4 lg:grid-cols-2">
            <div class="bg-flashscore-darker rounded-lg p-4">
              <h4 class="flex items-center gap-2 text-white font-medium mb-3">
                <TeamLogo :src="homeTeamLogo" :name="homeTeam" />
                <span class="truncate">{{ homeTeam }}</span>
              </h4>
              <div class="space-y-2">
                <div
                  v-for="(item, index) in form.home"
                  :key="index"
                  class="flex items-center gap-3 text-sm"
                >
                  <span :class="['w-6 h-6 rounded flex items-center justify-center text-xs font-bold', resultClass(item.result)]">
                    {{ resultLetter(item.result) }}
                  </span>
                  <TeamLogo :src="item.opponentLogo" :name="item.opponent" />
                  <span class="flex-1 text-gray-300 truncate">{{ item.opponent }}</span>
                  <span class="text-gray-500 text-xs">{{ item.venue === "home" ? "дома" : "в гостях" }}</span>
                  <span class="text-white font-semibold tabular-nums">{{ item.score }}</span>
                  <span class="w-20 text-right text-xs text-gray-500">{{ formatDate(item.date) }}</span>
                </div>
              </div>
            </div>

            <div class="bg-flashscore-darker rounded-lg p-4">
              <h4 class="flex items-center gap-2 text-white font-medium mb-3">
                <TeamLogo :src="awayTeamLogo" :name="awayTeam" />
                <span class="truncate">{{ awayTeam }}</span>
              </h4>
              <div class="space-y-2">
                <div
                  v-for="(item, index) in form.away"
                  :key="index"
                  class="flex items-center gap-3 text-sm"
                >
                  <span :class="['w-6 h-6 rounded flex items-center justify-center text-xs font-bold', resultClass(item.result)]">
                    {{ resultLetter(item.result) }}
                  </span>
                  <TeamLogo :src="item.opponentLogo" :name="item.opponent" />
                  <span class="flex-1 text-gray-300 truncate">{{ item.opponent }}</span>
                  <span class="text-gray-500 text-xs">{{ item.venue === "home" ? "дома" : "в гостях" }}</span>
                  <span class="text-white font-semibold tabular-nums">{{ item.score }}</span>
                  <span class="w-20 text-right text-xs text-gray-500">{{ formatDate(item.date) }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import {
  ArrowLeft,
  Tv,
  RefreshCw,
  Loader,
  Target,
  AlertTriangle,
  Info,
} from "lucide-vue-next";
import { useMatchDetailsStore } from "../stores/matchDetailsStore";
import { useNow } from "../utils/useNow";
import { getWatchPhase } from "../utils/matchTime";
import SectionNote from "./SectionNote.vue";
import LineupColumn from "./LineupColumn.vue";
import TeamLogo from "./TeamLogo.vue";

const props = defineProps({
  // id матча из /api/matches (fb_<id>, fs_<id>, uel_<id>, uecl_<id>, nhl-<id>,
  // khl_<id>)
  matchId: {
    type: String,
    required: true,
  },
  // Карточка из списка: пока детали грузятся, шапка берёт данные из неё.
  match: {
    type: Object,
    default: null,
  },
  // Вкладка, открытая при входе в матч: timeline | stats | h2h.
  initialTab: {
    type: String,
    default: "timeline",
  },
});

defineEmits(["close", "open-stream", "open-team"]);

const detailsStore = useMatchDetailsStore();
const now = useNow();
const activeTab = ref(props.initialTab);

const details = computed(() => detailsStore.getDetails(props.matchId));
const loading = computed(() => detailsStore.isLoading(props.matchId));
// Ошибку показываем только когда деталей нет — иначе перекрыли бы данные.
const error = computed(() => (details.value ? null : detailsStore.error));

const load = () => detailsStore.fetchDetails(props.matchId);
const reload = () => detailsStore.fetchDetails(props.matchId, { force: true });

watch(
  () => props.matchId,
  (id) => {
    if (id) load();
  },
  { immediate: true },
);

// Шапка: детали, а пока их нет — данные карточки из списка.
const homeTeam = computed(
  () => details.value?.homeTeam ?? props.match?.homeTeam ?? "—",
);
const awayTeam = computed(
  () => details.value?.awayTeam ?? props.match?.awayTeam ?? "—",
);
// id команд для профиля: сначала из деталей (провайдер отдаёт их всегда),
// иначе из карточки списка.
const homeTeamId = computed(
  () => details.value?.homeTeamId ?? props.match?.homeTeamId ?? null,
);
const awayTeamId = computed(
  () => details.value?.awayTeamId ?? props.match?.awayTeamId ?? null,
);
// Логотипы клубов для шапки: провайдер отдаёт их вместе с деталями, а пока те
// грузятся — берём из карточки списка (там поле называется так же).
const homeTeamLogo = computed(
  () => details.value?.homeTeamLogo ?? props.match?.homeTeamLogo ?? null,
);
const awayTeamLogo = computed(
  () => details.value?.awayTeamLogo ?? props.match?.awayTeamLogo ?? null,
);
const homeScore = computed(
  () => details.value?.homeScore ?? props.match?.homeScore ?? 0,
);
const awayScore = computed(
  () => details.value?.awayScore ?? props.match?.awayScore ?? 0,
);
const status = computed(() => details.value?.status ?? props.match?.status ?? "");
const period = computed(() => details.value?.period ?? props.match?.period ?? "");
const startTime = computed(
  () => details.value?.startTime ?? props.match?.startTime ?? null,
);
const leagueLabel = computed(
  () => details.value?.league ?? props.match?.league ?? "",
);
// Логотип турнира для шапки: приходит вместе с деталями матча.
const leagueLogo = computed(
  () => details.value?.leagueLogo ?? props.match?.leagueLogo ?? null,
);

const info = computed(() => details.value?.info ?? {});
const timeline = computed(() => details.value?.timeline ?? []);
const stats = computed(() => details.value?.stats ?? []);
const lineups = computed(
  () => details.value?.lineups ?? { home: null, away: null },
);
const h2h = computed(
  () =>
    details.value?.h2h ?? {
      title: "Очные встречи",
      summary: {
        total: 0,
        homeWins: 0,
        draws: 0,
        awayWins: 0,
        homeGoals: 0,
        awayGoals: 0,
      },
      meetings: [],
    },
);
const form = computed(() => details.value?.form ?? { home: [], away: [] });

const tabs = computed(() => [
  { id: "timeline", name: `Ход матча (${timeline.value.length})` },
  { id: "stats", name: "Статистика" },
  { id: "h2h", name: "Очные встречи" },
]);

const infoRows = computed(() => {
  const data = info.value;

  return [
    {
      label: "Турнир",
      value: [data.season, data.stage].filter(Boolean).join(" · "),
    },
    { label: "Судьи", value: (data.referees ?? []).join(", ") },
    { label: "Линейные", value: (data.linesmen ?? []).join(", ") },
    { label: "Тренеры", value: (data.coaches ?? []).join("; ") },
  ].filter((row) => row.value);
});

// Матч для плеера: карточка из выдачи, а если матч открыли из профиля команды и
// карточки в выдаче нет — снимок из деталей (id, команды, счёт, статус, старт).
const streamMatch = computed(() => {
  if (props.match) return props.match;
  if (!details.value) return null;

  return {
    id: props.matchId,
    sport: details.value.sport ?? "",
    league: leagueLabel.value,
    leagueLogo: leagueLogo.value,
    homeTeam: homeTeam.value,
    awayTeam: awayTeam.value,
    homeScore: homeScore.value,
    awayScore: awayScore.value,
    status: status.value,
    period: period.value,
    startTime: startTime.value,
  };
});

// Фаза просмотра по снимку деталей: завершённый матч не должен показывать
// кнопку «Смотреть», даже если карточки из выдачи под рукой нет.
const watchPhase = computed(() =>
  streamMatch.value ? getWatchPhase(streamMatch.value, now.value) : "upcoming",
);

const statusText = computed(() => {
  const statusMap = {
    LIVE: "В ЭФИРЕ",
    FINISHED: "ЗАВЕРШЕН",
    UPCOMING: "СКОРО",
  };
  return statusMap[status.value] || status.value;
});

const statusBadgeClass = computed(() => {
  if (status.value === "LIVE") return "bg-live-green/20 text-live-green";
  if (status.value === "FINISHED") return "bg-gray-700 text-gray-400";
  return "bg-blue-900/20 text-blue-400";
});

const scoreClass = computed(() =>
  status.value === "LIVE" ? "text-live-green" : "text-white",
);

// Раздел пуст: "unsupported" — провайдер не отдаёт его в принципе,
// "empty" — обычно отдаёт, но для этого матча данных нет.
const sectionState = (name) => {
  if (!details.value) return "empty";
  if ((details.value.unsupported ?? []).includes(name)) return "unsupported";
  if ((details.value.degraded ?? []).includes(name)) return "empty";
  return "";
};

const eventIcon = (event) => {
  if (event.type === "goal") return Target;
  if (event.type === "penalty") return AlertTriangle;
  return Info;
};

const eventIconClass = (event) => {
  if (event.type === "goal") return "text-live-green";
  if (event.type === "penalty") return "text-flashscore-accent";
  return "text-gray-500";
};

const eventSubtitle = (event) => {
  const sideLabel =
    event.side === "home"
      ? homeTeam.value
      : event.side === "away"
        ? awayTeam.value
        : "";

  return [sideLabel, event.assist, event.detail].filter(Boolean).join(" · ");
};

// Доля хозяев в статистике — для полосы сравнения.
const statHomeShare = (stat) => {
  const home = Number(stat.homeNum);
  const away = Number(stat.awayNum);
  const total = home + away;

  if (!Number.isFinite(total) || total <= 0) return 50;

  return Math.round((home / total) * 100);
};

const resultLetter = (result) => {
  if (result === "W") return "В";
  if (result === "D") return "Н";
  return "П";
};

const resultClass = (result) => {
  if (result === "W") return "bg-live-green/20 text-live-green";
  if (result === "D") return "bg-gray-700 text-gray-300";
  return "bg-live-red/20 text-live-red";
};

const formatDate = (date) => {
  if (!date) return "—";
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return String(date);

  return value.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
};

const formatDateTime = (date) => {
  if (!date) return "Время не указано";
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return "Время не указано";

  return value.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};
</script>

