// ---------------------------------------------------------------------------
// Team names: our feeds vs. the aggregators
// ---------------------------------------------------------------------------
// Match aggregation speaks English for NHL/football ("Manchester City FC",
// "Buffalo Sabres") and Russian for KHL ("Сибирь"), while the stream sites
// publish Russian names only ("Манчестер Сити", "Баффало Сейбрз"). Comparison
// therefore normalises both sides, transliterates Latin names into Cyrillic and
// scores token by token, so a wrong match is not picked up just because both
// games happen to start at the same minute.

// Club noise that carries no identity ("FC", "ХК", the sport itself). "as" —
// это клубная приставка латинских названий (AS Roma, AS Monaco), в русской
// сетке её не пишут вовсе.
const STOP_WORDS = new Set([
  "fc", "fk", "фк", "хк", "ск", "club", "клуб", "team", "команда", "as",
  "hockey", "хоккей", "football", "футбол", "the", "and", "энд",
]);

// Digraphs are replaced before single letters, otherwise "ch" would become
// "кх" ("Manchester" → "манкхестер" instead of "манчестер").
const DIGRAPHS = [
  ["shch", "щ"], ["sch", "щ"], ["zh", "ж"], ["kh", "х"], ["ch", "ч"],
  ["sh", "ш"], ["ts", "ц"], ["ja", "я"], ["ju", "ю"], ["je", "е"],
  ["ph", "ф"], ["th", "т"], ["ck", "к"], ["qu", "ку"], ["ci", "си"], ["ew", "ью"],
];

// «Y» в начале слова — это йот: Yuran → Юран, Young → Янг. Мидвордный «y» —
// отдельная гласная, иначе «Lyonnais» превращался в «лённаис», а «Feyenoord» в
// «фееноорд», и клубы не находились по «Лион» и «Фейенорд».
const YOT_DIGRAPHS = [
  ["ya", "я"], ["yu", "ю"], ["yo", "ё"], ["ye", "е"],
];

// Три буквы вперёд нужны там, где английское написание читается не по буквам:
// «igh» — это [aɪ] (Brighton → Брайтон, Wright → Райт, Knight → Найт), а
// «ool» на конце названия — это «ул» (Liverpool → Ливерпул, Hartlepool →
// Хартлпул); без него выходит «ливерпоол» и клуб не находится по «Ливерпуль».
const TRIGRAPHS = [
  ["igh", "ай"],
  ["ool", "ул"],
];

const LETTERS = {
  a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф", g: "г", h: "х",
  i: "и", j: "дж", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п",
  q: "к", r: "р", s: "с", t: "т", u: "у", v: "в", w: "в", x: "кс",
  // Мидвордный «y» тоже транслитерируется: без этого «Feyenoord» превращался
  // в «феyноорд» (латиница внутри кириллицы) и не сравнивался с «Фейенорд».
  y: "и", z: "з",
};

