import express from "express";
import {
  ASSET_PATH_RE,
  EmbedProxyError,
  getAsset,
  getEmbedPage,
  proxyRaw,
} from "../services/embedProxy.js";

// ---------------------------------------------------------------------------
// Прокси плеера LiveBall — см. services/embedProxy.js
// ---------------------------------------------------------------------------
// Роутер подключается в index.js ДО express.json(): тело запросов самой
// страницы нужно переслать upstream как есть, поэтому разбором занимается он
// сам (express.raw ниже), а не общий JSON-парсер приложения.

const router = express.Router();

const rawBody = express.raw({ type: () => true, limit: "2mb" });

const readPath = (req) => String(req.query.url ?? "");

// Наш origin (тот, по которому браузер открыл плеер): он становится <base>
// страницы матча, поэтому её скрипты и запросы идут к нам, а не на liveball.sx.
const selfOrigin = (req) => `${req.protocol}://${req.get("host")}`;

// Cookie LiveBall переносятся на наш origin: страница обслуживается с него, а
// Domain=liveball.sx и Secure привязали бы их к чужому домену.
const applyCookies = (res, cookies) => {
  for (const cookie of cookies) {
    res.append(
      "Set-Cookie",
      String(cookie)
        .replace(/;\s*Domain=[^;]*/gi, "")
        .replace(/;\s*Secure/gi, ""),
    );
  }
};

const fail = (res, error) => {
  const status = error instanceof EmbedProxyError ? error.status : 502;
  const message =
    error instanceof EmbedProxyError
      ? error.message
      : "Не удалось открыть трансляцию LiveBall.";

  console.error("[embed] liveball:", error.message);

  res
    .status(status)
    .type("html")
    .send(
      `<!doctype html><meta charset="utf-8"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#9ca3af;font:14px system-ui">${message}</body>`,
    );
};

// Страница матча: только плеер, без обвязки сайта.
router.get("/liveball", async (req, res) => {
  try {
    const page = await getEmbedPage(readPath(req), {
      selfOrigin: selfOrigin(req),
    });
    applyCookies(res, page.cookies);
    res.status(page.status).type("html").send(page.html);
  } catch (error) {
    fail(res, error);
  }
});

// Служебные запросы самой страницы (её API, счётчики) — прозрачная передача.
router.all("/liveball/raw", rawBody, async (req, res) => {
  try {
    const hasBody =
      ["POST", "PUT", "PATCH"].includes(req.method) && req.body?.length > 0;

    const upstream = await proxyRaw(readPath(req), {
      method: req.method,
      body: hasBody ? req.body : undefined,
      headers: {
        ...(req.headers["content-type"]
          ? { "Content-Type": req.headers["content-type"] }
          : {}),
        ...(req.headers.cookie ? { Cookie: req.headers.cookie } : {}),
      },
    });

    applyCookies(res, upstream.cookies);
    res.status(upstream.status).type(upstream.contentType).send(upstream.data);
  } catch (error) {
    fail(res, error);
  }
});

// Файлы сайта, которые просит страница матча (скрипты плеера, стили, шрифты,
// картинки): отдаём их с нашего origin по тем же путям. Кросс-сайтовые запросы
// сайт отсекает (403), а браузер такие ответы блокирует (ORB/CORS) — из-за
// этого плеер раньше оставался пустым.
export const assetsRouter = express.Router();

assetsRouter.get(ASSET_PATH_RE, async (req, res) => {
  try {
    const asset = await getAsset(req.originalUrl);

    if (asset.cacheControl) res.set("Cache-Control", asset.cacheControl);
    res.status(asset.status).type(asset.contentType).send(asset.data);
  } catch (error) {
    // Тело ответа в плеере не показывается: важно лишь, чтобы сбой одного файла
    // не превращался в HTML-страницу внутри <script>.
    const status = error instanceof EmbedProxyError ? error.status : 502;
    console.error("[embed] liveball asset:", error.message);
    res.status(status).end();
  }
});

export default router;
