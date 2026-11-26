import axios from "axios";

// ---------------------------------------------------------------------------
// LiveBall — прокси плеера
// ---------------------------------------------------------------------------
// Страница матча LiveBall — это целый сайт: шапка, меню, блок ставок, Telegram
// и реклама вокруг одного <div id="player_block">. Встроить её в плеер «как
// есть» нельзя, а два её свойства мешают и простому iframe с нашим CSS:
//
//   * в <head> лежит скрипт «анти-фрейм»: при чужом hostname он вызывает
//     window.stop() и переводит окно на liveball.sx, то есть внутри плеера
//     страница мгновенно подменялась бы целым сайтом;
//   * оформить чужой iframe снаружи нельзя — CSS должен приехать вместе с
//     документом.
//
// Поэтому страница забирается на сервере, из неё вырезается «анти-фрейм» и
// добавляются две вставки, а сама страница отдаётся так, что и её файлы приходят
// с нашего origin:
//
//   <base href="<наш origin>/"> — относительные адреса (скрипты, стили,
//       картинки, запросы API) разрешаются в наш origin, а не в liveball.sx:
//       кросс-сайтовые запросы сайт отсекает (403), а браузер дополнительно
//       блокирует такие ответы (ORB/CORS), из-за чего плеер не собирался;
//   <style>                     — видимым остаётся только #player_block,
//       растянутый на весь кадр;
//   <script>                    — запросы самой страницы (XHR/fetch/sendBeacon)
//       переводятся на этот прокси: так они идут с нашего origin, сохраняют
//       cookie и не зависят от политики CORS сайта.
//
// Файлы сайта (/public/*, /albert, /favicon.ico) отдаёт тот же прокси
// (getAsset), поэтому в документе не остаётся кросс-сайтовых загрузок, а
// абсолютные ссылки на https://liveball.sx/ в разметке заменяются на наш origin.
//
// Прокси намеренно ограничен одним хостом (liveball.sx) и корректными путями.

const HOST = "liveball.sx";
const ORIGIN = `https://${HOST}`;

const REQUEST_TIMEOUT_MS = 15000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Страница матча: "/hockey/match/444980" (хоккей) или "/match/1557474" (футбол).
export const MATCH_PATH_RE = /^\/(?:[a-z0-9-]+\/)?match\/\d+$/;

// Путь внутреннего запроса самой страницы (её API, служебные картинки).
const SAFE_PATH_RE = /^\/[A-Za-z0-9._~!$&'()*+,;=:@/-]*$/;

export class EmbedProxyError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "EmbedProxyError";
    this.status = status;
  }
}

// Ссылка на прокси для клиента: плеер берёт её вместо прямой ссылки провайдера.
// null означает «этот поток встраивать как есть» (не LiveBall или не матч).
export const liveballEmbedUrl = (url) => {
  let parsed;

  try {
    parsed = new URL(String(url));
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.hostname !== HOST && parsed.hostname !== `www.${HOST}`) return null;
  if (!MATCH_PATH_RE.test(parsed.pathname)) return null;

  return `/api/embed/liveball?url=${encodeURIComponent(parsed.pathname)}`;
};

const assertPath = (value, pattern, what) => {
  const path = String(value ?? "").trim();

  // ".." и его url-кодировка отсекаются отдельно: путь идёт в upstream как есть.
  if (
    !pattern.test(path) ||
    path.includes("..") ||
    path.includes("//") ||
    /%2e/i.test(path)
  ) {
    throw new EmbedProxyError(400, `Некорректный ${what} LiveBall.`);
  }

  return path;
};

// Путь и строка запроса проверяются отдельно: в запросе бывают "?" и "&",
// которых нет в шаблоне допустимых символов пути, а на хост они влиять не могут
// (он у прокси фиксированный). Контрольные символы отсекаются, чтобы адрес
// оставался корректным URL.
const assertTarget = (value, pattern, what) => {
  const raw = String(value ?? "");
  const at = raw.indexOf("?");
  const path = at === -1 ? raw : raw.slice(0, at);
  const query = at === -1 ? "" : raw.slice(at);

  if (/[\s\u0000-\u001f\u007f]/.test(query)) {
    throw new EmbedProxyError(400, `Некорректный ${what} LiveBall.`);
  }

  return `${assertPath(path, pattern, what)}${query}`;
};

