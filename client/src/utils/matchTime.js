// Логика «окна прямого эфира»: плеер доступен автоматически за 15 минут до
// начала матча и скрывается, как только матч завершён.

// За сколько до старта открывается просмотр.
export const WATCH_WINDOW_MS = 15 * 60 * 1000;

// Страховка на случай, если провайдер не обновит статус матча: сколько времени
// после старта ещё считаем матч идущим, прежде чем закрыть плеер.
const MAX_DURATION_BY_SPORT = {
  football: 3 * 60 * 60 * 1000,
  nhl: 4 * 60 * 60 * 1000,
  khl: 4 * 60 * 60 * 1000,
};

const DEFAULT_MAX_DURATION_MS = 4 * 60 * 60 * 1000;

const maxDuration = (match) =>
  MAX_DURATION_BY_SPORT[match?.sport] ?? DEFAULT_MAX_DURATION_MS;

// Абсолютное время начала матча в миллисекундах (null, если его нет).
export const getStartTimestamp = (match) => {
  if (!match?.startTime) return null;

  const timestamp = new Date(match.startTime).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
};

// Фазы просмотра:
//   unavailable — время старта неизвестно;
//   upcoming    — до открытия окна ещё есть время;
//   soon        — открылось предматчевое окно (за 15 минут до старта);
//   live        — матч идёт;
//   finished    — матч завершён, плеер должен быть скрыт.
export const getWatchPhase = (match, now = Date.now()) => {
  if (!match) return "unavailable";
  if (match.status === "FINISHED") return "finished";

  // Живой статус от провайдера важнее любых расчётов по времени.
  if (match.status === "LIVE") return "live";

  const start = getStartTimestamp(match);
  if (start === null) return "unavailable";

  if (now >= start + maxDuration(match)) return "finished";
  if (now >= start - WATCH_WINDOW_MS) return "soon";

  return "upcoming";
};

// Плеер можно показывать: матч идёт, вот-вот начнётся или время старта
// неизвестно (тогда ждать нечего и трансляция доступна сразу). Скрываем плеер
// только у завершённых матчей и до открытия 15-минутного окна.
export const isWatchable = (match, now = Date.now()) => {
  const phase = getWatchPhase(match, now);
  return phase !== "finished" && phase !== "upcoming";
};

// Сколько целых минут осталось до начала матча (для обратного отсчёта).
export const getMinutesToStart = (match, now = Date.now()) => {
  const start = getStartTimestamp(match);
  if (start === null) return null;

  const diff = start - now;
  return diff > 0 ? Math.ceil(diff / 60000) : 0;
};

// Человекочитаемый остаток времени: «2 ч 05 мин» / «45 мин».
export const formatCountdown = (minutes) => {
  if (minutes === null || minutes === undefined) return "Время не указано";
  if (minutes <= 0) return "начинается";

  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} ч ${rest} мин` : `${hours} ч`;
  }

  return `${minutes} мин`;
};
