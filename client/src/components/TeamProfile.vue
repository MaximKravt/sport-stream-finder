<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      @click.self="$emit('close')"
    >
      <div class="bg-flashscore-darker rounded-lg shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col">
        <!-- Шапка профиля -->
        <div class="flex items-start justify-between gap-4 p-4 border-b border-gray-700">
          <div class="flex items-start gap-3 min-w-0">
            <TeamLogo
              :src="team.logo"
              :name="team.name"
              size="w-12 h-12"
              text="text-base"
            />
            <div class="min-w-0">
              <h2 class="text-xl font-bold text-white truncate">{{ team.name || "Команда" }}</h2>
              <p class="text-sm text-gray-400 truncate">{{ subtitle }}</p>
              <div v-if="recordChips.length > 0" class="mt-2 flex flex-wrap gap-2 text-xs">
                <span
                  v-for="chip in recordChips"
                  :key="chip.label"
                  class="px-2 py-1 rounded bg-flashscore-dark text-gray-400"
                >
                  {{ chip.label }} <span class="text-white font-semibold">{{ chip.value }}</span>
                </span>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              @click="reload"
              class="p-2 hover:bg-flashscore-dark rounded-lg text-gray-400 hover:text-white transition-colors"
              title="Обновить профиль"
            >
              <RefreshCw class="w-5 h-5" />
            </button>
            <button
              @click="$emit('close')"
              class="p-2 hover:bg-flashscore-dark rounded-lg text-gray-300 transition-colors"
              title="Закрыть"
            >
              <X class="w-6 h-6" />
            </button>
          </div>
        </div>

        <!-- Загрузка: только при первом открытии, обновление идёт тихо -->
        <div v-if="loading && !profile" class="flex justify-center items-center py-12">
          <Loader class="w-8 h-8 animate-spin text-flashscore-accent" />
        </div>

        <!-- Ошибка: только если показывать нечего -->
        <div v-else-if="error && !profile" class="p-4">
          <div class="bg-red-900/20 border border-red-500 rounded-lg p-4 text-red-400">
            <p>{{ error }}</p>
            <button
              @click="reload"
              class="mt-3 px-4 py-2 bg-flashscore-dark hover:bg-flashscore-dark/70 rounded-lg text-gray-300 transition-colors"
            >
              Повторить
            </button>
          </div>
        </div>

        <template v-else>
          <!-- Разделы профиля -->
          <div class="flex flex-wrap gap-2 px-4 pt-3 border-b border-gray-700">
            <button
              v-for="tab in tabs"
              :key="tab.id"
              @click="activeTab = tab.id"
              :class="[
                'px-4 py-2 rounded-t-lg font-medium transition-all duration-200',
                activeTab === tab.id
                  ? 'bg-flashscore-accent text-white'
                  : 'text-gray-400 hover:text-white hover:bg-flashscore-dark',
              ]"
            >
              {{ tab.name }}
            </button>
          </div>

          <div class="flex-1 overflow-y-auto p-4 space-y-3">
            <!-- Результаты -->
            <template v-if="activeTab === 'results'">
              <SectionNote
                v-if="sectionState('results')"
                :state="sectionState('results')"
                unsupported-text="Провайдер не отдаёт результаты команд."
                empty-text="Сыгранных матчей у команды пока нет."
              />
              <template v-else>
                <div
                  v-for="(item, index) in results"
                  :key="index"
                  :class="[
                    'bg-flashscore-dark rounded-lg p-3 flex items-center gap-3 text-sm',
                    item.matchId ? 'cursor-pointer hover:bg-flashscore-dark/70' : '',
                  ]"
                  :title="item.matchId ? 'Открыть матч в Match Center' : ''"
                  @click="openMatch(item)"
                >
                  <span
                    :class="[
                      'w-6 h-6 rounded flex items-center justify-center text-xs font-bold shrink-0',
                      resultClass(item.result),
                    ]"
                  >
                    {{ resultLetter(item.result) }}
                  </span>
                  <span class="w-24 shrink-0 text-gray-400">{{ formatDate(item.date) }}</span>
                  <TeamLogo :src="item.opponentLogo" :name="item.opponent" />
                  <span class="flex-1 min-w-0">
                    <span class="block truncate text-white">{{ item.opponent }}</span>
                    <span class="block truncate text-xs text-gray-500">{{ item.competition }}</span>
                  </span>
                  <span class="shrink-0 text-xs text-gray-500">
                    {{ item.venue === "home" ? "дома" : "в гостях" }}
                  </span>
                  <span v-if="item.note" class="shrink-0 text-xs text-gray-500">{{ item.note }}</span>
                  <span class="w-14 shrink-0 text-right text-white font-semibold tabular-nums">
                    {{ item.score }}
                  </span>
                </div>
              </template>
            </template>

            <!-- Календарь -->
            <template v-else-if="activeTab === 'calendar'">
              <SectionNote
                v-if="sectionState('calendar')"
                :state="sectionState('calendar')"
                unsupported-text="Провайдер не отдаёт календарь команд."
                empty-text="Ближайших матчей у команды нет."
              />
              <template v-else>
                <div
                  v-for="(item, index) in calendar"
                  :key="index"
                  :class="[
                    'bg-flashscore-dark rounded-lg p-3 flex items-center gap-3 text-sm',
                    item.matchId ? 'cursor-pointer hover:bg-flashscore-dark/70' : '',
                  ]"
                  :title="item.matchId ? 'Открыть матч в Match Center' : ''"
                  @click="openMatch(item)"
                >
                  <span class="w-24 shrink-0 text-gray-400">{{ formatDate(item.date) }}</span>
                  <span class="w-16 shrink-0 text-xs text-gray-500">{{ formatTime(item.startTime) }}</span>
                  <TeamLogo :src="item.opponentLogo" :name="item.opponent" />
                  <span class="flex-1 min-w-0">
                    <span class="block truncate text-white">{{ item.opponent }}</span>
                    <span class="block truncate text-xs text-gray-500">{{ item.competition }}</span>
                  </span>
                  <span class="shrink-0 text-xs text-gray-500">
                    {{ item.venue === "home" ? "дома" : "в гостях" }}
                  </span>
                </div>
              </template>
            </template>

            <!-- Состав -->
            <template v-else>
              <SectionNote
                v-if="sectionState('squad')"
                :state="sectionState('squad')"
                unsupported-text="Провайдер не отдаёт состав команды."
                empty-text="Состав команды пока не объявлен."
              />
              <div v-else class="grid gap-4 md:grid-cols-3">
                <div
                  v-for="group in squadGroups"
                  :key="group.title"
                  class="bg-flashscore-dark rounded-lg p-4"
                >
                  <h4 class="text-white font-medium mb-3">
                    {{ group.title }}
                    <span class="text-sm text-gray-500">({{ group.players.length }})</span>
                  </h4>
                  <div class="space-y-2">
                    <div
                      v-for="(player, index) in group.players"
                      :key="`${player.name}-${index}`"
                      class="flex items-center gap-2 text-sm"
                    >
                      <span class="w-8 shrink-0 text-right text-gray-500 tabular-nums">
                        {{ player.number ?? "" }}
                      </span>
                      <span class="flex-1 min-w-0">
                        <span class="block truncate text-gray-200">{{ player.name }}</span>
                        <span class="block truncate text-xs text-gray-500">{{ playerMeta(player) }}</span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </template>
          </div>

          <div class="px-4 py-3 border-t border-gray-700 text-xs text-gray-500">
            Источник: {{ providerLabel }}
          </div>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { Loader, RefreshCw, X } from "lucide-vue-next";