const liveballRequest = (path, { method = "GET", data, headers = {} } = {}) =>
  axios({
    url: `${ORIGIN}${path}`,
    method,
    data,
    timeout: REQUEST_TIMEOUT_MS,
    responseType: "arraybuffer",
    maxBodyLength: MAX_BODY_BYTES,
    validateStatus: () => true,
    headers: {
      "User-Agent": BROWSER_UA,
      Accept: "*/*",
      "Accept-Language": "ru-RU,ru;q=0.9",
      // API сайта отвечает 403 {"errors":["forbidden"]}, если запрос пришёл без
      // Referer с liveball.sx (так он отсекает встраивание с чужих доменов).
      // Тело ответа для плеера отдаём по правилам сайта, поэтому заголовок
      // подставляем сами.
      Referer: `${ORIGIN}/`,
      ...headers,
    },
  });

// ---------------------------------------------------------------------------
// Вставки в документ
// ---------------------------------------------------------------------------

// Маркер скрипта «анти-фрейм»: строка, из которой он собирает свой hostname
// (atob("eHMubGxhYmV2aWw=") -> "xs.llabevil" -> "liveball.sx").
const FRAME_BUSTER_MARKER = 'atob("eHMubGxhYmV2aWw=")';

const stripFrameBuster = (html) => {
  const at = html.indexOf(FRAME_BUSTER_MARKER);
  if (at === -1) return html;

  const openAt = html.lastIndexOf("<script", at);
  const closeAt = html.indexOf("</script>", at);
  if (openAt === -1 || closeAt === -1) return html;

  return html.slice(0, openAt) + html.slice(closeAt + "</script>".length);
};

const EMBED_STYLE = `<style id="sf-embed">
  /* В плеере нужен только матч: шапка, меню, ставки, Telegram и реклама
     скрываются, а окно трансляции растягивается на весь кадр.
     visibility, а не display: скрипты плеера продолжают видеть размеры
     элементов, поэтому поток и его собственные оверлеи работают как обычно. */
  html, body { background: #000 !important; margin: 0 !important; padding: 0 !important; }
  body * { visibility: hidden !important; }
  #player_block, #player_block * { visibility: visible !important; }
  /* Проверка блокировщика рекламы на сайте ищет элемент по этим классам: он
     должен оставаться «видимым», иначе сайт решит, что плеер спрятан. */
  .adsbox, .ad-banner, .banner_ad, [data-ad] { visibility: visible !important; }
  #player_block {
    position: fixed !important;
    inset: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
    max-width: none !important;
    max-height: none !important;
    margin: 0 !important;
    padding: 0 !important;
    aspect-ratio: auto !important;
    border-radius: 0 !important;
    background: #000 !important;
    z-index: 2147483647 !important;
  }
  #player_block video, #player_block iframe, #player_block hlsjs-video {
    width: 100% !important;
    height: 100% !important;
  }
</style>`;

const EMBED_BRIDGE = `<script id="sf-embed-bridge">
(function () {
  var ORIGIN = "${ORIGIN}";
  // Адрес прокси строится от нашего origin и только в абсолютном виде: путь,
  // начинающийся со слэша, разрешался бы от <base> и уходил мимо прокси.
  var RAW = location.origin + "/api/embed/liveball/raw?url=";

  // Прокси нужен двум видам запросов страницы:
  //   * абсолютным адресам liveball.sx, которые скрипты собирают сами;
  //   * её собственным путям вида /api/... — они разрешаются от нашего origin
  //     (см. <base>), а там по этим адресам живёт API нашего приложения.
  // Запросы к самому прокси (/api/embed/...) не трогаем: иначе будет петля.
  function toProxy(input) {
    try {
      var url = new URL(String(input), document.baseURI);
      var path = url.pathname + url.search;

      if (url.pathname.indexOf("/api/embed/") === 0) return null;
      if (url.origin === ORIGIN) return RAW + encodeURIComponent(path);
      if (url.origin === location.origin && url.pathname.indexOf("/api/") === 0) {
        return RAW + encodeURIComponent(path);
      }

      return null;
    } catch (error) {
      return null;
    }
  }

  var nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function (input, init) {
      var target = toProxy(typeof input === "string" ? input : input && input.url);
      if (!target) return nativeFetch.call(this, input, init);

      try {
        if (typeof input === "string") return nativeFetch.call(this, target, init);
        return nativeFetch.call(this, new Request(target, input), init);
      } catch (error) {
        return nativeFetch.call(this, input, init);
      }
    };
  }

  var nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    var target = toProxy(url);
    if (target) arguments[1] = target;
    return nativeOpen.apply(this, arguments);
  };

  if (navigator.sendBeacon) {
    var nativeBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      return nativeBeacon(toProxy(url) || url, data);
    };
  }
})();
</script>`;

