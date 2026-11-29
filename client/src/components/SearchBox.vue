<template>
  <!-- Глобальный поиск: ищет по уже загруженной ленте (матчи, команды, турниры)
       и открывает нужный экран — профиль команды, Match Center или таблицу. -->
  <div ref="root" class="relative w-full max-w-xl">
    <div
      class="flex items-center gap-2 h-10 px-3 bg-flashscore-dark rounded-lg border border-transparent focus-within:border-flashscore-accent/60 transition-colors"
    >
      <Search class="w-4 h-4 text-gray-400 shrink-0" />

      <input
        ref="inputRef"
        v-model="query"
        type="text"
        role="combobox"
        aria-label="Поиск матчей, команд и турниров"
        :aria-expanded="isOpen && isQueryReady"
        aria-controls="global-search-results"
        autocomplete="off"
        class="w-full min-w-0 bg-transparent text-sm text-white placeholder-gray-500 outline-none"
        placeholder="Поиск матчей, команд и турниров"
        @focus="isOpen = true"
        @keydown.down.prevent="moveActive(1)"
        @keydown.up.prevent="moveActive(-1)"
        @keydown.enter.prevent="openActive()"
        @keydown.esc="handleEscape"
      />

      <button
        v-if="query"
        type="button"
        @click="clearQuery"
        class="p-1 rounded text-gray-400 hover:text-white hover:bg-flashscore-darker transition-colors shrink-0"
        title="Очистить поиск"
      >
        <X class="w-4 h-4" />
      </button>
      <kbd
        v-else
        class="hidden lg:inline-block px-1.5 py-0.5 text-[10px] text-gray-500 bg-flashscore-darker border border-gray-700 rounded shrink-0"
      >
        Ctrl K
      </kbd>
    </div>

    <!-- Результаты: группы «Команды», «Матчи», «Турниры». Панель открывается
         только когда запрос набрал минимальную длину (2 символа). -->
    <div
      v-if="isOpen && isQueryReady"
      id="global-search-results"
      role="listbox"
      class="absolute left-0 right-0 top-full mt-2 z-50 max-h-[70vh] overflow-y-auto overscroll-contain thin-scrollbar bg-flashscore-darker border border-gray-700 rounded-lg shadow-2xl"
    >
      <div v-if="!results.length" class="px-4 py-6 text-center text-sm text-gray-400">
        Ничего не найдено: «{{ query.trim() }}»
      </div>

      <template v-else>
        <div v-for="group in groups" :key="group.id">
          <template v-if="group.items.length">
            <div class="px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              {{ group.title }}
            </div>

            <button
              v-for="item in group.items"
              :id="rowId(item)"
              :key="item.key"
              type="button"
              role="option"
              :aria-selected="item.key === activeKey"
              @click="open(item)"
              @mousemove="setActive(item)"
              :class="[
                'w-full flex items-center gap-3 px-3 py-2 text-left transition-colors',
                item.key === activeKey ? 'bg-flashscore-accent/15' : 'hover:bg-flashscore-dark',
              ]"
            >
              <!-- Команда: профиль с результатами, календарём и составом -->
              <template v-if="item.type === 'team'">
                <TeamLogo :src="item.logo" :name="item.name" size="w-6 h-6" text="text-[10px]" />
                <span class="flex-1 min-w-0">
                  <span class="block text-sm text-white truncate">{{ item.name }}</span>
                  <span class="block text-[11px] text-gray-500">
                    {{ sportLabel(item.sport) }} · профиль команды
                  </span>
                </span>
                <Shield class="w-4 h-4 text-gray-600 shrink-0" />
              </template>

              <!-- Матч: Match Center со статистикой и ходом игры -->
              <template v-else-if="item.type === 'match'">
                <span
                  :class="[
                    'px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 w-[4.5rem] text-center',
                    statusClass(item.match),
                  ]"
                >
                  {{ statusLabel(item.match) }}
                </span>
                <span class="flex-1 min-w-0">
                  <span class="block text-sm text-white truncate">
                    {{ item.match.homeTeam }} — {{ item.match.awayTeam }}
                  </span>
                  <span class="block text-[11px] text-gray-500 truncate">
                    {{ item.match.league }}
                  </span>
                </span>
                <span class="text-[11px] text-gray-400 shrink-0">{{ matchRightLabel(item.match) }}</span>
              </template>

              <!-- Турнир: турнирная таблица -->
              <template v-else>
                <TeamLogo
                  :src="item.logo"
                  :name="item.league.name"
                  size="w-6 h-6"
                  text="text-[10px]"
                  chip
                />
                <span class="flex-1 min-w-0">
                  <span class="block text-sm text-white truncate">{{ item.league.name }}</span>
                  <span class="block text-[11px] text-gray-500 truncate">
                    {{ item.league.fullName }} · турнирная таблица
                  </span>
                </span>
                <ListOrdered class="w-4 h-4 text-gray-600 shrink-0" />
              </template>
            </button>
          </template>
        </div>

        <div class="hidden sm:flex items-center gap-3 px-3 py-2 border-t border-gray-700 text-[11px] text-gray-500">
          <span>↑↓ — выбор</span>
          <span>Enter — открыть</span>
          <span>Esc — закрыть</span>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ListOrdered, Search, Shield, X } from "lucide-vue-next";
