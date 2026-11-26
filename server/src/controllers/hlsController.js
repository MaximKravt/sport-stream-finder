import express from "express";
import { fetchHls, HlsProxyError, hlsProxyEnabled } from "../services/hlsProxy.js";

const router = express.Router();

// GET /api/hls?url=<ссылка>
// Манифест возвращается текстом с переписанными ссылками, сегмент — потоком.
// Клиент (hls.js) обращается к этому адресу вместо сайта-источника, поэтому
// CORS, Referer и mixed content больше не мешают воспроизведению.
router.get("/", async (req, res) => {
  if (!hlsProxyEnabled()) {
    return res.status(404).json({ error: "HLS-прокси отключён (STREAM_HLS_PROXY=0)." });
  }

  const target = String(req.query.url ?? "");
  if (!target) {
    return res.status(400).json({ error: "Параметр url обязателен." });
  }

  try {
    const result = await fetchHls(target, { range: req.headers.range });

    if (typeof result.playlist === "string") {
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
      // Живой манифест меняется каждые несколько секунд — кэшировать нельзя.
      res.setHeader("Cache-Control", "no-store");
      return res.send(result.playlist);
    }

    res.status(result.status);
    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Cache-Control", "no-store");
    if (result.acceptRanges) res.setHeader("Accept-Ranges", result.acceptRanges);
    if (result.contentLength) res.setHeader("Content-Length", result.contentLength);
    if (result.contentRange) res.setHeader("Content-Range", result.contentRange);

    // Клиент закрыл вкладку или переключил поток — upstream больше не нужен.
    res.on("close", () => result.stream?.destroy?.());

    result.stream.on("error", () => {
      if (!res.headersSent) res.status(502);
      res.end();
    });

    result.stream.pipe(res);
  } catch (error) {
    if (error instanceof HlsProxyError) {
      return res.status(error.status).json({ error: error.message });
    }

    console.error("[hls] proxy failed:", error.message);
    res.status(502).json({ error: "Не удалось получить поток." });
  }
});

export default router;