// Абсолютные ссылки сайта в разметке переводим на наш origin: иначе браузер
// тянет эти файлы кросс-сайтово, а такие ответы сайт отдаёт с ошибкой, и они
// блокируются (403 + ORB/CORS), оставляя плеер без скриптов.
const rewriteHostToSelf = (html, selfOrigin) =>
  html.replace(/https?:\/\/(?:www\.)?liveball\.sx\//g, `${selfOrigin}/`);

const buildEmbedDocument = (html, selfOrigin) => {
  const cleaned = rewriteHostToSelf(stripFrameBuster(html), selfOrigin);
  const injection = `<base href="${selfOrigin}/">${EMBED_STYLE}${EMBED_BRIDGE}`;

  const headAt = cleaned.search(/<head[^>]*>/i);
  if (headAt === -1) return injection + cleaned;

  const insertAt = cleaned.indexOf(">", headAt) + 1;
  return cleaned.slice(0, insertAt) + injection + cleaned.slice(insertAt);
};

// ---------------------------------------------------------------------------
// Публичные обработчики
// ---------------------------------------------------------------------------

// Файлы сайта, которые страница тянет по своим обычным путям: скрипты плеера,
// стили, шрифты, картинки и служебный пиксель. Хост у прокси фиксированный,
// поэтому путь может быть только «плоским» — без "..".
export const ASSET_PATH_RE =
  /^\/(?:public\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*|albert|favicon\.ico)$/;

export const getEmbedPage = async (rawPath, { selfOrigin }) => {
  const path = assertPath(rawPath, MATCH_PATH_RE, "адрес матча");
  const response = await liveballRequest(path);
  const contentType = String(response.headers["content-type"] ?? "");

  if (response.status >= 400 || !contentType.includes("text/html")) {
    throw new EmbedProxyError(
      502,
      `LiveBall не отдал страницу матча (HTTP ${response.status}).`,
    );
  }

  return {
    status: 200,
    html: buildEmbedDocument(
      Buffer.from(response.data).toString("utf8"),
      selfOrigin,
    ),
    cookies: response.headers["set-cookie"] ?? [],
  };
};

// Статика сайта для страницы матча: отдаётся с нашего origin, иначе браузер
// запрашивал бы её кросс-сайтово и часть ответов блокировалась бы (ORB).
export const getAsset = async (requestUrl) => {
  const path = assertTarget(requestUrl, ASSET_PATH_RE, "адрес файла");
  const response = await liveballRequest(path);

  return {
    status: response.status,
    contentType: String(
      response.headers["content-type"] ?? "application/octet-stream",
    ),
    cacheControl: response.headers["cache-control"] ?? null,
    data: Buffer.from(response.data ?? ""),
  };
};

export const proxyRaw = async (
  rawPath,
  { method = "GET", body, headers = {} } = {},
) => {
  const path = assertTarget(rawPath, SAFE_PATH_RE, "адрес запроса");
  const response = await liveballRequest(path, { method, data: body, headers });

  return {
    status: response.status,
    contentType: String(
      response.headers["content-type"] ?? "application/octet-stream",
    ),
    data: Buffer.from(response.data ?? ""),
    cookies: response.headers["set-cookie"] ?? [],
  };
};

