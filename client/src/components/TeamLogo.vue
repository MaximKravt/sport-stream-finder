<template>
  <!-- Логотип команды с запасным вариантом: если провайдер картинку не отдал
       (или она не загрузилась), вместо неё рисуется кружок с инициалами клуба —
       так карточки матчей, Match Center и таблицы выглядят одинаково у всех
       провайдеров (Flashscore, football-data.org, NHL, КХЛ). -->
  <img
    v-if="showImage"
    :src="src"
    :alt="name"
    :class="['object-contain shrink-0', size, chip && CHIP_CLASS]"
    @error="failed = true"
  />
  <span
    v-else
    :class="[
      'rounded-full bg-flashscore-dark text-gray-300 font-bold flex items-center justify-center shrink-0 select-none',
      size,
      text,
    ]"
    :title="name"
    aria-hidden="true"
  >
    {{ initials }}
  </span>
</template>

<script setup>
import { computed, ref, watch } from "vue";

const props = defineProps({
  // Абсолютная ссылка на картинку (или null, если провайдер её не отдал).
  src: {
    type: String,
    default: null,
  },
  // Название команды — для alt, подсказки и инициалов запасного кружка.
  name: {
    type: String,
    default: "",
  },
  // Классы размера: должны задавать и ширину, и высоту.
  size: {
    type: String,
    default: "w-5 h-5",
  },
  // Класс размера шрифта для инициалов.
  text: {
    type: String,
    default: "text-[10px]",
  },
  // Светлая подложка под картинку. Нужна там, где эмблема нарисована для светлого
  // фона (тёмно-синяя Серия A, чёрный «Ювентус», белые надписи Чемпионшипа) — на
  // тёмной панели такие логотипы сливаются с фоном. У эмблем клубов в списках
  // подложки нет: они и так цветные.
  chip: {
    type: Boolean,
    default: false,
  },
});

// `box-sizing: border-box` (style.css) оставляет размер прежним, а padding
// отступает логотип от краёв — получается светлая рамка вокруг эмблемы.
const CHIP_CLASS = "rounded-md bg-white/90 p-[3px]";

const failed = ref(false);

// В одной и той же карточке может оказаться другая команда (фоновая замена
// данных) — тогда загрузка картинки начинается заново.
watch(
  () => props.src,
  () => {
    failed.value = false;
  },
);

const showImage = computed(() => Boolean(props.src) && !failed.value);

// Инициалы — первые две буквы первого слова: «Manchester United FC» → «MA».
const initials = computed(() => {
  const word = String(props.name ?? "").trim().split(/\s+/)[0] ?? "";
  return word.slice(0, 2).toUpperCase();
});
</script>