import { useMatchesStore } from "../stores/matchesStore";
import { STANDINGS_LEAGUES, useStandingsStore } from "../stores/standingsStore";
import { MIN_QUERY_LENGTH, nameMatchScore, normalizeText } from "../utils/search";
import TeamLogo from "./TeamLogo.vue";

// Клик по результату открывает соответствующий экран приложения.
const emit = defineEmits(["open-team", "open-details", "open-standings"]);

const matchesStore = useMatchesStore();
const standingsStore = useStandingsStore();

const root = ref(null);
const inputRef = ref(null);
const query = ref("");
const isOpen = ref(false);
const activeIndex = ref(0);

// Сколько результатов показывать в каждой группе: панель не должна закрывать
// весь экран, а нужное находится с первых строк.
const LIMITS = { teams: 5, matches: 6, leagues: 4 };

const SPORT_LABELS = { football: "Футбол", nhl: "NHL", khl: "КХЛ" };
const STATUS_LABELS = { LIVE: "В ЭФИРЕ", FINISHED: "ЗАВЕРШЕН", UPCOMING: "СКОРО" };
const STATUS_CLASSES = {
  LIVE: "bg-live-green/20 text-live-green",
  FINISHED: "bg-gray-700 text-gray-400",
  UPCOMING: "bg-blue-900/20 text-blue-400",
};

const isQueryReady = computed(
  () => normalizeText(query.value).length >= MIN_QUERY_LENGTH,
);

// Команды из ленты: id команды есть в карточке матча, поэтому профиль
// открывается без дополнительных запросов. Дублей нет — индекс по id.
const teams = computed(() => {
  const index = new Map();

  const add = (id, name, logo, sport) => {
    if (!id || !name || index.has(id)) return;
    index.set(id, { key: `team:${id}`, type: "team", id, name, logo, sport });
  };

  for (const match of matchesStore.matches) {
    add(match.homeTeamId, match.homeTeam, match.homeTeamLogo, match.sport);
    add(match.awayTeamId, match.awayTeam, match.awayTeamLogo, match.sport);
  }

  return [...index.values()];
});

// Турниры — те, для которых есть таблица: остальные просто нечего открывать.
const leagues = computed(() =>
  STANDINGS_LEAGUES.map((league) => ({
    key: `league:${league.id}`,
    type: "league",
    league,
    logo: standingsStore.logoFor(league),
  })),
);

const startTime = (match) => new Date(match?.startTime ?? 0).getTime();

// Матч ищется по обеим командам и турниру сразу: «арсенал манчестер» находит
// нужный матч, «апл» — все матчи лиги, а «сити» — все, где есть «Сити».
const matchScore = (match, value) =>
  nameMatchScore(`${match.homeTeam} ${match.awayTeam} ${match.league}`, value);

