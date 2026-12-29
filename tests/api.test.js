const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const handler = require("../api/transcribe");
const { CHANGES_MARK, RESULT_MARK } = require("../server/intake");

function makeRequest(body, overrides = {}) {
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = Readable.from(payload);
  req.method = "POST";
  req.headers = {
    host: "voiceflow.example",
    "content-type": "application/json",
    "x-voiceflow-access": "test-access-key-long",
    ...(overrides.headers || {}),
  };
  Object.assign(req, overrides, { headers: req.headers });
  return req;
}

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end(body) {
      this.body = body;
    },
  };
}

function validBody() {
  return {
    audio: Buffer.from("synthetic-audio").toString("base64"),
    mimeType: "audio/webm",
    names: "示例术语",
  };
}

function setup(t, fetchImpl) {
  const originalFetch = globalThis.fetch;
  process.env.VOICEFLOW_ACCESS_KEY = "test-access-key-long";
  process.env.AI_BUILDER_TOKEN = "test-server-token-long";
  handler.rateLimits.clear();
  globalThis.fetch = fetchImpl || (async () => {
    throw new Error("unexpected network call");
  });
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.VOICEFLOW_ACCESS_KEY;
    delete process.env.AI_BUILDER_TOKEN;
    handler.rateLimits.clear();
  });
}

test("returns cleaned text and changes for an authorized same-origin request", async (t) => {
  let calls = 0;
  setup(t, async (url) => {
    calls += 1;
    if (url.endsWith("/audio/transcriptions")) {
      return new Response(JSON.stringify({ text: "原始转写" }), { status: 200 });
    }
    if (calls === 2) {
      return new Response(JSON.stringify({
        choices: [{ message: { content: "整理后文字" } }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      choices: [{ message: { content: "原始转写 → 整理后文字 | 依据：整理规则（原转写第 1 行）" } }],
    }), { status: 200 });
  });
  const req = makeRequest(validBody());
  const res = makeResponse();
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), {
    text: "整理后文字",
    changes: "原始转写 → 整理后文字 | 依据：整理规则（原转写第 1 行）",
  });
  assert.equal(calls, 3);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.doesNotMatch(res.body, /test-server-token-long/);
});

test("rejects a wrong access key before reading audio or calling upstream", async (t) => {
  let called = false;
  setup(t, async () => {
    called = true;
  });
  const req = makeRequest(validBody(), { headers: { "x-voiceflow-access": "wrong" } });
  const res = makeResponse();
  await handler(req, res);
  assert.equal(res.statusCode, 401);
  assert.equal(called, false);
});

test("rejects cross-site and non-POST requests", async (t) => {
  setup(t);
  const crossSite = makeResponse();
  await handler(makeRequest(validBody(), {
    headers: { origin: "https://attacker.example", host: "voiceflow.example" },
  }), crossSite);
  assert.equal(crossSite.statusCode, 403);

  const getRequest = makeRequest(undefined, { method: "GET" });
  const getResponse = makeResponse();
  await handler(getRequest, getResponse);
  assert.equal(getResponse.statusCode, 405);
});

test("rejects malformed audio without exposing internals", async (t) => {
  setup(t);
  const res = makeResponse();
  await handler(makeRequest({ ...validBody(), audio: "%%%" }), res);
  assert.equal(res.statusCode, 400);
  assert.match(JSON.parse(res.body).error, /音频编码无效/);
  assert.equal(Object.hasOwn(JSON.parse(res.body), "stack"), false);
});

test("uses declared request length for early size rejection", async (t) => {
  setup(t);
  const req = makeRequest(validBody(), { headers: { "content-length": "4400001" } });
  const res = makeResponse();
  await handler(req, res);
  assert.equal(res.statusCode, 413);
});

test("fails closed when server access configuration is absent", async (t) => {
  setup(t);
  delete process.env.VOICEFLOW_ACCESS_KEY;
  const res = makeResponse();
  await handler(makeRequest(validBody()), res);
  assert.equal(res.statusCode, 503);
});

test("rejects weak access keys and access keys identical to an AI credential", async (t) => {
  setup(t);
  process.env.VOICEFLOW_ACCESS_KEY = "short";
  const weakResponse = makeResponse();
  await handler(makeRequest(validBody()), weakResponse);
  assert.equal(weakResponse.statusCode, 503);

  process.env.VOICEFLOW_ACCESS_KEY = process.env.AI_BUILDER_TOKEN;
  const sharedResponse = makeResponse();
  await handler(makeRequest(validBody()), sharedResponse);
  assert.equal(sharedResponse.statusCode, 503);
  assert.match(JSON.parse(sharedResponse.body).error, /必须与识别服务凭证不同/);
});

test("rate-limits repeated wrong passwords without calling upstream", async (t) => {
  let called = false;
  setup(t, async () => {
    called = true;
  });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const res = makeResponse();
    await handler(makeRequest(validBody(), { headers: { "x-voiceflow-access": "wrong" } }), res);
    assert.equal(res.statusCode, 401);
  }
  const limited = makeResponse();
  await handler(makeRequest(validBody(), { headers: { "x-voiceflow-access": "wrong" } }), limited);
  assert.equal(limited.statusCode, 429);
  assert.equal(called, false);
});

test("enforces the accepted-request quota before calling upstream", async (t) => {
  let called = false;
  setup(t, async () => {
    called = true;
  });
  handler.rateLimits.set("unknown", {
    failures: [],
    requests: Array.from({ length: handler.REQUEST_LIMIT }, () => Date.now()),
  });
  const res = makeResponse();
  await handler(makeRequest(validBody()), res);
  assert.equal(res.statusCode, 429);
  assert.equal(called, false);
});
