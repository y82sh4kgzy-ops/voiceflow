const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CHANGES_MARK,
  RESULT_MARK,
  buildCorrectionMessages,
  decodeAudio,
  extractTranscript,
  normalizeChanges,
  parseCleanedResponse,
  processAudio,
  repairSourceLineNumbers,
  validateChanges,
} = require("../server/intake");

test("parses the production cleaned-text and change-list responses", () => {
  const cleaned = parseCleanedResponse(`${RESULT_MARK}\n第一句。\n\n第二句。\n${CHANGES_MARK}\n嗯，第一句 → 第一句 | 依据：整理规则第 2 条（原转写第 1 行）`);
  const changes = normalizeChanges(`${RESULT_MARK}\n第一句。\n${CHANGES_MARK}\n嗯，第一句 → 第一句 | 依据：整理规则第 2 条（原转写第 1 行）`);
  assert.equal(cleaned, "第一句。\n\n第二句。");
  assert.match(changes, /原转写第 1 行/);
});

test("accepts plain production text and defaults an empty change list", () => {
  assert.equal(parseCleanedResponse("保持原话。"), "保持原话。");
  assert.equal(normalizeChanges(""), "无修改");
});

test("rejects an empty production cleaned response", () => {
  assert.throws(() => parseCleanedResponse(`${RESULT_MARK}\n${CHANGES_MARK}\n无修改`), /整理结果为空/);
});

test("extracts plain text and segment responses", () => {
  assert.equal(extractTranscript({ text: " 原文 " }), "原文");
  assert.equal(extractTranscript({ segments: [{ text: "一" }, { text: "二" }] }), "一\n二");
  assert.equal(extractTranscript({ sentences: [{ text: "甲" }, { text: "乙" }] }), "甲\n乙");
  assert.equal(extractTranscript({}), "");
});

test("validates audio and normalizes browser MIME parameters", () => {
  const source = Buffer.from("synthetic-audio");
  const decoded = decodeAudio(source.toString("base64"), "audio/webm;codecs=opus");
  assert.deepEqual(decoded.audio, source);
  assert.equal(decoded.mime.extension, "webm");
  assert.throws(() => decodeAudio("not base64!", "audio/webm"), /音频编码无效/);
  assert.throws(() => decodeAudio(source.toString("base64"), "text/plain"), /暂不支持/);
});

test("puts the current transcript and user-provided names into correction messages", () => {
  const messages = buildCorrectionMessages("原始转写", "示例术语：常见听错为示例词");
  assert.equal(messages[1].content, "原始转写");
  assert.match(messages[0].content, /示例术语/);
  assert.match(messages[0].content, /不做说话人分离/);
  assert.match(messages[0].content, /不合并、不删减、不总结/);
  assert.match(messages[0].content, /只输出整理后的正文/);
  assert.doesNotMatch(messages[0].content, /输出必须依次包含/);
});

test("processes audio through ASR then correction without returning the raw transcript", async (t) => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/audio/transcriptions")) {
      assert.match(options.headers.Authorization, /^Bearer /);
      assert.ok(options.body instanceof FormData);
      return new Response(JSON.stringify({ text: "嗯，测试 12 月。" }), { status: 200 });
    }
    const request = JSON.parse(options.body);
    assert.equal(request.model, "deepseek-v4-flash");
    if (calls.length === 2) {
      assert.equal(request.messages[1].content, "嗯，测试 12 月。");
      return new Response(JSON.stringify({
        choices: [{ message: { content: "测试 12 月。" } }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      choices: [{ message: { content: "嗯，测试 12 月。 → 测试 12 月。 | 依据：整理规则第 2 条（原转写第 1 行）" } }],
    }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_BUILDER_TOKEN;
  });
  process.env.AI_BUILDER_TOKEN = "synthetic-server-token";
  const stages = [];
  const result = await processAudio({
    encodedAudio: Buffer.from("audio").toString("base64"),
    mimeType: "audio/webm",
    names: "",
    onProgress: (stage) => stages.push(stage),
  });
  assert.deepEqual(stages, ["transcribing", "correcting", "complete"]);
  assert.deepEqual(result, {
    text: "测试 12 月。",
    changes: "嗯，测试 12 月。 → 测试 12 月。 | 依据：整理规则第 2 条（原转写第 1 行）",
  });
  assert.equal(calls.length, 3);
  assert.equal(Object.hasOwn(result, "rawTranscript"), false);
});

