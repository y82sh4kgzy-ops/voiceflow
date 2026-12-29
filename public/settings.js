const storageApi = window.VoiceFlowStorage;
const stores = storageApi.getBrowserStores(window);
const localStore = stores.local;
const sessionStore = stores.session;
const form = document.querySelector("#settings-form");
const namesInput = document.querySelector("#names");
const namesCount = document.querySelector("#names-count");
const saveContentInput = document.querySelector("#save-content");
const saveLabel = document.querySelector("#save-label");
const settingsStatus = document.querySelector("#settings-status");
const pairCount = document.querySelector("#pair-count");
const exportButton = document.querySelector("#export-button");
const clearButton = document.querySelector("#clear-button");

function showStatus(message, isError = false) {
  settingsStatus.textContent = message;
  settingsStatus.classList.toggle("error-status", isError);
  settingsStatus.hidden = false;
}

function updatePairCount() {
  const count = storageApi.getPairs(localStore).length;
  pairCount.textContent = `当前浏览器保存了 ${count} 组修改对。`;
}

function updateSaveLabel() {
  saveLabel.textContent = saveContentInput.checked ? "保存" : "不保存";
}

function updateNamesCount() {
  namesCount.textContent = `${namesInput.value.length} / 20000 字`;
}

const settings = storageApi.getSettings(localStore);
saveContentInput.checked = settings.saveContent;
namesInput.value = storageApi.getNames(localStore, sessionStore);
updateSaveLabel();
updateNamesCount();
updatePairCount();

saveContentInput.addEventListener("change", updateSaveLabel);
namesInput.addEventListener("input", updateNamesCount);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (namesInput.value.length > 20000) {
    showStatus("名单超过 20000 字，请缩短后再保存。", true);
    namesInput.focus();
    return;
  }
  const result = storageApi.saveSettings(localStore, sessionStore, {
    saveContent: saveContentInput.checked,
    names: namesInput.value,
  });
  if (!result.persisted) {
    showStatus("设置已在当前页面生效，但浏览器未允许持久保存。", true);
  } else {
    showStatus(saveContentInput.checked ? "设置已保存在当前浏览器。" : "已开启不保存模式，名单只保留到标签页关闭。");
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
  URL.revokeObjectURL(url);
});

clearButton.addEventListener("click", () => {
  if (!window.confirm("确定清除当前浏览器里的名单和全部修改对吗？此操作无法撤销。")) {
    return;
  }
  const cleared = storageApi.clearContent(localStore, sessionStore);
  namesInput.value = "";
  saveContentInput.checked = true;
  updateSaveLabel();
  updateNamesCount();
  updatePairCount();
  showStatus(
    cleared ? "当前浏览器保存的名单和修改对已全部清除。" : "当前页面数据已清除，但浏览器原存储可能未完全清除，请检查站点存储权限。",
    !cleared,
  );
});
