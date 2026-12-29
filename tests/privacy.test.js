const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const storageApi = require("../public/storage");

const ROOT = path.resolve(__dirname, "..");
const EXPECTED_FILES = [
  ".env.example",
  ".gitignore",
  ".vercelignore",
  "README.md",
  "api/transcribe.js",
  "package-lock.json",
  "package.json",
  "public/app.js",
  "public/index.html",
  "public/settings.html",
  "public/settings.js",
  "public/storage.js",
  "public/styles.css",
  "server/intake.js",
  "tests/api.test.js",
  "tests/intake.test.js",
  "tests/privacy.test.js",
  "vercel.json",
].sort();

class FakeStorage {
  constructor() {
    this.values = new Map();
  }

  getItem(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }

  setItem(key, value) {
    this.values.set(key, String(value));
  }

  removeItem(key) {
    this.values.delete(key);
  }

  keys() {
    return [...this.values.keys()];
  }
}

function sourceFiles(directory, prefix = "") {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const localArtifact = !entry.isDirectory() && ((entry.name.startsWith(".env") && entry.name !== ".env.example") || entry.name === ".DS_Store");
    if (localArtifact || [".git", ".vercel", "node_modules", "coverage", "test-results", "playwright-report"].includes(entry.name)) {
      return [];
    }
    const relative = path.join(prefix, entry.name);
    const absolute = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(absolute, relative) : [relative];
  });
}

test("public source tree contains exactly the approved files", () => {
  assert.deepEqual(sourceFiles(ROOT).sort(), EXPECTED_FILES);
});

test("file allowlist ignores local environment artifacts but keeps public files", () => {
  const temporary = fs.mkdtempSync(path.join(ROOT, "source-files-test-"));
  try {
    for (const name of [".env", ".env.local", ".env.production", ".DS_Store", ".env.example", "keep.js"]) {
      fs.writeFileSync(path.join(temporary, name), name === ".env.example" ? "TOKEN=\n" : "synthetic\n");
    }
    assert.deepEqual(sourceFiles(temporary).sort(), [".env.example", "keep.js"]);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

test("browser assets contain no AI provider endpoint or credential handling", () => {
  for (const file of sourceFiles(path.join(ROOT, "public"))) {
    const content = fs.readFileSync(path.join(ROOT, "public", file), "utf8");
    assert.doesNotMatch(content, /space\.ai-builders\.com|AI_BUILDER|backend\/v1|Authorization\s*:/);
  }
});

test("source files contain no local absolute paths or populated API keys", () => {
  const localPath = new RegExp(`/${"Users"}/`);
  for (const file of EXPECTED_FILES) {
    const content = fs.readFileSync(path.join(ROOT, file), "utf8");
    assert.doesNotMatch(content, localPath, file);
    if (file !== ".env.example") {
      const populatedKey = new RegExp(["AI_BUILDER_(?:TOKEN|API_KEY|KEY)", String.raw`\s*=\s*`, String.raw`[^\s"']+`].join(""));
      assert.doesNotMatch(content, populatedKey, file);
    }
  }
  const example = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
  const tokenName = ["AI", "BUILDER", "TOKEN"].join("_");
  assert.match(example, new RegExp(`^${tokenName}=$`, "m"));
  assert.match(example, /^VOICEFLOW_ACCESS_KEY=$/m);
});

test("copy records keep the original and edited versions as one pair", () => {
  const local = new FakeStorage();
  const session = new FakeStorage();
  storageApi.saveSettings(local, session, { saveContent: true, names: "示例名单" });
  const result = storageApi.upsertPair(local, {
    id: "pair_test",
    original: "模型初稿",
    edited: "用户编辑稿",
    changes: "无修改",
  }, new Date("2027-01-02T03:04:05Z"));
  assert.equal(result.saved, true);
  assert.deepEqual(storageApi.getPairs(local), [{
    id: "pair_test",
    original: "模型初稿",
    edited: "用户编辑稿",
    changes: "无修改",
    createdAt: "2027-01-02T03:04:05.000Z",
    savedAt: "2027-01-02T03:04:05.000Z",
  }]);
  assert.equal(storageApi.getNames(local, session), "示例名单");
});

test("repeated copies update one pair instead of adding a duplicate", () => {
  const local = new FakeStorage();
  const session = new FakeStorage();
  storageApi.saveSettings(local, session, { saveContent: true, names: "示例名单" });
  const first = storageApi.upsertPair(local, {
    original: "模型初稿",
    edited: "模型初稿",
    changes: "无修改",
  }, new Date("2027-01-02T03:04:05Z"));
  const second = storageApi.upsertPair(local, {
    id: first.pair.id,
    original: "模型初稿",
    edited: "用户编辑稿",
    changes: "无修改",
  }, new Date("2027-01-02T03:04:06Z"));
  const pairs = storageApi.getPairs(local);
  assert.equal(first.count, 1);
  assert.equal(second.count, 1);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].id, first.pair.id);
  assert.equal(pairs[0].original, "模型初稿");
  assert.equal(pairs[0].edited, "用户编辑稿");
  assert.equal(pairs[0].createdAt, "2027-01-02T03:04:05.000Z");
  assert.equal(pairs[0].savedAt, "2027-01-02T03:04:06.000Z");
});

test("independent tabs preserve different pairs and clear every per-pair record", () => {
  const native = new FakeStorage();
  const first = storageApi.getBrowserStores({ localStorage: native, sessionStorage: new FakeStorage() });
  const second = storageApi.getBrowserStores({ localStorage: native, sessionStorage: new FakeStorage() });
  storageApi.saveSettings(first.local, first.session, { saveContent: true, names: "示例名单" });
  storageApi.upsertPair(first.local, { id: "pair_first", original: "初稿一", edited: "编辑一", changes: "无修改" });
  storageApi.upsertPair(second.local, { id: "pair_second", original: "初稿二", edited: "编辑二", changes: "无修改" });
  assert.deepEqual(storageApi.getPairs(first.local).map((pair) => pair.id).sort(), ["pair_first", "pair_second"]);
  assert.deepEqual(storageApi.getPairs(second.local).map((pair) => pair.id).sort(), ["pair_first", "pair_second"]);
  assert.equal(storageApi.clearContent(second.local, second.session), true);
  assert.equal(storageApi.getPairs(first.local).length, 0);
  assert.equal(native.keys().some((key) => key.startsWith(storageApi.PAIR_PREFIX)), false);
});

test("per-pair records override the same legacy id without duplication", () => {
  const local = new FakeStorage();
  const session = new FakeStorage();
  storageApi.saveSettings(local, session, { saveContent: true, names: "" });
  local.setItem(storageApi.PAIRS_KEY, JSON.stringify([{ id: "shared", original: "初稿", edited: "旧编辑", changes: "无修改" }]));
  storageApi.upsertPair(local, { id: "shared", original: "初稿", edited: "新编辑", changes: "无修改" });
  const pairs = storageApi.getPairs(local);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].edited, "新编辑");
});