import { useTeamStore } from "../stores/teamStore";
import SectionNote from "./SectionNote.vue";
import TeamLogo from "./TeamLogo.vue";

const props = defineProps({
  // id команды: fb_<id>, nhl-<abbrev>, khl_<id>
  teamId: {
    type: String,
    required: true,
  },
});

const emit = defineEmits(["close", "open-match"]);

const teamStore = useTeamStore();
const activeTab = ref("results");

const profile = computed(() => teamStore.getTeam(props.teamId));
const loading = computed(() => teamStore.isLoading(props.teamId));
// Ошибку показываем только когда профиля нет — иначе перекрыли бы данные.
const error = computed(() => (profile.value ? null : teamStore.error));

const load = () => teamStore.fetchTeam(props.teamId);
const reload = () => teamStore.fetchTeam(props.teamId, { force: true });

watch(
  () => props.teamId,
  (id) => {
    if (id) load();
  },
  { immediate: true },
);

const team = computed(() => profile.value?.team ?? {});
const results = computed(() => profile.value?.results ?? []);
const calendar = computed(() => profile.value?.calendar ?? []);
const squadGroups = computed(() =>
  (profile.value?.squad?.groups ?? []).filter(
    (group) => group.players?.length > 0,
  ),
);
const squadSize = computed(() =>
  squadGroups.value.reduce((total, group) => total + group.players.length, 0),
);