test("skips change-list generation when cleaning made no changes", async (t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ text: "保持原话" }), { status: 200 });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "保持原话" } }] }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_BUILDER_TOKEN;
  });
  process.env.AI_BUILDER_TOKEN = "synthetic-server-token";
  const result = await processAudio({ encodedAudio: Buffer.from("audio").toString("base64"), mimeType: "audio/webm", names: "" });
  assert.deepEqual(result, { text: "保持原话", changes: "无修改" });
  assert.equal(calls, 2);
});

test("accepts paragraph-only formatting without generating a change list", async (t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ text: "今天开会讨论预算然后散会" }), { status: 200 });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "今天开会讨论预算\n\n然后散会" } }] }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_BUILDER_TOKEN;
  });
  process.env.AI_BUILDER_TOKEN = "synthetic-server-token";
  const result = await processAudio({ encodedAudio: Buffer.from("audio").toString("base64"), mimeType: "audio/webm", names: "" });
  assert.deepEqual(result, { text: "今天开会讨论预算\n\n然后散会", changes: "无修改" });
  assert.equal(calls, 2);
});

test("retries a transient cleaning failure and then completes both stages", async (t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ text: "原始" }), { status: 200 });
    }
    if (calls === 2) {
      return new Response("busy", { status: 429 });
    }
    const content = calls === 3 ? "整理" : "原始 → 整理 | 依据：整理规则第 2 条（原转写第 1 行）";
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_BUILDER_TOKEN;
  });
  process.env.AI_BUILDER_TOKEN = "synthetic-server-token";
  const result = await processAudio({ encodedAudio: Buffer.from("audio").toString("base64"), mimeType: "audio/webm", names: "" });
  assert.equal(result.text, "整理");
  assert.equal(calls, 4);
});

test("infers a missing source line number when the original text is exact", async (t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ text: "原始" }), { status: 200 });
    }
    let content = "整理";
    if (calls === 3) {
      content = "原始 → 整理 | 依据：整理规则";
    } else if (calls === 4) {
      content = "原始 → 整理 | 依据：整理规则第 2 条（原转写第 1 行）";
    }
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_BUILDER_TOKEN;
  });
  process.env.AI_BUILDER_TOKEN = "synthetic-server-token";
  const result = await processAudio({ encodedAudio: Buffer.from("audio").toString("base64"), mimeType: "audio/webm", names: "" });
  assert.equal(result.text, "整理");
  assert.match(result.changes, /原转写第 1 行/);
  assert.equal(calls, 3);
});

test("does not retry an upstream credential configuration error", async (t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return calls === 1
      ? new Response(JSON.stringify({ text: "原始" }), { status: 200 })
      : new Response("unauthorized", { status: 401 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_BUILDER_TOKEN;
  });
  process.env.AI_BUILDER_TOKEN = "synthetic-server-token";
  await assert.rejects(
    processAudio({ encodedAudio: Buffer.from("audio").toString("base64"), mimeType: "audio/webm", names: "" }),
    (error) => error.statusCode === 503,
  );
  assert.equal(calls, 2);
});

test("rejects missing and out-of-range source line numbers", () => {
  assert.throws(
    () => validateChanges("原始", "整理", "原始 → 整理 | 依据：整理规则"),
    /有效的原转写行号/,
  );
  assert.throws(
    () => validateChanges("原始", "整理", "原始 → 整理 | 依据：整理规则（原转写第 2 行）"),
    /有效的原转写行号/,
  );
});