test("no-save mode keeps names in session and never writes new pairs", () => {
  const local = new FakeStorage();
  const session = new FakeStorage();
  storageApi.saveSettings(local, session, { saveContent: true, names: "旧名单" });
  storageApi.upsertPair(local, { original: "已有初稿", edited: "已有编辑", changes: "无修改" });
  storageApi.saveSettings(local, session, { saveContent: false, names: "临时名单" });
  assert.equal(storageApi.getNames(local, session), "临时名单");
  assert.equal(storageApi.getSettings(local).names, "");
  const result = storageApi.upsertPair(local, { original: "新初稿", edited: "新编辑", changes: "无修改" });
  assert.equal(result.saved, false);
  const autoSaved = storageApi.upsertPair(local, { original: "新初稿", edited: "自动编辑", changes: "无修改" });
  assert.equal(autoSaved.saved, false);
  assert.equal(storageApi.getPairs(local).length, 1);
  storageApi.clearContent(local, session);
  assert.equal(storageApi.getPairs(local).length, 0);
  assert.equal(storageApi.getNames(local, session), "");
});

test("falls back to page memory when browser storage is blocked", () => {
  const root = {};
  Object.defineProperties(root, {
    localStorage: { get() { throw new Error("SecurityError"); } },
    sessionStorage: { get() { throw new Error("SecurityError"); } },
  });
  const stores = storageApi.getBrowserStores(root);
  const saved = storageApi.saveSettings(stores.local, stores.session, { saveContent: true, names: "临时名单" });
  assert.equal(saved.persisted, false);
  assert.equal(storageApi.getNames(stores.local, stores.session), "临时名单");
  const pair = storageApi.upsertPair(stores.local, { original: "初稿", edited: "编辑稿", changes: "无修改" });
  assert.equal(pair.saved, true);
  assert.equal(pair.persistent, false);
  assert.equal(storageApi.getPairs(stores.local).length, 1);
});