const results = computed(() => {
  if (!isQueryReady.value) return [];

  const value = query.value;

  const foundTeams = teams.value
    .map((team) => ({ ...team, score: nameMatchScore(team.name, value) }))
    .filter((team) => team.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "ru"))
    .slice(0, LIMITS.teams);

  const foundMatches = matchesStore.matches
    .map((match) => ({
      key: `match:${match.id}`,
      type: "match",
      match,
      score: matchScore(match, value),
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || startTime(a.match) - startTime(b.match))
    .slice(0, LIMITS.matches);

  const foundLeagues = leagues.value
    .map((item) => ({
      ...item,
      score: nameMatchScore(`${item.league.name} ${item.league.fullName}`, value),
    }))
    .filter((item) => item.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score || a.league.name.localeCompare(b.league.name, "ru"),
    )
    .slice(0, LIMITS.leagues);

  return [...foundTeams, ...foundMatches, ...foundLeagues];
});

const groups = computed(() => [
  { id: "teams", title: "Команды", items: results.value.filter((item) => item.type === "team") },
  { id: "matches", title: "Матчи", items: results.value.filter((item) => item.type === "match") },
  { id: "leagues", title: "Турниры", items: results.value.filter((item) => item.type === "league") },
]);

const activeKey = computed(() => results.value[activeIndex.value]?.key ?? null);

// Стрелки ходят по плоскому списку всех групп: подсветка одна на панель.
watch(results, () => {
  activeIndex.value = 0;
});

const rowId = (item) => `search-row-${item.key.replace(/[^a-z0-9]+/gi, "-")}`;

const scrollActiveIntoView = () => {
  nextTick(() => {
    const row = results.value[activeIndex.value];
    if (row) document.getElementById(rowId(row))?.scrollIntoView({ block: "nearest" });
  });
};

const moveActive = (step) => {
  if (!results.value.length) return;

  const total = results.value.length;
  activeIndex.value = (activeIndex.value + step + total) % total;
  scrollActiveIntoView();
};

const setActive = (item) => {
  activeIndex.value = results.value.findIndex((row) => row.key === item.key);
};

const sportLabel = (sport) => SPORT_LABELS[sport] ?? sport;
const statusLabel = (match) => STATUS_LABELS[match.status] ?? match.status;
const statusClass = (match) => STATUS_CLASSES[match.status] ?? "bg-gray-700 text-gray-400";

const formatTime = (date) => {
  const parsed = new Date(date ?? "");
  if (Number.isNaN(parsed.getTime())) return "";

  return parsed.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
};

// Справа в строке матча: счёт у начавшихся игр, время начала у предстоящих.
const matchRightLabel = (match) => {
  if (match.status === "UPCOMING") return formatTime(match.startTime);
  if (match.homeScore === null || match.homeScore === undefined) {
    return formatTime(match.startTime);
  }

  return `${match.homeScore}:${match.awayScore}`;
};

const open = (item) => {
  if (!item) return;

  if (item.type === "team") emit("open-team", item.id);
  else if (item.type === "match") emit("open-details", item.match);
  else emit("open-standings", item.league);

  // Запрос оставляем: из тех же результатов можно открыть второй матч.
  isOpen.value = false;
  inputRef.value?.blur();
};

const openActive = () => {
  if (!isOpen.value) {
    isOpen.value = true;
    return;
  }

  open(results.value[activeIndex.value]);
};

const handleEscape = () => {
  isOpen.value = false;
  inputRef.value?.blur();
};

const clearQuery = () => {
  query.value = "";
  isOpen.value = false;
  inputRef.value?.focus();
};

const isTypingTarget = (target) => {
  const tag = target?.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable;
};

// Ctrl+K (Cmd+K на macOS) — фокус в поиск; «/» делает то же самое, когда фокус
// не в поле ввода (как в почтовых клиентах и трекерах задач).
const handleDocumentKeydown = (event) => {
  const isSearchShortcut =
    (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";

  if (!isSearchShortcut && !(event.key === "/" && !isTypingTarget(event.target))) {
    return;
  }

  event.preventDefault();
  inputRef.value?.focus();
  inputRef.value?.select();
  isOpen.value = true;
};

const handleDocumentMousedown = (event) => {
  if (!root.value?.contains(event.target)) isOpen.value = false;
};

onMounted(() => {
  document.addEventListener("keydown", handleDocumentKeydown);
  document.addEventListener("mousedown", handleDocumentMousedown);
});

onBeforeUnmount(() => {
  document.removeEventListener("keydown", handleDocumentKeydown);
  document.removeEventListener("mousedown", handleDocumentMousedown);
});
</script>