// Подзаголовок шапки: турнир, дивизион, конференция, город — что есть.
const subtitle = computed(() =>
  [
    ...new Set(
      [
        profile.value?.league,
        team.value.division,
        team.value.conference,
        team.value.location,
      ].filter(Boolean),
    ),
  ].join(" · "),
);

// Итог сезона: показываем только те поля, которые провайдер реально отдал.
const recordChips = computed(() => {
  const record = team.value.record;
  if (!record) return [];

  return [
    { label: "И", value: record.played },
    { label: "В", value: record.wins },
    { label: "Н", value: record.draws },
    { label: "П", value: record.losses },
    { label: "ОТ", value: record.otLosses },
    { label: "О", value: record.points },
    { label: "Ш", value: `${record.goalsFor ?? 0}:${record.goalsAgainst ?? 0}` },
  ].filter(
    (chip) =>
      chip.value !== null && chip.value !== undefined && chip.value !== "",
  );
});

const tabs = computed(() => [
  { id: "results", name: `Результаты (${results.value.length})` },
  { id: "calendar", name: `Календарь (${calendar.value.length})` },
  { id: "squad", name: `Состав (${squadSize.value})` },
]);

const providerLabel = computed(() => {
  const raw = profile.value?.fetchedAt;
  const date = raw ? new Date(raw) : null;
  const when =
    date && !Number.isNaN(date.getTime())
      ? date.toLocaleString("ru-RU", {
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "—";

  return `${profile.value?.provider ?? "—"} · обновлено ${when}`;
});

// Раздел пуст: "unsupported" — провайдер не отдаёт его в принципе,
// "empty" — обычно отдаёт, но для этой команды данных нет.
const sectionState = (name) => {
  if (!profile.value) return "empty";
  if ((profile.value.unsupported ?? []).includes(name)) return "unsupported";
  if ((profile.value.degraded ?? []).includes(name)) return "empty";
  return "";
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

// Возраст в родительном падеже: «22 года», «33 лет».
const ageLabel = (age) => {
  const tail = age % 100;
  const last = age % 10;

  if (tail >= 11 && tail <= 14) return `${age} лет`;
  if (last === 1) return `${age} год`;
  if (last >= 2 && last <= 4) return `${age} года`;
  return `${age} лет`;
};

const playerMeta = (player) => {
  const points =
    player.goals || player.assists
      ? `${player.goals ?? 0}+${player.assists ?? 0}`
      : "";

  return [
    player.position,
    player.age ? ageLabel(player.age) : "",
    player.country,
    points,
  ]
    .filter(Boolean)
    .join(" · ");
};

// Клик по строке открывает матч в Match Center (если провайдер дал id матча).
const openMatch = (item) => {
  if (!item?.matchId) return;
  emit("open-match", item.matchId);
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

const formatTime = (date) => {
  if (!date) return "";
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return "";

  return value.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
};
</script>

