(function attachStorage(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.VoiceFlowStorage = api;
  }
}(typeof globalThis !== "undefined" ? globalThis : this, function createStorageApi() {
  const SETTINGS_KEY = "voiceflow.settings.v1";
  const PAIRS_KEY = "voiceflow.pairs.v1";
  const SESSION_NAMES_KEY = "voiceflow.session-names.v1";

  function memoryStorage() {
    const values = new Map();
    return {
      getItem(key) {
        return values.has(key) ? values.get(key) : null;
      },
      setItem(key, value) {
        values.set(key, String(value));
        return true;
      },
      removeItem(key) {
        values.delete(key);
        return true;
      },
    };
  }

  function safeStorage(native, fallback) {
    const locallyWritten = new Set();
    return {
      getItem(key) {
        if (locallyWritten.has(key)) {
          return fallback.getItem(key);
        }
        if (native) {
          try {
            const value = native.getItem(key);
            if (value !== null) {
              fallback.setItem(key, value);
              return value;
            }
            fallback.removeItem(key);
          } catch {
            return fallback.getItem(key);
          }
        }
        return fallback.getItem(key);
      },
      setItem(key, value) {
        fallback.setItem(key, value);
        locallyWritten.add(key);
        if (!native) {
          return false;
        }
        try {
          native.setItem(key, value);
          locallyWritten.delete(key);
          return true;
        } catch {
          return false;
        }
      },
      removeItem(key) {
        fallback.removeItem(key);
        locallyWritten.add(key);
        if (!native) {
          return false;
        }
        try {
          native.removeItem(key);
          locallyWritten.delete(key);
          return true;
        } catch {
          return false;
        }
      },
    };
  }

  function getBrowserStores(root) {
    let local = null;
    let session = null;
    try {
      local = root.localStorage;
    } catch {
      local = null;
    }
    try {
      session = root.sessionStorage;
    } catch {
      session = null;
    }
    return {
      local: safeStorage(local, memoryStorage()),
      session: safeStorage(session, memoryStorage()),
    };
  }

  function parseJson(value, fallback) {
    try {
      return value ? JSON.parse(value) : fallback;
    } catch {
      return fallback;
    }
  }

  function getSettings(storage) {
    const saved = parseJson(storage.getItem(SETTINGS_KEY), null);
    if (!saved || typeof saved !== "object") {
      return { saveContent: true, names: "" };
    }
    return {
      saveContent: saved.saveContent !== false,
      names: saved.saveContent === false ? "" : String(saved.names || ""),
    };
  }

  function saveSettings(storage, session, settings) {
    const saveContent = settings.saveContent !== false;
    const names = String(settings.names || "");
    let results;
    if (saveContent) {
      results = [
        storage.setItem(SETTINGS_KEY, JSON.stringify({ saveContent, names })),
        session.removeItem(SESSION_NAMES_KEY),
      ];
    } else {
      results = [
        session.setItem(SESSION_NAMES_KEY, names),
        storage.setItem(SETTINGS_KEY, JSON.stringify({ saveContent, names: "" })),
      ];
    }
    return { saveContent, names, persisted: results.every((result) => result !== false) };
  }

  function getNames(storage, session) {
    const settings = getSettings(storage);
    return settings.saveContent ? settings.names : String(session.getItem(SESSION_NAMES_KEY) || "");
  }

  function getPairs(storage) {
    const pairs = parseJson(storage.getItem(PAIRS_KEY), []);
    return Array.isArray(pairs) ? pairs : [];
  }

  function appendPair(storage, original, edited, changes, now) {
    const settings = getSettings(storage);
    if (!settings.saveContent) {
      return { saved: false, count: getPairs(storage).length };
    }
    const pair = {
      original: String(original || ""),
      edited: String(edited || ""),
      changes: String(changes || ""),
      copiedAt: (now || new Date()).toISOString(),
    };
    const pairs = getPairs(storage);
    pairs.push(pair);
    const persisted = storage.setItem(PAIRS_KEY, JSON.stringify(pairs)) !== false;
    return { saved: true, persistent: persisted, pair, count: pairs.length };
  }

  function clearContent(storage, session) {
    return [
      storage.removeItem(PAIRS_KEY),
      storage.removeItem(SETTINGS_KEY),
      session.removeItem(SESSION_NAMES_KEY),
    ].every((result) => result !== false);
  }

  return {
    SETTINGS_KEY,
    PAIRS_KEY,
    SESSION_NAMES_KEY,
    appendPair,
    clearContent,
    getBrowserStores,
    getNames,
    getPairs,
    getSettings,
    saveSettings,
  };
}));
