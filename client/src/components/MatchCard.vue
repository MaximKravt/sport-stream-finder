<template>
  <div
    @click="emitOpenDetails"
    :class="[
      'bg-flashscore-darker rounded-lg p-4 transition-all duration-200 hover:shadow-xl border-l-4 cursor-pointer',
      match.status === 'LIVE' ? 'border-live-green' : match.status === 'FINISHED' ? 'border-gray-600' : 'border-gray-700',
    ]"
  >
    <div class="flex items-center justify-between">
      <!-- Left: Teams and Score -->
      <div class="flex-1">
        <div class="flex items-center space-x-3 mb-2">
          <!-- Status Badge -->
          <div
            :class="[
              'px-2 py-1 rounded text-xs font-semibold',
              match.status === 'LIVE'
                ? 'bg-live-green/20 text-live-green'
                : match.status === 'FINISHED'
                ? 'bg-gray-700 text-gray-400'
                : 'bg-blue-900/20 text-blue-400',
            ]"
          >
            {{ statusText }}
          </div>

          <!-- Period Info -->
          <span v-if="match.period" class="text-xs text-gray-400">
            {{ match.period }}
          </span>
        </div>

        <!-- Teams -->
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2 min-w-0">
              <TeamLogo
                :src="match.homeTeamLogo"
                :name="match.homeTeam"
                size="w-6 h-6"
                text="text-xs"
              />
              <!-- Клик по названию команды открывает её профиль (результаты,
                   календарь, состав); без id команды это обычный текст. -->
              <button
                v-if="match.homeTeamId"
                @click.stop="emit('open-team', match.homeTeamId)"
                class="text-white font-medium text-left truncate hover:text-flashscore-accent transition-colors"
                title="Профиль команды: результаты, календарь, состав"
              >
                {{ match.homeTeam }}
              </button>
              <span v-else class="text-white font-medium truncate">{{ match.homeTeam }}</span>
            </div>
            <span
              :class="[
                'text-2xl font-bold ml-4',
                match.status === 'LIVE' ? 'text-live-green' : 'text-white',
              ]"
            >
              {{ match.homeScore }}
            </span>
          </div>
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2 min-w-0">
              <TeamLogo
                :src="match.awayTeamLogo"
                :name="match.awayTeam"
                size="w-6 h-6"
                text="text-xs"
              />
              <button
                v-if="match.awayTeamId"
                @click.stop="emit('open-team', match.awayTeamId)"
                class="text-white font-medium text-left truncate hover:text-flashscore-accent transition-colors"
                title="Профиль команды: результаты, календарь, состав"
              >
                {{ match.awayTeam }}
              </button>
              <span v-else class="text-white font-medium truncate">{{ match.awayTeam }}</span>
            </div>
            <span
              :class="[
                'text-2xl font-bold ml-4',
                match.status === 'LIVE' ? 'text-live-green' : 'text-white',
              ]"
            >
              {{ match.awayScore }}
            </span>
          </div>
        </div>

        <!-- Start Time + окно прямого эфира -->
        <div class="mt-2 flex flex-wrap items-center gap-x-2 text-xs">
          <span class="text-gray-400">{{ formatTime(match.startTime) }}</span>
          <span
            v-if="watchHint"
            :class="[
              'font-medium',
              watchPhase === 'live'
                ? 'text-live-green'
                : watchPhase === 'soon'
                ? 'text-flashscore-accent'
                : 'text-gray-500',
            ]"
          >
            • {{ watchHint }}
          </span>
        </div>
      </div>

      <!-- Right: Actions -->
      <div class="flex flex-col items-end space-y-2 ml-4">
        <!-- Favorite Button -->
        <button
          @click.stop="toggleFavorite"
          class="p-2 hover:bg-flashscore-dark rounded-lg transition-colors"
          :title="isFavorite ? 'Удалить из избранного' : 'Добавить в избранное'"
        >
          <Star
            :class="['w-5 h-5', isFavorite ? 'text-yellow-400' : 'text-gray-500']"
            :fill="isFavorite ? 'currentColor' : 'none'"
          />
        </button>

        <!-- Match Center: детали матча доступны всегда, даже после финального свистка -->
        <button
          @click.stop="emitOpenDetails"
          class="flex items-center space-x-2 px-4 py-2 rounded-lg bg-flashscore-dark hover:bg-flashscore-dark/70 text-gray-300 transition-colors"
          title="Статистика, ход матча, очные встречи"
        >
          <BarChart3 class="w-4 h-4" />
          <span class="text-sm font-medium">Детали</span>
        </button>

        <!-- Stream Button -->
        <button
          @click.stop="emitOpenStream"
          :disabled="watchPhase === 'finished'"
          :class="[
            'flex items-center space-x-2 px-4 py-2 rounded-lg transition-colors',
            watchPhase === 'finished'
              ? 'bg-gray-700 text-gray-400 cursor-not-allowed'
              : watchable
              ? 'bg-flashscore-accent hover:bg-flashscore-accent/80 text-white'
              : 'bg-blue-900/40 hover:bg-blue-900/60 text-blue-200',
          ]"
        >
          <Tv class="w-4 h-4" />
          <span class="text-sm font-medium">{{ watchButtonLabel }}</span>
          <span v-if="streamCount > 0" class="bg-white/20 px-2 py-0.5 rounded-full text-xs">
            {{ streamCount }}
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from "vue";
import { Star, Tv, BarChart3 } from "lucide-vue-next";
import { useMatchesStore } from "../stores/matchesStore";
import { useNow } from "../utils/useNow";
import TeamLogo from "./TeamLogo.vue";
import {
  getWatchPhase,
  isWatchable,
  getMinutesToStart,
  formatCountdown,
} from "../utils/matchTime";