test("does not guess across repeated lines and verifies declared line positions", () => {
  const missing = "原始 → 整理 | 依据：整理规则";
  assert.equal(repairSourceLineNumbers(missing, "原始\n原始"), missing);
  assert.throws(() => validateChanges("原始\n原始", "整理\n整理", missing), /有效的原转写行号/);
  assert.throws(
    () => validateChanges("上一行\n原始", "上一行\n整理", "原始 → 整理 | 依据：整理规则（原转写第 1 行）"),
    /有效的原转写行号/,
  );
  assert.doesNotThrow(() => validateChanges(
    "原始\n原始",
    "整理\n整理",
    "原始 → 整理 | 依据：整理规则（原转写第 1 行）\n原始 → 整理 | 依据：整理规则（原转写第 2 行）",
  ));
});

test("allows expansion and partial replacements without rejecting retained source text", () => {
  assert.doesNotThrow(() => validateChanges(
    "Builder Space\n原始和原始",
    "AI Builder Space\n整理和原始",
    "Builder Space → AI Builder Space | 依据：术语纠错（原转写第 1 行）\n原始 → 整理 | 依据：示例规则（原转写第 2 行）",
  ));
});

test("validates edits across paragraph splits and a later duplicate in the same line", () => {
  assert.doesNotThrow(() => validateChanges(
    "嗯，第一句。第二句。第三句。",
    "第一句。\n\n第二句。\n\n第三句。",
    "嗯，第一句。 → 第一句。 | 依据：整理规则第 3 条（原转写第 1 行）",
  ));
  assert.doesNotThrow(() => validateChanges(
    "原始和原始",
    "原始和整理",
    "原始 → 整理 | 依据：示例规则（原转写第 1 行）",
  ));
});

test("rejects extra edits and untracked additions missing from the change list", () => {
  assert.throws(
    () => validateChanges("原始\n保持", "整理\n额外", "原始 → 整理 | 依据：示例规则（原转写第 1 行）"),
    /漏列了正文中的修改/,
  );
  assert.throws(
    () => validateChanges("原始", "整理\n新增", "原始 → 整理 | 依据：示例规则（原转写第 1 行）"),
    /漏列了正文中的修改/,
  );
});

test("validates a whole-line deletion when the source occurrence count decreases", () => {
  assert.doesNotThrow(() => validateChanges(
    "重复\n重复",
    "重复",
    "重复 →  | 依据：删除紧挨重复句（原转写第 2 行）",
  ));
});

test("aborts an in-flight upstream request instead of starting later stages", async (t) => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let calls = 0;
  let requestSignal = null;
  globalThis.fetch = (url, options) => {
    calls += 1;
    requestSignal = options.signal;
    return new Promise((_, reject) => {
      requestSignal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_BUILDER_TOKEN;
  });
  process.env.AI_BUILDER_TOKEN = "synthetic-server-token";
  const pending = processAudio({
    encodedAudio: Buffer.from("audio").toString("base64"),
    mimeType: "audio/webm",
    names: "",
    signal: controller.signal,
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  controller.abort();
  await assert.rejects(pending, (error) => error.statusCode === 499);
  assert.equal(requestSignal.aborted, true);
  assert.equal(calls, 1);
});

test("does not retry a permanent upstream 400 during cleaning", async (t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return calls === 1
      ? new Response(JSON.stringify({ text: "原始" }), { status: 200 })
      : new Response("bad request", { status: 400 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_BUILDER_TOKEN;
  });
  process.env.AI_BUILDER_TOKEN = "synthetic-server-token";
  await assert.rejects(processAudio({ encodedAudio: Buffer.from("audio").toString("base64"), mimeType: "audio/webm", names: "" }));
  assert.equal(calls, 2);
});

test("does not retry a permanent upstream 413 during change-list generation", async (t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ text: "原始" }), { status: 200 });
    }
    if (calls === 2) {
      return new Response(JSON.stringify({ choices: [{ message: { content: "整理" } }] }), { status: 200 });
    }
    return new Response("too large", { status: 413 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_BUILDER_TOKEN;
  });
  process.env.AI_BUILDER_TOKEN = "synthetic-server-token";
  await assert.rejects(processAudio({ encodedAudio: Buffer.from("audio").toString("base64"), mimeType: "audio/webm", names: "" }));
  assert.equal(calls, 3);
});
