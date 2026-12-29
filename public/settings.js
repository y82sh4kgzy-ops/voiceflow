const storageApi = window.VoiceFlowStorage;
const stores = storageApi.getBrowserStores(window);
const localStore = stores.local;
const sessionStore = stores.session;
const form = document.querySelector("#settings-form");
const namesInput = document.querySelector("#names");
const namesCount = document.querySelector("#names-count");
const saveContentInput = document.querySelector("#save-content");
const saveDescription = document.querySelector("#save-description");
const settingsDirty = document.querySelector("#settings-dirty");
const pairCount = document.querySelector("#pair-count");
const exportButton = document.querySelector("#export-button");
const clearButton = document.querySelector("#clear-button");
const clearDialog = document.querySelector("#clear-dialog");
const clearDescription = document.querySelector("#clear-description");
const cancelClearButton = document.querySelector("#cancel-clear");
const confirmClearButton = document.querySelector("#confirm-clear");
const toast = document.querySelector("#toast");
let savedSnapshot = "";
let toastTimer = null;

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle("error-toast", isError);
  toast.hidden = false;
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 4000);
}

function settingsSnapshot() {
  return JSON.stringify({
    names: namesInput.value,
    saveContent: saveContentInput.checked,
  });
}

function updateDirtyState() {
  const dirty = settingsSnapshot() !== savedSnapshot;
  settingsDirty.textContent = dirty ? "有未保存更改" : "名单与开关在点击保存后生效";
  settingsDirty.classList.toggle("is-dirty", dirty);
}

function updatePairCount() {
  const count = storageApi.getPairs(localStore).length;
  pairCount.textContent = String(count);
  exportButton.disabled = count === 0;
  return count;
}

function updateSaveDescription() {
  saveContentInput.setAttribute("aria-checked", String(saveContentInput.checked));
  saveDescription.textContent = saveContentInput.checked
    ? "复制文字会将整理初稿和当前编辑稿保存为修改对。"
    : "不写入新的修改对，名单保留至标签页关闭，已有记录需手动清除。";
}

function updateNamesCount() {
  const count = namesInput.value.split(/[\r\n,，]+/).filter((entry) => entry.trim()).length;
  namesCount.textContent = `${count} 条 · ${namesInput.value.length} / 20000 字`;
}

function autoGrowNames() {
  namesInput.style.height = "auto";
  namesInput.style.height = `${Math.max(240, namesInput.scrollHeight)}px`;
}

const settings = storageApi.getSettings(localStore);
saveContentInput.checked = settings.saveContent;
namesInput.value = storageApi.getNames(localStore, sessionStore);
savedSnapshot = settingsSnapshot();
updateSaveDescription();
updateNamesCount();
updatePairCount();
updateDirtyState();
autoGrowNames();

saveContentInput.addEventListener("change", () => {
  updateSaveDescription();
  updateDirtyState();
});

namesInput.addEventListener("input", () => {
  updateNamesCount();
  updateDirtyState();
  autoGrowNames();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (namesInput.value.length > 20000) {
    showToast("名单超过 20000 字，请缩短后再保存。", true);
    namesInput.focus();
    return;
  }
  const result = storageApi.saveSettings(localStore, sessionStore, {
    saveContent: saveContentInput.checked,
    names: namesInput.value,
  });
  savedSnapshot = settingsSnapshot();
  updateDirtyState();
  if (!result.persisted) {
    showToast("设置已在当前页面生效，但浏览器未允许持久保存。", true);
  } else {
    showToast(saveContentInput.checked ? "设置已保存，复制时会保存修改对。" : "设置已保存，名单只保留到标签页关闭。");
  }
});

exportButton.addEventListener("click", () => {
  const payload = {
    exportedAt: new Date().toISOString(),
    pairs: storageApi.getPairs(localStore),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `voiceflow-pairs-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  showToast("JSON 已导出。");
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

clearButton.addEventListener("click", () => {
  const count = storageApi.getPairs(localStore).length;
  clearDescription.textContent = `将删除 ${count} 组修改对及本浏览器保存的名单，当前编辑稿不受影响。此操作不可撤销。`;
  clearDialog.showModal();
  cancelClearButton.focus();
});

confirmClearButton.addEventListener("click", () => {
  const keepSaveContent = storageApi.getSettings(localStore).saveContent;
  const restoredPendingChange = saveContentInput.checked !== keepSaveContent;
  const cleared = storageApi.clearContent(localStore, sessionStore);
  const modePreserved = storageApi.saveSettings(localStore, sessionStore, {
    saveContent: keepSaveContent,
    names: "",
  });
  clearDialog.close();
  namesInput.value = "";
  saveContentInput.checked = keepSaveContent;
  savedSnapshot = settingsSnapshot();
  updateSaveDescription();
  updateNamesCount();
  updatePairCount();
  updateDirtyState();
  autoGrowNames();
  showToast(
    cleared && modePreserved.persisted !== false
      ? `已清除保存内容，剩余 0 组；保存开关保持已生效设置${restoredPendingChange ? "；未保存的开关更改已还原" : ""}。`
      : "当前页面数据已清除，但浏览器原存储可能未完全清除，请检查站点存储权限。",
    !(cleared && modePreserved.persisted !== false),
  );
});

window.addEventListener("resize", autoGrowNames);

window.addEventListener("beforeunload", (event) => {
  if (settingsSnapshot() !== savedSnapshot) {
    event.preventDefault();
    event.returnValue = "";
  }
});
