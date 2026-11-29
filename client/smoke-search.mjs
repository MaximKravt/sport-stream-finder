// Ручная проверка логики глобального поиска: нормализация названий,
// транслитерация (латиница ↔ кириллица) и оценка совпадения запроса.
//
// Запуск из папки client (зависимостей не требует):
//   node smoke-search.mjs
import {
  MIN_QUERY_LENGTH,
  nameMatchScore,
  nameVariants,
  normalizeText,
  toCyrillic,
  toLatin,
} from "./src/utils/search.js";

let failed = 0;
const check = (ok, label, extra = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${extra ? ` ${extra}` : ""}`);
  if (!ok) failed += 1;
};

// Транслитерация: сгенерированное написание должно совпадать с тем, как клуб
// зовётся в русской ленте (иначе запрос «брайтон» не нашёл бы «Brighton»).
const translitCases = [
  ["normalizeText: диакритика", normalizeText("Série A"), "serie a"],
  ["normalizeText: пунктуация", normalizeText("Барселона,"), "барселона"],
  ["toCyrillic: Everton", toCyrillic("Everton"), "евертон"],
  ["toCyrillic: Brighton", toCyrillic("Brighton"), "браитон"],
  ["toCyrillic: FC Barcelona", toCyrillic("FC Barcelona"), "фк барселона"],
  ["toCyrillic: Liverpool", toCyrillic("Liverpool"), "ливерпул"],
  ["toCyrillic: Newcastle", toCyrillic("Newcastle United FC"), "нюкасле унитед фк"],
  ["toLatin: Ливерпуль", toLatin("Ливерпуль"), "liverpul"],
  ["toLatin: Амур", toLatin("Амур"), "amur"],
];

for (const [label, actual, expected] of translitCases) {
  check(actual === expected, label, `→ «${actual}» (ждали «${expected}»)`);
}

// Оценки совпадения: третье значение — минимум (0 — совпадения быть не должно).
const scoreCases = [
  ["Arsenal FC", "арсенал", 0.85],
  ["Арсенал", "arsenal", 1],
  ["Ливерпуль", "liverpool", 1],
  ["Эвертон", "эвертон", 1],
  ["Амур", "amur", 1],
  ["Ак Барс", "ак барс", 1],
  ["Спартак Москва", "спартак", 0.9],
  ["Manchester City FC", "ман сити", 0.9],
  ["Manchester City FC", "честер", 0.7],
  ["Brighton & Hove Albion FC", "брайтон", 1],
  ["Newcastle United FC", "ньюкасл", 0.85],
  ["FC Barcelona", "барселона", 1],
  ["Торонто Мэйпл Лифс", "toronto", 0.85],
  ["Buffalo Sabres", "баффало", 0.4],
  ["Boston Bruins", "брюинз", 0.4],
  ["Arsenal FC Manchester City FC Premier League", "арсенал манчестер", 0.85],
  ["Arsenal FC Manchester City FC Premier League", "arsenal manchester", 0.85],
  ["Arsenal FC", "барселона", 0],
  ["Arsenal FC", "ар", 0],
  ["Toronto Maple Leafs", "апл", 0],
];

for (const [name, query, min] of scoreCases) {
  const score = nameMatchScore(name, query);
  const ok = min === 0 ? score === 0 : score >= min;
  const need = min === 0 ? "0" : `≥ ${min}`;

  check(ok, `«${query}» → «${name}»`, `score=${score.toFixed(3)} (нужно ${need})`);
}

check(
  nameVariants("Ливерпуль").length === 2,
  "у кириллического названия два варианта (кириллица и латиница)",
  `→ ${JSON.stringify(nameVariants("Ливерпуль"))}`,
);
check(
  nameVariants("Liverpool FC").length === 2,
  "у латинского названия два варианта (латиница и кириллица)",
  `→ ${JSON.stringify(nameVariants("Liverpool FC"))}`,
);
check(MIN_QUERY_LENGTH === 2, "минимальная длина запроса — 2");

console.log(failed ? `\nПРОВАЛЕНО: ${failed}` : "\nВсе проверки пройдены");
process.exit(failed ? 1 : 0);
