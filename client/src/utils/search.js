// ---------------------------------------------------------------------------
// Глобальный поиск: нормализация и транслитерация названий
// ---------------------------------------------------------------------------
// Матчи и команды приходят из разных лент: футбол и NHL — латиницей
// («Arsenal FC», «Buffalo Sabres»), КХЛ — кириллицей («Амур», «Сибирь»).
// Поэтому запрос и название сравниваются в обеих раскладках сразу: «арсенал»
// находит «Arsenal FC», а «amur» — «Амур». Таблица транслитерации та же, что в
// матчинге трансляций (server/src/services/streamSources/nameMatching.js),
// поэтому поиск и авто-подбор плеера понимают названия одинаково.

// Минимальная длина запроса: по одной букве находится половина ленты.
export const MIN_QUERY_LENGTH = 2;

// Слова короче этого ищутся только целиком («Ар» встречается в «Арсенал»,
// «Арминия» и «Арис», поэтому как часть слова двухбуквенный запрос бесполезен).
const MIN_PARTIAL_LENGTH = 3;

// Вхождение внутрь слова требует более длинного запроса: «апл» (лига АПЛ) не
// должно находить «Toronto Maple Leafs» из-за букв в середине «Maple».
const MIN_SUBSTRING_LENGTH = 5;

// Приведение к сравнимому виду: регистр, диакритика (Série → serie, Köln →
// koln), ё/э → е, ь и ъ выбрасываются («Ливерпуль» → «ливерпул»), знаки
// препинания становятся пробелами. Так «Барселона,» и «барселона» — одно и то
// же. «Й» не трогаем: она различает «Брайтон» и «браитон», а транслитерация
// «igh» → «ай» (см. TRIGRAPHS) даёт ровно то же написание, что в ленте.
export const normalizeText = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/э/g, "е")
    .replace(/[ьъ]/g, "")
    .replace(/[’'`]/g, "")
    .replace(/[^0-9a-zа-я]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

// Кириллица → латиница. Нужна для обратного направления: пользователь пишет
// «ливерпуль», а в ленте клуб называется «Liverpool FC».
const CYRILLIC_LETTERS = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t",
  у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ы: "y",
  ю: "yu", я: "ya",
};

// Латиница → кириллица. Диграфы разбираются раньше одиночных букв, иначе
// «ch» превратилось бы в «кх» («Manchester» → «манкхестер» вместо
// «манчестер»), а йот в начале слова читается как «я/ю/ё/е» (Young → Янг).
const DIGRAPHS = [
  ["zh", "ж"], ["kh", "х"], ["ch", "ч"], ["sh", "ш"], ["ts", "ц"],
  ["ja", "я"], ["ju", "ю"], ["je", "е"], ["ph", "ф"], ["th", "т"],
  ["ck", "к"], ["qu", "ку"], ["ci", "си"], ["ce", "се"], ["ew", "ью"],
];

const YOT_DIGRAPHS = [
  ["ya", "я"], ["yu", "ю"], ["yo", "ё"], ["ye", "е"],
];

// Три буквы там, где английское написание читается не по буквам: «igh» — это
// [aɪ] (Brighton → Брайтон), «ool» — «ул» (Liverpool → Ливерпул), «stl» — «сл»
// (Newcastle → Ньюкасл: в заимствованиях t не читается).
const TRIGRAPHS = [
  ["igh", "ай"],
  ["ool", "ул"],
  ["stl", "сл"],
];

const LATIN_LETTERS = {
  a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф", g: "г", h: "х", i: "и",
  j: "дж", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "к", r: "р",
  s: "с", t: "т", u: "у", v: "в", w: "в", x: "кс", y: "и", z: "з",
};

// Слова короче этого сравниваются только по вхождению: у коротких названий
// одна буква разницы меняет смысл («Лада» / «Лацио»).
const MIN_FUZZY_LENGTH = 4;

// Порог похожести для нечёткого сравнения (1 — слова совпадают). Две буквы
// разницы на слово из шести — это ещё то же название («бруинс» / «брюинз»),
// поэтому порог низкий; такие совпадения идут последними в выдаче.
const FUZZY_MIN_SCORE = 0.66;

// Расстояние Левенштейна: нужно для названий, которые пишутся по-разному в
// зависимости от языка: «Buffalo» → «буффало», а в ленте КХЛ клуб зовётся
// «Баффало» — по вхождению такие пары не находятся.
const levenshtein = (a, b) => {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);

  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];

    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }

    previous = current;
  }

  return previous[b.length];
};

const similarity = (a, b) => 1 - levenshtein(a, b) / Math.max(a.length, b.length);



