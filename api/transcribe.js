const crypto = require("node:crypto");
const { IntakeError, MAX_AUDIO_BYTES, configuredApiKeys, processAudio } = require("../server/intake");

const MAX_REQUEST_BYTES = 4400000;
const FAILURE_LIMIT = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const REQUEST_LIMIT = 30;
const REQUEST_WINDOW_MS = 60 * 60 * 1000;
const rateLimits = new Map();

function sendJson(res, statusCode, payload) {
  if (res.destroyed || res.writableEnded) {
    return;
  }
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function matchesAccessKey(actual, expected) {
  const actualDigest = crypto.createHash("sha256").update(String(actual || "")).digest();
  const expectedDigest = crypto.createHash("sha256").update(String(expected || "")).digest();
  return crypto.timingSafeEqual(actualDigest, expectedDigest);
}

function validateOrigin(req) {
  if (req.headers["sec-fetch-site"] === "cross-site") {
    return false;
  }
  const origin = req.headers.origin;
  if (!origin) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    const host = String(req.headers.host || "");
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
    return parsed.host === host && (parsed.protocol === "https:" || local);
  } catch {
    return false;
  }
}

function clientKey(req) {
  return String(req.headers["x-real-ip"] || (req.socket && req.socket.remoteAddress) || "unknown")
    .split(",", 1)[0]
    .trim();
}

function rateEntry(key) {
  if (!rateLimits.has(key)) {
    if (rateLimits.size >= 5000) {
      rateLimits.delete(rateLimits.keys().next().value);
    }
    rateLimits.set(key, { failures: [], requests: [] });
  }
  return rateLimits.get(key);
}

function limitedFor(entry, field, limit, windowMs) {
  const now = Date.now();
  entry[field] = entry[field].filter((timestamp) => now - timestamp < windowMs);
  if (entry[field].length < limit) {
    return 0;
  }
  return Math.max(1, Math.ceil((entry[field][0] + windowMs - now) / 1000));
}

function sendRateLimited(res, retryAfter) {
  res.setHeader("Retry-After", String(retryAfter));
  sendJson(res, 429, { error: "请求过于频繁，请稍后再试。" });
}

async function readJsonBody(req) {
  const declaredLength = Number(req.headers["content-length"] || 0);
  if (declaredLength > MAX_REQUEST_BYTES) {
    throw new IntakeError("请求超过大小限制，请剪短音频后再试。", 413);
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_REQUEST_BYTES) {
      throw new IntakeError("请求超过大小限制，请剪短音频后再试。", 413);
    }
    chunks.push(chunk);
  }
  if (!chunks.length) {
    throw new IntakeError("请求内容为空。", 400);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new IntakeError("请求格式无效。", 400);
  }
}

async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    sendJson(res, 405, { error: "只支持 POST 请求。" });
    return;
  }
  if (!validateOrigin(req)) {
    sendJson(res, 403, { error: "请求来源无效。" });
    return;
  }
  const query = new URL(req.url || "/api/transcribe", "http://voiceflow.local").searchParams;
  const stream = query.get("stream") === "1";
  const verify = query.get("verify") === "1";
  const accessKey = String(process.env.VOICEFLOW_ACCESS_KEY || "");
  if (accessKey.length < 16) {
    sendJson(res, 503, { error: "服务器访问口令未配置或强度不足。" });
    return;
  }
  if (configuredApiKeys().some((key) => matchesAccessKey(key, accessKey))) {
    sendJson(res, 503, { error: "服务器凭证配置不安全，访问口令必须与识别服务凭证不同。" });
    return;
  }
  const entry = rateEntry(clientKey(req));
  const failureWait = limitedFor(entry, "failures", FAILURE_LIMIT, FAILURE_WINDOW_MS);
  if (failureWait) {
    sendRateLimited(res, failureWait);
    return;
  }
  if (!matchesAccessKey(req.headers["x-voiceflow-access"], accessKey)) {
    entry.failures.push(Date.now());
    sendJson(res, 401, { error: "访问口令不正确。" });
    return;
  }
  entry.failures = [];
  if (verify) {
    sendJson(res, 200, { verified: true });
    return;
  }
  const requestWait = limitedFor(entry, "requests", REQUEST_LIMIT, REQUEST_WINDOW_MS);
  if (requestWait) {
    sendRateLimited(res, requestWait);
    return;
  }
  entry.requests.push(Date.now());
  const requestController = new AbortController();
  const onResponseClose = () => {
    if (!res.writableEnded) {
      requestController.abort();
    }
  };
  if (typeof res.once === "function") {
    res.once("close", onResponseClose);
  }
  try {
    const body = await readJsonBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new IntakeError("请求格式无效。", 400);
    }
    if (stream) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      const sendEvent = (payload) => {
        if (!res.destroyed && !res.writableEnded) {
          res.write(`${JSON.stringify(payload)}\n`);
        }
      };
      try {
        const result = await processAudio({
          encodedAudio: body.audio,
          mimeType: body.mimeType,
          names: body.names,
          onProgress: (stage) => sendEvent({ type: "stage", stage }),
          signal: requestController.signal,
        });
        sendEvent({ type: "result", result });
      } catch (error) {
        if (!requestController.signal.aborted) {
          const message = error instanceof IntakeError ? error.message : "处理失败，请稍后重试。";
          sendEvent({ type: "error", error: message });
        }
      } finally {
        if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
      }
      return;
    }
    const result = await processAudio({
      encodedAudio: body.audio,
      mimeType: body.mimeType,
      names: body.names,
      signal: requestController.signal,
    });
    sendJson(res, 200, result);
  } catch (error) {
    if (requestController.signal.aborted) {
      return;
    }
    const statusCode = error instanceof IntakeError ? error.statusCode : 500;
    const message = error instanceof IntakeError ? error.message : "处理失败，请稍后重试。";
    sendJson(res, statusCode, { error: message });
  } finally {
    if (typeof res.off === "function") {
      res.off("close", onResponseClose);
    }
  }
}

module.exports = handler;
module.exports.config = {
  maxDuration: 60,
  api: { bodyParser: false },
};
module.exports.matchesAccessKey = matchesAccessKey;
module.exports.validateOrigin = validateOrigin;
module.exports.MAX_AUDIO_BYTES = MAX_AUDIO_BYTES;
module.exports.rateLimits = rateLimits;
module.exports.REQUEST_LIMIT = REQUEST_LIMIT;
