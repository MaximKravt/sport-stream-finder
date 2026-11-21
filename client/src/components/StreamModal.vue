<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div class="bg-flashscore-darker rounded-lg shadow-2xl w-full max-w-5xl max-h-[90vh] overflow-hidden flex flex-col">
        <div class="flex items-center justify-between p-4 border-b border-gray-700">
          <div>
            <h2 class="text-xl font-bold text-white">{{ match.homeTeam }} vs {{ match.awayTeam }}</h2>
            <p class="text-sm text-gray-400">{{ match.league }}</p>
          </div>
          <button @click="$emit('close')" class="p-2 hover:bg-flashscore-dark rounded-lg transition-colors">
            <X class="w-6 h-6" />
          </button>
        </div>

        <div class="flex-1 overflow-y-auto p-4">
          <!-- Матч завершён: плеер автоматически скрыт -->
          <div
            v-if="watchPhase === 'finished'"
            class="mb-6 bg-flashscore-dark border border-gray-700 rounded-lg p-6 text-center"
          >
            <CheckCircle class="w-12 h-12 mx-auto mb-3 text-gray-500" />
            <h3 class="text-lg font-semibold text-white mb-1">Матч завершён</h3>
            <p class="text-sm text-gray-400">
              Прямая трансляция закрыта автоматически.
            </p>
          </div>

          <!-- До старта: обратный отсчёт до автоматического показа плеера -->
          <div
            v-else-if="!isWatchable"
            class="mb-6 bg-flashscore-dark border border-gray-700 rounded-lg p-6 text-center"
          >
            <Clock class="w-12 h-12 mx-auto mb-3 text-flashscore-accent" />
            <h3 class="text-lg font-semibold text-white mb-1">
              Плеер откроется автоматически
            </h3>
            <p class="text-sm text-gray-400 mb-3">За 15 минут до начала матча</p>
            <p class="text-3xl font-bold text-flashscore-accent">{{ countdownText }}</p>
            <p v-if="startLabel" class="text-sm text-gray-500 mt-2">
              Начало: {{ startLabel }}
            </p>
          </div>

          <!-- Окно эфира открыто (матч идёт или вот-вот начнётся): плеер -->
          <div v-else class="mb-6">
            <div v-if="selectedStream" class="bg-black rounded-lg overflow-hidden aspect-video">
              <video v-if="isHLSStream" ref="videoPlayer" class="w-full h-full" controls autoplay></video>
              <div v-else-if="isAcestreamLink" class="flex flex-col items-center justify-center h-full text-white p-8">
                <Tv class="w-16 h-16 mb-4 text-flashscore-accent" />
                <h3 class="text-xl font-bold mb-2">Acestream</h3>
                <p class="text-gray-400 mb-4 text-center">Для просмотра используйте Ace Player</p>
                <div class="bg-flashscore-dark p-3 rounded-lg mb-4 font-mono text-sm break-all">{{ acestreamId }}</div>
                <button @click="openAcestream" class="px-6 py-3 bg-flashscore-accent hover:bg-flashscore-accent/80 rounded-lg font-medium transition-colors">
                  Открыть в Ace Player
                </button>
              </div>
              <!-- Источник запрещает встраивание (X-Frame-Options) — только новая вкладка -->
              <div v-else-if="isExternalLink" class="flex flex-col items-center justify-center h-full text-white p-8">
                <Tv class="w-16 h-16 mb-4 text-flashscore-accent" />
                <h3 class="text-lg font-bold mb-2 text-center">{{ selectedStream.title }}</h3>
                <p class="text-sm text-gray-400 mb-4 text-center">Источник не разрешает встраивание — плеер откроется в новой вкладке</p>
                <a :href="selectedStream.url" target="_blank" rel="noopener noreferrer"
                  class="px-6 py-3 bg-flashscore-accent hover:bg-flashscore-accent/80 rounded-lg font-medium transition-colors">
                  Открыть трансляцию
                </a>
              </div>
              <iframe v-else-if="isIframeStream" :src="selectedStream.url" class="w-full h-full" allowfullscreen allow="autoplay; encrypted-media"></iframe>
              <div v-else class="flex items-center justify-center h-full text-gray-400">
                <p>Неподдерживаемый формат трансляции</p>
              </div>
            </div>
            <div
              v-else
              class="bg-flashscore-dark border border-dashed border-gray-600 rounded-lg aspect-video flex flex-col items-center justify-center text-gray-400 p-6"
            >
              <Loader2 v-if="matchesStore.resolvingStreams" class="w-12 h-12 mb-2 text-flashscore-accent animate-spin" />
              <Tv v-else class="w-12 h-12 mb-2 opacity-50" />
              <p class="text-center">
                {{ matchesStore.resolvingStreams ? "Ищем трансляцию для этого матча…" : "Трансляция для этого матча ещё не найдена." }}
              </p>
            </div>
            <div v-if="selectedStream" class="mt-2 flex items-center text-sm text-gray-400">
              <span class="flex items-center space-x-2">
                <span v-if="watchPhase === 'live'" class="flex items-center space-x-1 text-live-green font-semibold">
                  <span class="w-2 h-2 bg-live-red rounded-full animate-pulse-live"></span>
                  <span>LIVE</span>
                </span>
                <span>{{ selectedStream.title }}</span>
              </span>
            </div>
          </div>

          <div class="mb-6">
            <h3 class="text-lg font-semibold text-white mb-3 flex items-center space-x-2">
              <Tv class="w-5 h-5" />
              <span>Доступные трансляции</span>
            </h3>
            <div v-if="availableStreams.length === 0" class="text-center py-8 text-gray-400">
              <Tv class="w-12 h-12 mx-auto mb-2 opacity-50" />
              <p>Нет доступных трансляций</p>
            </div>
            <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-2">
              <button v-for="stream in availableStreams" :key="stream.id || stream.url" @click="selectStream(stream)"
                :class="['p-3 rounded-lg text-left transition-all duration-200 border-2', selectedStream?.url === stream.url ? 'bg-flashscore-accent border-flashscore-accent text-white' : 'bg-flashscore-dark border-gray-700 text-gray-300 hover:border-flashscore-accent']">
                <div class="flex items-center space-x-2">
                  <Play class="w-4 h-4" />
                  <span class="font-medium">{{ stream.title }}</span>
                </div>
              </button>
            </div>
          </div>

        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { X, Tv, Play, Clock, CheckCircle, Loader2 } from "lucide-vue-next";