export const normalize = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[’'`]/g, "")
    .replace(/[^0-9a-zа-я]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

// Founding years and shirt numbers ("Como 1907", "1. FC Köln") carry no identity.
export const tokens = (value) =>
  normalize(value)
    .split(" ")
    .filter((token) => token && !STOP_WORDS.has(token) && !/^\d+$/.test(token));

// "City" → "сити", "Fulham" → "фулхам", "Newcastle" → "ньюкасле": the trailing
// -y turns into -и because Russian spells club names that way (-сити, -дерби),
// and mid-word -y does the same ("Feyenoord" → "Фейенорд").
const translitWord = (word) => {
  let out = "";
  for (let i = 0; i < word.length; ) {
    const quad = word.slice(i, i + 4);
    if (quad === "shch") {
      out += "щ";
      i += 4;
      continue;
    }

    const trigraph = TRIGRAPHS.find(([latin]) => latin === word.slice(i, i + 3));
    if (trigraph) {
      out += trigraph[1];
      i += 3;
      continue;
    }

    const pair = word.slice(i, i + 2);
    const digraph = i === 0
      ? YOT_DIGRAPHS.find(([latin]) => latin === pair) ?? DIGRAPHS.find(([latin]) => latin === pair)
      : DIGRAPHS.find(([latin]) => latin === pair);
    if (digraph) {
      out += digraph[1];
      i += 2;
      continue;
    }

    const char = word[i];
    out += LETTERS[char] ?? char;
    i += 1;
  }

  return out;
};

export const translit = (value) => tokens(value).map(translitWord).join(" ");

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

// Russian feeds shorten a city to the consonant skeleton of its name: khl.ru
// writes "Металлург Мг" and "Динамо Мн" where the aggregators spell the cities
// out ("Металлург Магнитогорск", "Динамо Минск"). The abbreviation keeps the
// first letter and the remaining consonants in order — "Мг" ⊂ "Магнитогорск",
// "Мн" ⊂ "Минск", "Мск" ⊂ "Москва" — so a subsequence test recognises them.
// A single letter is not accepted: both "минск" and "москва" start with "м", and
// guessing between the two would open the wrong stream.
const isCityAbbreviation = (short, long) => {
  if (short.length < 2 || short.length > 3 || long.length < 4) return false;
  if (short[0] !== long[0]) return false;

  let at = 0;

  for (const letter of short) {
    at = long.indexOf(letter, at);
    if (at === -1) return false;
    at += 1;
  }

  return true;
};

// 0..1 similarity of two single words. A full containment scores high because
// aggregators love short forms ("Сити" for "Манчестер Сити").
const wordScore = (a, b) => {
  if (!a || !b) return 0;
  if (a === b) return 1;

  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 4 && long.includes(short)) {
    return 0.86 + 0.14 * (short.length / long.length);
  }

  // An abbreviation is weaker evidence than a spelled-out name, so it lands
  // below the containment score but still above the matching threshold.
  if (isCityAbbreviation(short, long)) {
    return 0.82 + 0.18 * (short.length / long.length);
  }

  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
};

const stringScore = (a, b) => {
  if (!a || !b) return 0;

  const left = a.split(" ");
  const right = b.split(" ");
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];

  let sum = 0;
  for (const token of short) {
    let best = 0;
    for (const other of long) best = Math.max(best, wordScore(token, other));
    sum += best;
  }

  return Math.max(sum / short.length, wordScore(a, b));
};

// Both sides are compared as-is and transliterated, so Latin↔Cyrillic pairings
// work in either direction.
export const nameScore = (a, b) => {
  const variants = (value) => {
    const set = new Set([normalize(value)]);
    const cyrillic = translit(value);
    if (cyrillic) set.add(cyrillic);
    return [...set].filter(Boolean);
  };

  let best = 0;
  for (const left of variants(a)) {
    for (const right of variants(b)) {
      best = Math.max(best, stringScore(left, right));
    }
  }

  return best;
};

// Whole-event score plus the best orientation (aggregators occasionally list a
// game with home and away swapped compared with the official feed).
const teamScore = (ourName, theirName, ourCode, theirCode) => {
  const byName = nameScore(ourName, theirName);

  // A matching club code — the NHL abbreviations sportcast puts in its logo
  // paths — pins the pairing exactly, even when the spellings differ a lot
  // ("Colorado Avalanche" vs "Колорадо Эвеланш").
  if (ourCode && theirCode && String(ourCode).toUpperCase() === String(theirCode).toUpperCase()) {
    return 1;
  }

  return byName;
};

export const pairingScore = (
  ourHome,
  ourAway,
  theirHome,
  theirAway,
  ourHomeCode,
  ourAwayCode,
  theirHomeCode,
  theirAwayCode,
) => {
  const directHome = teamScore(ourHome, theirHome, ourHomeCode, theirHomeCode);
  const directAway = teamScore(ourAway, theirAway, ourAwayCode, theirAwayCode);
  const swappedHome = teamScore(ourHome, theirAway, ourHomeCode, theirAwayCode);
  const swappedAway = teamScore(ourAway, theirHome, ourAwayCode, theirHomeCode);

  const direct = directHome + directAway;
  const swapped = swappedHome + swappedAway;
  const best = direct >= swapped
    ? { score: direct / 2, worst: Math.min(directHome, directAway), swapped: false }
    : { score: swapped / 2, worst: Math.min(swappedHome, swappedAway), swapped: true };

  return best;
};

// sportcast ships team logos as "/logos/hockey/nhl/vgk.webp" — the last path
// segment is the club abbreviation, which matches the NHL codes we already use.
export const codeFromLogo = (path) => {
  const match = String(path ?? "").match(/\/([a-z0-9]{2,4})\.(?:webp|svg|png|jpe?g)$/i);
  return match ? match[1].toUpperCase() : null;
};

export const minutesBetween = (a, b) => {
  const left = new Date(a).getTime();
  const right = new Date(b).getTime();

  if (!Number.isFinite(left) || !Number.isFinite(right)) return Number.POSITIVE_INFINITY;

  return Math.abs(left - right) / 60000;
};