const props = defineProps({
  match: {
    type: Object,
    required: true,
  },
});

const emit = defineEmits(["open-stream", "open-details", "open-team"]);

const matchesStore = useMatchesStore();
const now = useNow();

const isFavorite = computed(() => matchesStore.isFavorite(props.match.id));

// Счётчик учитывает и записи из db.json, и найденные сервером трансляции.
const streamCount = computed(() => {
  return matchesStore.getStreamsForMatch(props.match.id).length;
});

// Окно автоматического просмотра: доступно за 15 минут до старта и
// скрывается по завершении матча.
const watchPhase = computed(() => getWatchPhase(props.match, now.value));
const watchable = computed(() => isWatchable(props.match, now.value));
const minutesToStart = computed(() => getMinutesToStart(props.match, now.value));

const watchHint = computed(() => {
  if (watchPhase.value === "live") return "матч в эфире";
  if (watchPhase.value === "finished") return "трансляция завершена";
  if (watchPhase.value === "upcoming" || watchPhase.value === "soon") {
    return `эфир через ${formatCountdown(minutesToStart.value)}`;
  }
  return "";
});

const watchButtonLabel = computed(() => {
  if (watchPhase.value === "finished") return "Завершён";
  if (watchPhase.value === "upcoming") return "Скоро";
  return "Смотреть";
});

const statusText = computed(() => {
  const statusMap = {
    LIVE: "В ЭФИРЕ",
    FINISHED: "ЗАВЕРШЕН",
    UPCOMING: "СКОРО",
  };
  return statusMap[props.match.status] || props.match.status;
});

const toggleFavorite = () => {
  matchesStore.toggleFavorite(props.match.id);
};

// Клик по карточке или кнопке «Детали» открывает Match Center: статистика и
// ход матча доступны и после финального свистка.
const emitOpenDetails = () => {
  emit("open-details");
};

// Плеер открывается только в окне эфира: для завершённых матчей он закрыт.
const emitOpenStream = () => {
  if (watchPhase.value === "finished") return;
  emit("open-stream");
};

const formatTime = (date) => {
  if (!date) return "Время не указано";
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "Время не указано";
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
};
</script>