// Транслит возвращается через normalizeText: сгенерированная кириллица иначе
// сохраняла бы «й», «ь» и «ё» («брайтон», «ньюкасл»), а запрос пользователя их
// теряет («браитон», «нюкасл») — и одно и то же название переставало бы
// совпадать само с собой.
const cleanTranslit = (value) => normalizeText(value);

// Кириллица → латиница: «Ливерпуль» → «liverpul» (запрос «liverpool» найдёт
// клуб через обратное направление, см. nameVariants).
export const toLatin = (value) =>
  cleanTranslit(
    normalizeText(value)
      .split(" ")
      .map((word) =>
        [...word].map((char) => CYRILLIC_LETTERS[char] ?? char).join(""),
      )
      .join(" "),
  );

// Латиница → кириллица: «Everton» → «евертон», «Brighton» → «браитон»,
// «Barcelona» → «барселона». Слово разбирается слева направо: сначала четыре
// буквы («shch»), затем триграфы, затем диграфы (йот — только в начале слова),
// затем одиночные буквы.
export const toCyrillic = (value) =>
  cleanTranslit(
    normalizeText(value)
      .split(" ")
      .map((word) => {
        let out = "";

        for (let i = 0; i < word.length; ) {
          const rest = word.slice(i);

          if (rest.startsWith("shch")) {
            out += "щ";
            i += 4;
            continue;
          }

          const trigraph = TRIGRAPHS.find(([latin]) => latin === rest.slice(0, 3));
          if (trigraph) {
            out += trigraph[1];
            i += 3;
            continue;
          }

          const pair = rest.slice(0, 2);
          const digraph = i === 0
            ? YOT_DIGRAPHS.find(([latin]) => latin === pair) ??
              DIGRAPHS.find(([latin]) => latin === pair)
            : DIGRAPHS.find(([latin]) => latin === pair);

          if (digraph) {
            out += digraph[1];
            i += 2;
            continue;
          }

          out += LATIN_LETTERS[rest[0]] ?? rest[0];
          i += 1;
        }

        return out;
      })
      .join(" "),
  );

// Варианты написания: как есть, латиницей и кириллицей. Сравниваются все пары,
// поэтому направление транслитерации значения не имеет.
export const nameVariants = (value) => {
  const variants = new Set([
    normalizeText(value),
    toLatin(value),
    toCyrillic(value),
  ]);

  return [...variants].filter(Boolean);
};

// Насколько одно слово запроса похоже на название: точное слово — 1, начало
// слова — 0.9, вхождение в середину слова — 0.7 (и только для запроса от пяти
// букв, иначе «апл» находило бы «Maple»).
const tokenScore = (variant, token) => {
  if (!variant || !token) return 0;

  const words = variant.split(" ");
  if (words.includes(token)) return 1;
  if (token.length < MIN_PARTIAL_LENGTH) return 0;
  if (words.some((word) => word.startsWith(token))) return 0.9;
  if (token.length >= MIN_SUBSTRING_LENGTH && variant.includes(token)) return 0.7;

  // Один и тот же клуб в разных лентах пишется с расхождением в пару букв
  // («буффало» / «баффало»), по вхождению такие пары не находятся. Такое
  // совпадение слабее вхождения, поэтому стоит ниже него в выдаче.
  if (token.length < MIN_FUZZY_LENGTH) return 0;

  let best = 0;

  for (const word of words) {
    if (Math.abs(word.length - token.length) > 2) continue;

    const score = similarity(word, token);
    if (score >= FUZZY_MIN_SCORE) {
      best = Math.max(best, Math.min(0.69, 0.65 * score));
    }
  }

  return best;
};

// Оценка совпадения названия с запросом: 0 — не подходит. Каждое слово запроса
// должно найтись в названии (в любой раскладке), поэтому «арсенал манчестер»
// находит именно матч «Arsenal — Manchester City», а не всё, где есть «Сити».
// Название можно собирать из нескольких частей («команды + турнир») — тогда
// слова запроса ищутся по объединённому тексту.
export const nameMatchScore = (name, query) => {
  const variants = nameVariants(name);
  if (!variants.length) return 0;

  let best = 0;

  for (const queryVariant of nameVariants(query)) {
    const tokens = queryVariant.split(" ").filter(Boolean);
    if (!tokens.length) continue;

    let sum = 0;
    let foundAll = true;

    for (const token of tokens) {
      let tokenBest = 0;
      for (const variant of variants) {
        tokenBest = Math.max(tokenBest, tokenScore(variant, token));
      }

      if (!tokenBest) {
        foundAll = false;
        break;
      }

      sum += tokenBest;
    }

    if (foundAll) best = Math.max(best, sum / tokens.length);
  }

  return best;
};
