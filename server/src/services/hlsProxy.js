import axios from "axios";

// ---------------------------------------------------------------------------
// HLS-прокси
// ---------------------------------------------------------------------------
// Потоки телеканалов отдаются с чужих панелей вещания, и браузеру они
// доступны не всегда:
//
//   * часть зеркал отвечает только «своему» Referer/Origin, а из браузера
//     запрос уходит с origin приложения;
//   * панель может не отдавать CORS-заголовки, и hls.js получает пустой
//     манифест (видео остаётся чёрным, таймлайн — 0:00);
//   * поток часто живёт по http:// — на https-странице браузер блокирует
//     такие запросы как mixed content.
//
// Поэтому манифест и сегменты забирает сервер: он подставляет браузерные
// заголовки, повторяет Referer самого потока и отдаёт всё с нашего origin.
// Ссылки внутри плейлиста (#EXT-X-KEY, варианты качества, сегменты)
// переписываются на этот же прокси, иначе hls.js пошёл бы за ними напрямую.

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const REQUEST_TIMEOUT_MS = 20000;
const MAX_PLAYLIST_BYTES = 1024 * 1024;

const PROXY_PATH = "/api/hls";

export class HlsProxyError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "HlsProxyError";
    this.status = status;
  }
}

// Прокси включается по умолчанию: без него часть потоков в браузере не
// играет вовсе. STREAM_HLS_PROXY=0 оставляет прямые ссылки.
export const hlsProxyEnabled = () => process.env.STREAM_HLS_PROXY !== "0";

export const hlsProxyPath = (url) => `${PROXY_PATH}?url=${encodeURIComponent(String(url))}`;

const parseUrl = (value) => {
  try {
    return new URL(String(value));
  } catch {
    return null;
  }
};

// Ссылка на манифест: путь заканчивается на .m3u8 либо формат задан
// параметром. Сегменты (.ts, .m4s, .aac) проксируются как есть.
export const isHlsStreamUrl = (url) => {
  const parsed = parseUrl(url);
  if (!parsed) return false;

  return /\.m3u8$/i.test(parsed.pathname) || /[?&]format=m3u8/i.test(parsed.search);
};

// Локальные адреса не проксируются: иначе сервер стал бы открытым релеем в
// домашнюю сеть. Список разрешённых хостов (HLS_PROXY_ALLOWED_HOSTS через
// запятую) сужает прокси до конкретных зеркал, если это нужно.
const PRIVATE_HOST_RE =
  /^(?:localhost|127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1\]?$)/i;

const allowedHosts = () =>
  String(process.env.HLS_PROXY_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

const allowPrivate = () => process.env.HLS_PROXY_ALLOW_PRIVATE === "1";

const assertTarget = (rawUrl) => {
  const target = parseUrl(rawUrl);

  if (!target) throw new HlsProxyError(400, "Некорректная ссылка потока.");
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new HlsProxyError(400, "Прокси отдаёт только http(s)-потоки.");
  }
  if (!allowPrivate() && PRIVATE_HOST_RE.test(target.hostname)) {
    throw new HlsProxyError(403, "Локальные адреса через прокси не отдаются.");
  }

  const hosts = allowedHosts();
  if (hosts.length && !hosts.includes(target.hostname.toLowerCase())) {
    throw new HlsProxyError(403, "Этот хост не входит в список разрешённых.");
  }

  return target;
};

// Панели вещания проверяют Referer/Origin: подставляем адрес самого потока,
// чтобы запрос выглядел как запрос со страницы-источника.
const upstreamHeaders = (target, extra = {}) => ({
  "User-Agent": BROWSER_UA,
  Accept: "*/*",
  "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
  Referer: `${target.origin}/`,
  Origin: target.origin,
  ...extra,
});

// Все URI внутри манифеста переводятся на прокси:
//   * строки без «#» — варианты качества и сегменты;
//   * #EXT-X-KEY / #EXT-X-MEDIA / #EXT-X-MAP / #EXT-X-I-FRAME-STREAM-INF
//     держат адрес в атрибуте URI.
// Относительные пути разрешаются относительно адреса манифеста.
export const rewritePlaylist = (text, manifestUrl) => {
  const base = parseUrl(manifestUrl);

  const proxify = (uri) => {
    const value = String(uri).trim();
    if (!value) return value;

    const absolute = parseUrl(value)
      ? value
      : (() => {
          try {
            return new URL(value, base ?? undefined).toString();
          } catch {
            return null;
          }
        })();

    return absolute ? hlsProxyPath(absolute) : value;
  };

  return String(text)
    .split(/\r?\n/)
    .map((line) => {
      const value = line.trim();
      if (!value) return line;
      if (!value.startsWith("#")) return proxify(value);

      return line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${proxify(uri)}"`);
    })
    .join("\n");
};

const fetchPlaylist = async (target) => {
  let response;

  try {
    response = await axios.get(target.toString(), {
      timeout: REQUEST_TIMEOUT_MS,
      headers: upstreamHeaders(target, {
        Accept: "application/vnd.apple.mpegurl, application/x-mpegURL, */*",
      }),
      responseType: "text",
      transformResponse: [(data) => data],
      validateStatus: () => true,
      maxRedirects: 5,
      maxContentLength: MAX_PLAYLIST_BYTES,
    });
  } catch (error) {
    throw new HlsProxyError(502, `Поток не отвечает: ${error.message}`);
  }

  if (response.status >= 400) {
    throw new HlsProxyError(502, `Поток вернул HTTP ${response.status}.`);
  }

  const text = String(response.data ?? "");

  if (!text.includes("#EXTM3U")) {
    throw new HlsProxyError(502, "Поток вернул не HLS-манифест.");
  }

  return rewritePlaylist(text, target.toString());
};

// Сегменты отдаются потоком: живой эфир бесконечен, и буферизовать его в
// память нельзя. Range пробрасывается как есть — плеер умеет докачивать.
const fetchSegment = async (target, { range } = {}) => {
  let response;

  try {
    response = await axios.get(target.toString(), {
      timeout: REQUEST_TIMEOUT_MS,
      headers: upstreamHeaders(target, range ? { Range: range } : {}),
      responseType: "stream",
      validateStatus: () => true,
      maxRedirects: 5,
    });
  } catch (error) {
    throw new HlsProxyError(502, `Поток не отвечает: ${error.message}`);
  }

  return {
    status: response.status,
    contentType: String(response.headers["content-type"] ?? "application/octet-stream"),
    contentLength: response.headers["content-length"] ?? null,
    contentRange: response.headers["content-range"] ?? null,
    acceptRanges: response.headers["accept-ranges"] ?? null,
    stream: response.data,
  };
};

// Манифест → переписанный текст, сегмент → поток с заголовками upstream.
export const fetchHls = async (rawUrl, { range } = {}) => {
  const target = assertTarget(rawUrl);

  if (isHlsStreamUrl(target.toString())) {
    return { playlist: await fetchPlaylist(target) };
  }

  return fetchSegment(target, { range });
};