import { useMatchesStore } from "../stores/matchesStore";
import { useNow } from "../utils/useNow";
import {
  getWatchPhase,
  isWatchable as isMatchWatchable,
  getMinutesToStart,
  formatCountdown,
} from "../utils/matchTime";
import Hls from "hls.js";

const props = defineProps({
  match: {
    type: Object,
    required: true,
  },
});

defineEmits(["close"]);

const matchesStore = useMatchesStore();

const selectedStream = ref(null);
const videoPlayer = ref(null);
const hlsInstance = ref(null);

const availableStreams = computed(() => {
  return matchesStore.getStreamsForMatch(props.match.id);
});

const now = useNow();

// Окно автоматического просмотра: открывается за 15 минут до старта,
// закрывается сразу после завершения матча.
const watchPhase = computed(() => getWatchPhase(props.match, now.value));
const isWatchable = computed(() => isMatchWatchable(props.match, now.value));
const minutesToStart = computed(() => getMinutesToStart(props.match, now.value));
const countdownText = computed(() => formatCountdown(minutesToStart.value));

const startLabel = computed(() => {
  if (!props.match.startTime) return "";

  const date = new Date(props.match.startTime);
  if (Number.isNaN(date.getTime())) return "";

  return date.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
});

const isHLSStream = computed(() => {
  return selectedStream.value?.url?.includes(".m3u8");
});

const isIframeStream = computed(() => {
  return (
    selectedStream.value?.url?.startsWith("http") &&
    !selectedStream.value?.url?.includes(".m3u8") &&
    !selectedStream.value?.url?.startsWith("acestream://")
  );
});

const isAcestreamLink = computed(() => {
  return selectedStream.value?.url?.startsWith("acestream://");
});

// Найденные провайдерами источники с запретом встраивания (kind: "link") —
// их можно только открыть в новой вкладке.
const isExternalLink = computed(() => selectedStream.value?.kind === "link");

const acestreamId = computed(() => {
  if (isAcestreamLink.value) {
    return selectedStream.value.url.replace("acestream://", "");
  }
  return "";
});

const selectStream = (stream) => {
  selectedStream.value = stream;
};

const openAcestream = () => {
  window.location.href = selectedStream.value.url;
};

const destroyPlayer = () => {
  if (hlsInstance.value) {
    hlsInstance.value.destroy();
    hlsInstance.value = null;
  }

  if (videoPlayer.value) {
    videoPlayer.value.pause?.();
    videoPlayer.value.removeAttribute?.("src");
  }
};

// Подключаем HLS только когда открыто окно эфира — до старта плеер не грузит
// поток, а после завершения он гасится.
const initHlsIfNeeded = () => {
  const stream = selectedStream.value;
  if (!stream?.url?.includes(".m3u8")) return;

  // Гарантируем один экземпляр плеера, даже если переключение потока и открытие
  // окна эфира произошли в одном тике.
  destroyPlayer();

  setTimeout(() => {
    if (!videoPlayer.value || !isWatchable.value) return;

    if (Hls.isSupported()) {
      hlsInstance.value = new Hls();
      hlsInstance.value.loadSource(stream.url);
      hlsInstance.value.attachMedia(videoPlayer.value);
    } else if (videoPlayer.value.canPlayType("application/vnd.apple.mpegurl")) {
      videoPlayer.value.src = stream.url;
    }
  }, 100);
};

// Пересоздаём плеер при смене выбранной трансляции.
watch(
  () => selectedStream.value,
  () => {
    if (isWatchable.value) {
      initHlsIfNeeded();
    } else {
      destroyPlayer();
    }
  }
);

// Автоматический подбор трансляции: как только доступный поток появился, плеер
// запускает его сам, без ручного выбора. Если выбранный поток удалили — берём
// следующий доступный.
watch(
  availableStreams,
  (streams) => {
    const stillAvailable = streams.some(
      (s) => s.url === selectedStream.value?.url
    );

    if (!stillAvailable) {
      selectedStream.value = streams[0] ?? null;
    }
  },
  { immediate: true }
);

// Окно эфира открылось — запускаем плеер; матч завершился — гасим и скрываем.
// Заодно просим сервер подобрать трансляции (LiveBall / Sportcast), но только
// когда просмотр действительно доступен.
watch(isWatchable, (isOpen) => {
  if (isOpen) {
    matchesStore.resolveStreams(props.match);
    initHlsIfNeeded();
  } else {
    destroyPlayer();
  }
});

onMounted(() => {
  if (isWatchable.value) {
    matchesStore.resolveStreams(props.match);
  }
});

onUnmounted(() => {
  destroyPlayer();
});
</script>
