<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div class="bg-flashscore-darker rounded-lg shadow-2xl w-full max-w-5xl max-h-[90vh] overflow-hidden flex flex-col">
        <div class="flex items-center justify-between p-4 border-b border-gray-700">
          <div class="min-w-0">
            <h2 class="text-xl font-bold text-white">{{ match.homeTeam }} vs {{ match.awayTeam }}</h2>
            <p class="flex items-center gap-2 text-sm text-gray-400">
              <!-- Логотип турнира рядом с названием лиги (без картинки — кружок
                   с инициалами). -->
              <TeamLogo
                :src="match.leagueLogo"
                :name="match.league"
                size="w-4 h-4"
                text="text-[8px]"
              />
              <span>{{ match.league }}</span>
            </p>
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
            <div v-if="selectedStream" class="relative bg-black rounded-lg overflow-hidden aspect-video">
              <video
                v-if="isHLSStream"
                ref="videoPlayer"
                class="w-full h-full"
                controls
                autoplay
                playsinline
                @volumechange="syncMuted"
              ></video>
              <div v-else-if="isAcestreamLink" class="flex flex-col items-center justify-center h-full text-white p-8">
                <Tv class="w-16 h-16 mb-4 text-flashscore-accent" />
                <h3 class="text-xl font-bold mb-2">Acestream</h3>
                <p class="text-gray-400 mb-4 text-center">Для просмотра используйте Ace Player</p>
                <div class="bg-flashscore-dark p-3 rounded-lg mb-4 font-mono text-sm break-all">{{ acestreamId }}</div>
                <button @click="openAcestream" class="px-6 py-3 bg-flashscore-accent hover:bg-flashscore-accent/80 rounded-lg font-medium transition-colors">
                  Открыть в Ace Player
                </button>
              </div>
              <!-- Внешняя страница (kind: "link"): сайт запрещает встраивание
                   (X-Frame-Options) или это ссылка на поиск трансляций — в обоих
                   случаях открываем в новой вкладке. -->
              <div v-else-if="isExternalLink" class="flex flex-col items-center justify-center h-full text-white p-8">
                <Tv class="w-16 h-16 mb-4 text-flashscore-accent" />
                <h3 class="text-lg font-bold mb-2 text-center">{{ selectedStream.title }}</h3>
                <p class="text-sm text-gray-400 mb-4 text-center">Это внешняя страница с трансляцией — она откроется в новой вкладке</p>
                <a :href="selectedStream.url" target="_blank" rel="noopener noreferrer"
                  class="px-6 py-3 bg-flashscore-accent hover:bg-flashscore-accent/80 rounded-lg font-medium transition-colors">
                  Открыть трансляцию
                </a>
              </div>
              <iframe v-else-if="isIframeStream" :src="playerUrl" class="w-full h-full" allowfullscreen allow="autoplay; encrypted-media"></iframe>
              <div v-else class="flex items-center justify-center h-full text-gray-400">
                <p>Неподдерживаемый формат трансляции</p>
              </div>

              <!-- HLS: поток не открылся (зеркало не отвечает, манифест пуст) -->
              <div
                v-if="isHLSStream && hlsError"
                class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/85 p-6 text-center"
              >
                <AlertTriangle class="w-10 h-10 text-flashscore-accent" />
                <p class="max-w-md text-sm text-gray-300">{{ hlsError }}</p>
                <button
                  @click="retryPlayback"
                  class="px-5 py-2 bg-flashscore-accent hover:bg-flashscore-accent/80 rounded-lg font-medium text-white transition-colors"
                >
                  Повторить
                </button>
              </div>

              <!-- Браузер не дал автозапуск со звуком: стартуем без звука -->
              <button
                v-else-if="isHLSStream && audioMuted"
                @click="unmute"
                class="absolute bottom-14 right-3 flex items-center gap-2 rounded-lg bg-black/70 px-3 py-2 text-sm text-white hover:bg-black/90 transition-colors"
              >
                <VolumeX class="w-4 h-4" />
                Включить звук
              </button>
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
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from "vue";
import { X, Tv, Play, Clock, CheckCircle, Loader2, AlertTriangle, VolumeX } from "lucide-vue-next";
import { useMatchesStore } from "../stores/matchesStore";
import { useNow } from "../utils/useNow";
import TeamLogo from "./TeamLogo.vue";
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

// API-сервер — тот же, что у сторов: прокси плеера живёт на нём.
const API_ORIGIN = "http://localhost:3000";

const selectedStream = ref(null);
const videoPlayer = ref(null);
const hlsInstance = ref(null);

// Плеер HLS: ошибка потока (показывается поверх видео) и признак того, что
// автозапуск со звуком не разрешён и видео идёт без звука.
const hlsError = ref("");
const audioMuted = ref(false);

// Какой адрес играть: сначала наш прокси (CORS/Referer/mixed content), при
// отказе — прямая ссылка зеркала. Переключатель сбрасывается на каждом новом
// потоке.
const useDirectSource = ref(false);

// Настройки hls.js: живой эфир, поэтому буфер небольшой, а таймауты — щедрые:
// зеркала телеканалов отвечают медленнее обычных CDN.
const HLS_CONFIG = {
  enableWorker: true,
  lowLatencyMode: false,
  backBufferLength: 30,
  liveDurationInfinity: true,
  manifestLoadingTimeOut: 10000,
  levelLoadingTimeOut: 10000,
  fragLoadingTimeOut: 20000,
};

const availableStreams = computed(() => {
  return matchesStore.getStreamsForMatch(props.match.id);
});