test("reports quota failures without losing the in-memory copy", () => {
  const native = {
    getItem() { return null; },
    setItem() { throw new Error("QuotaExceededError"); },
    removeItem() { throw new Error("QuotaExceededError"); },
  };
  const stores = storageApi.getBrowserStores({ localStorage: native, sessionStorage: new FakeStorage() });
  const saved = storageApi.saveSettings(stores.local, stores.session, { saveContent: true, names: "名单" });
  assert.equal(saved.persisted, false);
  const pair = storageApi.upsertPair(stores.local, { original: "初稿", edited: "编辑稿", changes: "无修改" });
  assert.equal(pair.persistent, false);
  assert.equal(storageApi.getPairs(stores.local)[0].edited, "编辑稿");
});

test("keeps no-save mode when native settings are stale and a write fails", () => {
  const native = new FakeStorage();
  native.setItem(storageApi.SETTINGS_KEY, JSON.stringify({ saveContent: true, names: "旧合成名单" }));
  native.setItem(storageApi.PAIRS_KEY, JSON.stringify([{ original: "旧初稿", edited: "旧编辑" }]));
  const originalPairs = native.getItem(storageApi.PAIRS_KEY);
  const nativeSet = native.setItem.bind(native);
  let failWrites = true;
  native.setItem = (key, value) => {
    if (failWrites) {
      throw new Error("QuotaExceededError");
    }
    return nativeSet(key, value);
  };
  const stores = storageApi.getBrowserStores({ localStorage: native, sessionStorage: new FakeStorage() });
  const saved = storageApi.saveSettings(stores.local, stores.session, { saveContent: false, names: "新临时名单" });
  assert.equal(saved.persisted, false);
  assert.equal(storageApi.getSettings(stores.local).saveContent, false);
  assert.equal(storageApi.getNames(stores.local, stores.session), "新临时名单");
  failWrites = false;
  assert.equal(storageApi.upsertPair(stores.local, { original: "新初稿", edited: "新编辑", changes: "无修改" }).saved, false);
  assert.equal(native.getItem(storageApi.PAIRS_KEY), originalPairs);
});

test("keeps a pending pair readable after quota failure with existing native pairs", () => {
  const native = new FakeStorage();
  native.setItem(storageApi.PAIRS_KEY, JSON.stringify([{ original: "旧初稿", edited: "旧编辑" }]));
  native.setItem = () => { throw new Error("QuotaExceededError"); };
  const stores = storageApi.getBrowserStores({ localStorage: native, sessionStorage: new FakeStorage() });
  assert.equal(storageApi.getPairs(stores.local).length, 1);
  const result = storageApi.upsertPair(stores.local, { original: "新初稿", edited: "新编辑", changes: "无修改" });
  assert.equal(result.persistent, false);
  assert.equal(storageApi.getPairs(stores.local).length, 2);
  assert.equal(storageApi.getPairs(stores.local)[1].edited, "新编辑");
});

test("both pages disclose processing, storage and the no-save option", () => {
  for (const name of ["index.html", "settings.html"]) {
    const html = fs.readFileSync(path.join(ROOT, "public", name), "utf8");
    assert.match(html, /音频、识别原文和名单会发送给 AI Builder Space 用于本次处理/);
    assert.match(html, /当前浏览器/);
    assert.match(html, /不写入新的修改对/);
    assert.match(html, /标签页关闭/);
    assert.match(html, /已有记录需手动清除/);
    assert.doesNotMatch(html, />仅本机</);
  }
  const index = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
  assert.match(index, /<textarea id="output-text"/);
  assert.match(index, /<button id="copy-button"/);
  assert.match(index, /type="file"/);
  assert.match(index, /id="record-button"/);
  assert.match(index, /id="access-key"[^>]*aria-describedby="access-message"/);
  assert.match(index, /id="access-message"[^>]*aria-live="polite"/);
  assert.match(index, /\.webm,audio\/mp4/);
  const settings = fs.readFileSync(path.join(ROOT, "public", "settings.html"), "utf8");
  assert.match(settings, /maxlength="20000"/);
  assert.match(settings, /placeholder="例如：示例姓名，示例术语"/);
});
