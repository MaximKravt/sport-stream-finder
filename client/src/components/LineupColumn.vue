<template>
  <div class="bg-flashscore-darker rounded-lg p-4">
    <!-- Клик по названию команды открывает её профиль, если известен её id. -->
    <button
      v-if="teamId"
      @click="$emit('open-team', teamId)"
      class="flex items-center gap-2 w-full text-left text-white font-medium mb-3 hover:text-flashscore-accent transition-colors"
      title="Профиль команды: результаты, календарь, состав"
    >
      <TeamLogo :src="logo" :name="teamLabel" size="w-6 h-6" text="text-xs" />
      <span class="truncate">{{ teamLabel }}</span>
    </button>
    <h4 v-else class="flex items-center gap-2 text-white font-medium mb-3">
      <TeamLogo :src="logo" :name="teamLabel" size="w-6 h-6" text="text-xs" />
      <span class="truncate">{{ teamLabel }}</span>
    </h4>

    <p v-if="!groups.length" class="text-sm text-gray-400">Состав не объявлен.</p>

    <div v-else class="space-y-4">
      <div v-for="group in groups" :key="group.title">
        <div class="text-xs uppercase tracking-wide text-gray-500 mb-2">
          {{ group.title }}
        </div>
        <div class="space-y-1">
          <div
            v-for="(player, index) in group.players"
            :key="`${player.name}-${index}`"
            class="flex items-center gap-2 text-sm"
          >
            <span class="w-8 shrink-0 text-right text-gray-500 tabular-nums">
              {{ player.number ?? "" }}
            </span>
            <span class="flex-1 text-gray-200 truncate">{{ player.name }}</span>
            <span
              v-if="player.starter"
              class="shrink-0 px-1.5 py-0.5 rounded bg-flashscore-accent/20 text-flashscore-accent text-[10px] uppercase"
            >
              старт
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from "vue";
import TeamLogo from "./TeamLogo.vue";

const props = defineProps({
  // { team, teamId, groups: [{ title, players: [{ number, name, starter }] }] }
  lineup: {
    type: Object,
    default: null,
  },
  // Название команды, если провайдер не прислал его в составе.
  fallback: {
    type: String,
    default: "",
  },
  // Логотип команды для заголовка (null — покажется кружок с инициалами).
  logo: {
    type: String,
    default: null,
  },
  // id команды (fb_<id>, nhl-<abbrev>, khl_<id>): с ним заголовок становится
  // кнопкой, открывающей профиль команды.
  teamId: {
    type: String,
    default: null,
  },
});

defineEmits(["open-team"]);

const teamLabel = computed(() => props.lineup?.team || props.fallback || "");

const groups = computed(() =>
  (props.lineup?.groups ?? []).filter((group) => group.players?.length > 0),
);
</script>