// Адрес для <iframe>: если провайдер отдал embedUrl (LiveBall), открываем матч
// через наш прокси — тогда в кадре виден только матч, а не вся страница сайта.
const playerUrl = computed(() => {
  const stream = selectedStream.value;
  if (!stream) return null;

  return stream.embedUrl ? `${API_ORIGIN}${stream.embedUrl}` : stream.url;
});

// Адрес для <video>: сервер отдаёт playUrl — наш HLS-прокси. Он нужен, потому
// что зеркала каналов не всегда пускают браузер (CORS, Referer, http на
// https-странице). Если прокси не справился, плеер один раз пробует прямой
// адрес зеркала.
const playbackUrl = computed(() => {
  const stream = selectedStream.value;
  if (!stream) return null;
  if (!stream.playUrl) return stream.url;

  return useDirectSource.value ? stream.url : `${API_ORIGIN}${stream.playUrl}`;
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
  const stream = selectedStream.value;
  if (!stream) return false;

  // playUrl сервер добавляет только к HLS-потокам; расширение проверяем на
  // случай прямой ссылки без прокси (STREAM_HLS_PROXY=0).
  return Boolean(stream.playUrl) || Boolean(stream.url?.includes(".m3u8"));
});

const isIframeStream = computed(() => {
  const url = playerUrl.value;

  return (
    Boolean(url) &&
    url.startsWith("http") &&
    !url.includes(".m3u8") &&
    !url.startsWith("acestream://")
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
    // Без load() браузер продолжает держать буфер прошлого потока.
    videoPlayer.value.load?.();
  }
};

// Автозапуск со звуком браузер разрешает не всегда: если play() отклонён,
// стартуем без звука и показываем кнопку «Включить звук».
const playVideo = () => {
  const video = videoPlayer.value;
  if (!video) return;

  const attempt = video.play();
  if (!attempt?.catch) return;

  attempt.catch(() => {
    video.muted = true;
    audioMuted.value = true;
    video.play().catch(() => {});
  });
};

const syncMuted = () => {
  audioMuted.value = Boolean(videoPlayer.value?.muted);
};

const unmute = () => {
  if (!videoPlayer.value) return;

  videoPlayer.value.muted = false;
  audioMuted.value = false;
  videoPlayer.value.play().catch(() => {});
};

// Счётчики восстановления: одна попытка на каждый тип ошибки, иначе плеер
// зациклится на заведомо мёртвом зеркале.
let mediaRecoveries = 0;
let networkRestarts = 0;
let triedDirectSource = false;

// Прокси не справился — пробуем прямую ссылку зеркала (и наоборот).
const switchSource = () => {
  if (!selectedStream.value?.playUrl || triedDirectSource) return false;

  triedDirectSource = true;
  useDirectSource.value = !useDirectSource.value;
  // resetSource: false — иначе инициализация вернёт адрес прокси и цикл
  // «прокси → зеркало → прокси» повторится.
  initHlsIfNeeded({ resetSource: false });
  return true;
};

const startPlayback = (url) => {
  const video = videoPlayer.value;
  if (!video || !url) return;

  hlsError.value = "";

  if (Hls.isSupported()) {
    const hls = new Hls(HLS_CONFIG);
    hlsInstance.value = hls;

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      mediaRecoveries = 0;
      networkRestarts = 0;
      playVideo();
    });

    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;

      // Сбой декодера лечится перезапуском медиаисточника.
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
        mediaRecoveries += 1;
        hls.recoverMediaError();
        return;
      }

      // Сеть: сначала второй адрес (прокси ↔ прямое зеркало), затем одна
      // перезагрузка манифеста.
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        if (switchSource()) return;
        if (networkRestarts < 1) {
          networkRestarts += 1;
          hls.startLoad();
          return;
        }
      }

      hlsError.value =
        "Трансляция не открылась: поток не отвечает. Попробуйте повторить или выбрать другой источник.";
    });

    hls.loadSource(url);
    hls.attachMedia(video);
    return;
  }

  // Safari и iOS играют HLS сами, без hls.js.
  if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = url;
    playVideo();
    return;
  }

  hlsError.value = "Этот браузер не поддерживает HLS. Откройте трансляцию в Chrome, Edge или Safari.";
};

// Подключаем HLS только когда открыто окно эфира — до старта плеер не грузит
// поток, а после завершения он гасится.
const initHlsIfNeeded = async ({ resetSource = true } = {}) => {
  if (!isHLSStream.value) return;

  destroyPlayer();
  hlsError.value = "";
  mediaRecoveries = 0;
  networkRestarts = 0;

  // Новый поток всегда начинается с прокси; переключение адреса внутри
  // ошибки сети (resetSource: false) сохраняет выбранный источник.
  if (resetSource) {
    triedDirectSource = false;
    useDirectSource.value = false;
  }

  // Ждём, пока Vue отрисует <video> для нового потока.
  await nextTick();
  if (!isWatchable.value) return;

  startPlayback(playbackUrl.value);
};

// Повтор после ошибки: начинаем заново с прокси.
const retryPlayback = () => {
  hlsError.value = "";
  initHlsIfNeeded();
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

// Поток по умолчанию: первый доступный. Сервер уже упорядочил список так, что
// эфир телеканала, сверенный с программой передач, идёт раньше остальных, —
// «Матч ТВ» к произвольному матчу больше не подставляется вовсе.
const pickDefaultStream = (streams) => streams[0] ?? null;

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
      selectedStream.value = pickDefaultStream(streams);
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
