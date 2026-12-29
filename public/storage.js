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
  const PAIR_PREFIX = "voiceflow.pair.v1.";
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
      keys() {
        return [...values.keys()];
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
      keys() {
        const keys = new Set(fallback.keys());
        if (native) {
          try {
            if (typeof native.keys === "function") {
              for (const key of native.keys()) {
                keys.add(key);
              }
            } else {
              for (let index = 0; index < native.length; index += 1) {
                keys.add(native.key(index));
              }
            }
          } catch {
            return [...keys];
          }
        }
        return [...keys];
      },
    };
  }

  function storageKeys(storage) {
    if (typeof storage.keys === "function") {
      return storage.keys();
    }
    const keys = [];
    for (let index = 0; index < storage.length; index += 1) {
      keys.push(storage.key(index));
    }
    return keys;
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
    const legacy = parseJson(storage.getItem(PAIRS_KEY), []);
    const pairs = Array.isArray(legacy) ? legacy.filter((pair) => pair && typeof pair === "object") : [];
    const withoutId = [];
    const byId = new Map();
    for (const pair of pairs) {
      if (pair.id) {
        byId.set(String(pair.id), pair);
      } else {
        withoutId.push(pair);
      }
    }
    const keys = storageKeys(storage).filter((key) => key && key.startsWith(PAIR_PREFIX)).sort();
    for (const key of keys) {
      const pair = parseJson(storage.getItem(key), null);
      if (!pair || typeof pair !== "object") {
        continue;
      }
      if (pair.id) {
        byId.set(String(pair.id), pair);
      } else {
        withoutId.push(pair);
      }
    }
    return [...withoutId, ...byId.values()];
  }

  function upsertPair(storage, pair, now) {
    const settings = getSettings(storage);
    if (!settings.saveContent) {
      return { saved: false, count: getPairs(storage).length };
    }
    const input = pair && typeof pair === "object" ? pair : {};
    const requestedId = String(input.id || "");
    const existing = requestedId
      ? getPairs(storage).find((item) => item && typeof item === "object" && item.id === requestedId)
      : null;
    const timestamp = (now || new Date()).toISOString();
    const record = {
      id: requestedId || `pair_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
      original: String(input.original || ""),
      edited: String(input.edited || ""),
      changes: String(input.changes || ""),
      createdAt: String(existing && (existing.createdAt || existing.copiedAt) || timestamp),
      savedAt: timestamp,
    };
    const persisted = storage.setItem(`${PAIR_PREFIX}${record.id}`, JSON.stringify(record)) !== false;
    return { saved: true, persistent: persisted, pair: record, count: getPairs(storage).length };
  }

  function clearContent(storage, session) {
    const pairKeys = storageKeys(storage).filter((key) => key && key.startsWith(PAIR_PREFIX));
    return [
      ...pairKeys.map((key) => storage.removeItem(key)),
      storage.removeItem(PAIRS_KEY),
      storage.removeItem(SETTINGS_KEY),
      session.removeItem(SESSION_NAMES_KEY),
    ].every((result) => result !== false);
  }

  return {
    SETTINGS_KEY,
    PAIRS_KEY,
    PAIR_PREFIX,
    SESSION_NAMES_KEY,
    clearContent,
    getBrowserStores,
    getNames,
    getPairs,
    getSettings,
    saveSettings,
    upsertPair,
  };
}));
