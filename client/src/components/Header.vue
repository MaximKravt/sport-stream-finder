<template>
  <header class="bg-flashscore-darker shadow-lg sticky top-0 z-50">
    <div class="container mx-auto px-4 min-h-16 flex items-center">
      <div class="flex items-center justify-between w-full gap-3 lg:gap-6">
        <div class="flex items-center space-x-4 shrink-0">
          <div class="flex items-center space-x-2">
            <Trophy class="w-8 h-8 text-flashscore-accent" />
            <h1 class="text-2xl font-bold text-white">Flashscore</h1>
          </div>
          <span class="text-gray-400 text-sm hidden xl:inline">
            Прямые трансляции спортивных матчей
          </span>
        </div>

        <!-- Глобальный поиск: ищет по матчам, командам и турнирам сразу и
             открывает нужный экран — профиль команды, Match Center или
             турнирную таблицу. Скрыт только на телефонах: в шапке там нет
             места, а само приложение рассчитано на широкий экран. -->
        <div class="hidden sm:flex flex-1 min-w-0 justify-center">
          <SearchBox
            @open-team="$emit('open-team', $event)"
            @open-details="$emit('open-details', $event)"
            @open-standings="$emit('open-standings', $event)"
          />
        </div>

        <div class="flex items-center space-x-4 shrink-0">
          <!-- Live Indicator -->
          <div v-if="liveCount > 0" class="flex items-center space-x-2 bg-live-red/20 px-3 py-1 rounded-full">
            <div class="w-2 h-2 bg-live-red rounded-full animate-pulse-live"></div>
            <span class="text-live-red font-semibold text-sm">{{ liveCount }} LIVE</span>
          </div>

          <!-- Standings -->
          <button
            @click="$emit('open-standings')"
            class="flex items-center space-x-2 px-3 py-2 hover:bg-flashscore-dark rounded-lg transition-colors text-gray-300 hover:text-white"
            title="Турнирные таблицы"
          >
            <Table2 class="w-5 h-5" />
            <span class="text-sm font-medium hidden lg:inline">Таблицы</span>
          </button>

          <!-- Push Toggle -->
          <PushToggle />

          <!-- Refresh Button: обновление тихое — иконка не крутится,
               кнопка не блокируется, фоновый опрос раз в 30 сек незаметен. -->
          <button
            @click="handleRefresh()"
            class="p-2 hover:bg-flashscore-dark rounded-lg transition-colors"
            title="Обновить матчи"
          >
            <RefreshCw class="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  </header>
</template>

<script setup>
import { computed, onMounted } from "vue";
import { RefreshCw, Table2, Trophy } from "lucide-vue-next";
import { useMatchesStore } from "../stores/matchesStore";
import PushToggle from "./PushToggle.vue";
import SearchBox from "./SearchBox.vue";

// open-team и open-details приходят из глобального поиска: результат открывает
// профиль команды или Match Center на уровне App.vue.
defineEmits(["open-standings", "open-team", "open-details"]);

const matchesStore = useMatchesStore();

const liveCount = computed(() => matchesStore.liveMatches.length);

// silent — фоновый опрос: индикаторы загрузки не показываем, данные просто
// подменяются в сторе, когда на сервере что-то изменилось.
const handleRefresh = async ({ silent = false } = {}) => {
  await matchesStore.fetchMatches({ silent });
  await matchesStore.fetchStreams();
};

onMounted(() => {
  handleRefresh();
  // Автообновление каждые 30 секунд проходит незаметно для пользователя:
  // без спиннеров, блокировки кнопок и мигания списка.
  setInterval(() => handleRefresh({ silent: true }), 30000);
});
</script>
