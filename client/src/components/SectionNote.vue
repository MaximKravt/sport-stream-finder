<template>
  <div
    class="bg-flashscore-darker border border-dashed border-gray-600 rounded-lg p-4 flex items-start gap-3 text-sm text-gray-400"
  >
    <component :is="state === 'unsupported' ? Ban : Info" class="w-5 h-5 shrink-0 text-gray-500" />
    <span>{{ message }}</span>
  </div>
</template>

<script setup>
import { computed } from "vue";
import { Ban, Info } from "lucide-vue-next";

const props = defineProps({
  // "unsupported" — провайдер не отдаёт раздел, "empty" — данных для матча нет.
  state: {
    type: String,
    required: true,
  },
  // Текст зависит от контекста: у матча и у профиля команды формулировки свои.
  unsupportedText: {
    type: String,
    default: "Провайдер не отдаёт этот раздел для таких матчей.",
  },
  emptyText: {
    type: String,
    default: "Данных за этот матч нет.",
  },
});

const message = computed(() =>
  props.state === "unsupported" ? props.unsupportedText : props.emptyText,
);
</script>
