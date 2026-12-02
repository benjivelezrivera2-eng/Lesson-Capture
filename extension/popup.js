import {
  completedCapturesToRecord,
  findHistoryEntry,
  historyEntryKey,
  historyRowsAfterRecording,
  isSelectAllActive,
  removeHistoryEntry,
  removeSelectedEntries,
  renameHistoryEntry,
  revealRequestForEntry,
  sameHistoryEntry,
  toggleSelectAll,
  visibleHistoryKeys,
} from "./history-list.mjs";

const status = document.querySelector("#status");
const start = document.querySelector("#start");
const stop = document.querySelector("#stop");
const stopAll = document.querySelector("#stop-all");
const summary = document.querySelector("#summary");
const running = document.querySelector("#running");
const progressTitle = document.querySelector("#progress-title");
const bar = document.querySelector("#bar");
const fill = document.querySelector("#fill");
const progressText = document.querySelector("#progress-text");
const themeButton = document.querySelector("#theme");
const modeAudio = document.querySelector("#mode-audio");
const modeVideo = document.querySelector("#mode-video");
const nowPlayingLine = document.querySelector("#now-playing");
const historyLabel = document.querySelector("#history-label");
const historyCount = document.querySelector("#history-count");
const historyEmpty = document.querySelector("#history-empty");
const historyList = document.querySelector("#history");
const historyToolbar = document.querySelector("#history-toolbar");
const selectAllButton = document.querySelector("#select-all");
const bulkRemoveButton = document.querySelector("#bulk-remove");
const clearHistory = document.querySelector("#clear-history");
const captureNameInput = document.querySelector("#capture-name");
const THEME_KEY = "lessonCaptureTheme";
const MODE_KEY = "lessonCaptureMode";
const HISTORY_KEY = { audio: "lessonCaptureHistoryAudio", video: "lessonCaptureHistoryVideo" };
// Completed jobs stay in the live jobs feed. Without a dismissed list, delete
// would remove a row and the next 1s refresh would write it back.
const HISTORY_DISMISSED_KEY = {
  audio: "lessonCaptureHistoryAudioDismissed",
  video: "lessonCaptureHistoryVideoDismissed",
};
const FOLDER_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" width="16" height="16"><path fill="currentColor" d="M3.5 6.75A1.75 1.75 0 0 1 5.25 5h4.1l1.4 1.75h8a1.75 1.75 0 0 1 1.75 1.75v8.75A1.75 1.75 0 0 1 18.75 19H5.25A1.75 1.75 0 0 1 3.5 17.25V6.75Z"/></svg>`;
const RENAME_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" width="16" height="16"><path fill="currentColor" d="M4 20h4.6L18.2 10.4a1.5 1.5 0 0 0 0-2.1L15.7 5.8a1.5 1.5 0 0 0-2.1 0L4 15.4V20Zm2-3.2L14.7 8.1l1.2 1.2L7.2 18H6v-1.2ZM19 21H5a1 1 0 1 0 0 2h14a1 1 0 1 0 0-2Z"/></svg>`;
const DELETE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" width="16" height="16"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2Zm1 6h2v9h-2V9Zm4 0h2v9h-2V9ZM7 9h2v9H7V9Zm-1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8H6v13Z"/></svg>`;

let captureMode = "video";
let lastAudioListAt = 0;
let shownJobId = null;
let historyWrite = Promise.resolve();
// Side panels cannot rely on window.prompt/confirm. Keep in-row edit state here
// so the 1s refresh does not wipe the controls mid-action.
let historyEdit = null;
// Separate multi-select state for Audio and Video so each tab keeps its own
// select-all / bulk-remove selection.
const selectedHistoryKeysByMode = { audio: [], video: [] };
const bulkRemoveArmedByMode = { audio: false, video: false };

function currentSelectedKeys() {
  return selectedHistoryKeysByMode[captureMode] || [];
}

function setCurrentSelectedKeys(keys) {
  selectedHistoryKeysByMode[captureMode] = Array.isArray(keys) ? keys : [];
}

function currentBulkArmed() {
  return Boolean(bulkRemoveArmedByMode[captureMode]);
}

function setCurrentBulkArmed(value) {
  bulkRemoveArmedByMode[captureMode] = Boolean(value);
}

function sameHistoryEdit(item) {
  if (!historyEdit || !item) return false;
  return sameHistoryEntry(item, historyEdit.id, historyEdit.outputFile);
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function applyTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  document.body.dataset.theme = next;
  if (themeButton) themeButton.textContent = next === "dark" ? "Light" : "Dark";
}

async function loadTheme() {
  const stored = await chrome.storage.local.get({ [THEME_KEY]: "dark" });
  applyTheme(stored[THEME_KEY]);
}

async function toggleTheme() {
  const next = document.body.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  await chrome.storage.local.set({ [THEME_KEY]: next });
}

function applyMode(mode) {
  captureMode = mode === "audio" ? "audio" : "video";
  modeAudio?.classList.toggle("is-active", captureMode === "audio");
  modeVideo?.classList.toggle("is-active", captureMode === "video");
  modeAudio?.setAttribute("aria-pressed", captureMode === "audio" ? "true" : "false");
  modeVideo?.setAttribute("aria-pressed", captureMode === "video" ? "true" : "false");
  if (captureMode === "video" && nowPlayingLine) nowPlayingLine.hidden = true;
}

async function loadMode() {
  const stored = await chrome.storage.local.get({ [MODE_KEY]: "video" });
  applyMode(stored[MODE_KEY]);
}

async function setMode(mode) {
  applyMode(mode);
  await chrome.storage.local.set({ [MODE_KEY]: captureMode });
  lastAudioListAt = 0;
  clearHistoryEdit();
  // Keep the other mode's selection; only leave the in-row editor.
  await refresh();
}

function startLabel(state) {
  if (captureMode === "audio") {
    return state.status === "complete" ? "Capture this audio again" : "Capture this audio";
  }
  return state.status === "complete" ? "Capture this video again" : "Capture this video";
}

function formatDuration(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return "";
  return clock(value);
}

function clock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

function savedWhen(ms) {
  const date = new Date(ms);
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return time;
  const day = date.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${day}, ${time}`;
}

function readableTitle(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  const stripped = text.replace(/\s+-\s+\d{4}-\d{2}-\d{2}\s+\d{4}(?:\s+\(\d+\))?$/, "");
  return stripped || text || "Lesson";
}

function historyMeta(item) {
  const when = `saved ${savedWhen(item.savedAt)}`;
  const length = formatDuration(item.durationSeconds);
  return length ? `${length}, ${when}` : when;
}

function detailFor(source) {
  if (!source) return "Downloading";
  if (source.status === "queued") return "Waiting to start";
  const total = Number(source.durationSeconds);
  const percent = source.percent;
  if (Number.isFinite(total) && total > 0 && percent != null) {
    const elapsed = Math.min(total, Math.max(0, total * (Number(percent) / 100)));
    return `${clock(elapsed)} of ${clock(total)}`;
  }
  if (Number(source.segmentsTotal) > 0) return `${source.segmentsDone || 0} of ${source.segmentsTotal}`;
  return "Downloading";
}

function setBar(percent, waiting) {
  const value = Number(percent);
  const known = !waiting && Number.isFinite(value);
  if (!known) {
    fill.style.width = "0%";
    fill.style.opacity = "1";
    bar.removeAttribute("aria-valuenow");
    return;
  }
  const clamped = Math.max(0, Math.min(100, value));
  fill.style.width = `${clamped}%`;
  fill.style.opacity = "1";
  bar.setAttribute("aria-valuenow", String(Math.round(clamped)));
}

function setStatus(message, kind) {
  const nextKind = kind === "saved" || kind === "failed" ? kind : "ready";
  if (status.dataset.state !== nextKind) {
    status.dataset.state = nextKind;
    status.classList.toggle("is-saved", nextKind === "saved");
    status.classList.toggle("is-failed", nextKind === "failed");
    if (nextKind === "failed") {
      status.setAttribute("role", "alert");
      status.setAttribute("aria-live", "assertive");
    } else {
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
    }
  }
  if (status.textContent !== message) status.textContent = message;
}

function formatPanelError(error) {
  const text = String(error || "");
  if (text.startsWith("Enter a capture name")) return text;
  if (text.startsWith("Audio not loaded yet")) return text;
  if (text.startsWith("Play a lesson to capture it")) return text;
  if (text.startsWith("That post isn't loaded anymore")) return text;
  return `Download failed. ${text}`;
}

function renderNowPlaying(nowPlaying) {
  if (!nowPlayingLine) return;
  if (captureMode !== "audio") {
    nowPlayingLine.hidden = true;
    return;
  }
  nowPlayingLine.hidden = false;
  if (!nowPlaying?.playing || !nowPlaying.label) {
    nowPlayingLine.textContent = "Play a lesson to capture it";
    nowPlayingLine.title = "";
    return;
  }
  const length = formatDuration(nowPlaying.duration);
  const text = `Now playing: ${nowPlaying.label}${length ? ` (${length})` : ""}`;
  nowPlayingLine.textContent = text;
  nowPlayingLine.title = text;
}

async function refreshNowPlaying(force = false) {
  if (captureMode !== "audio") {
    renderNowPlaying(null);
    return;
  }
  if (!force && Date.now() - lastAudioListAt < 2000) return;
  try {
    const tab = await activeTab();
    const result = await chrome.runtime.sendMessage({
      type: "LESSON_AUDIO_LIST", tabId: tab.id,
    });
    lastAudioListAt = Date.now();
    renderNowPlaying(result?.nowPlaying);
  } catch {
    renderNowPlaying(null);
  }
}

async function loadHistory(mode) {
  const key = HISTORY_KEY[mode];
  const stored = await chrome.storage.local.get({ [key]: [] });
  return Array.isArray(stored[key]) ? stored[key] : [];
}

async function loadDismissed(mode) {
  const key = HISTORY_DISMISSED_KEY[mode];
  const stored = await chrome.storage.local.get({ [key]: [] });
  return Array.isArray(stored[key]) ? stored[key] : [];
}

async function dismissHistoryEntry(mode, id, outputFile) {
  const key = HISTORY_DISMISSED_KEY[mode];
  const dismissed = await loadDismissed(mode);
  const next = dismissed.slice();
  const mark = String(id || "").trim() || String(outputFile || "").trim();
  if (mark && !next.includes(mark)) next.push(mark);
  if (id && outputFile && id !== outputFile && !next.includes(outputFile)) next.push(outputFile);
  await chrome.storage.local.set({ [key]: next.slice(-500) });
}

function rememberCompleted(jobs, statusCapture = null) {
  const done = completedCapturesToRecord(jobs, statusCapture).map((job) => ({
    ...job,
    title: readableTitle(job.displayTitle || job.title),
    displayTitle: readableTitle(job.displayTitle || job.title),
  }));
  if (!done.length) return historyWrite;
  historyWrite = historyWrite.then(() => writeHistory(done)).catch(() => {});
  return historyWrite;
}

async function writeHistory(done) {
  const grouped = { audio: [], video: [] };
  for (const job of done) grouped[job.kind === "audio" ? "audio" : "video"].push(job);
  for (const mode of ["audio", "video"]) {
    if (!grouped[mode].length) continue;
    const key = HISTORY_KEY[mode];
    const stored = await chrome.storage.local.get({ [key]: [] });
    const list = Array.isArray(stored[key]) ? stored[key] : [];
    const dismissed = await loadDismissed(mode);
    const recorded = historyRowsAfterRecording(list, dismissed, grouped[mode]);
    if (recorded.changed) await chrome.storage.local.set({ [key]: recorded.list.slice(0, 100) });
  }
}

function clearHistoryEdit() {
  historyEdit = null;
}

function beginHistoryEdit(item, mode) {
  historyEdit = {
    id: item.id,
    mode,
    draft: item.title || "Lesson",
    outputFile: item.outputFile || "",
    title: item.title || "Lesson",
  };
  renderHistoryFromCache().catch((error) => {
    setStatus(`Could not update list: ${error.message || error}`, "failed");
  });
}

async function revealHistoryItem(item) {
  // Re-read storage so reveal uses the path after a rename, not a stale row copy.
  const list = await loadHistory(captureMode);
  const row = findHistoryEntry(list, item.id, item.outputFile) || item;
  const payload = revealRequestForEntry(row);
  if (!payload.outputFile) {
    setStatus("Could not open folder: this list entry has no saved file path.", "failed");
    return;
  }
  const result = await chrome.runtime.sendMessage({
    type: "LESSON_REVEAL_DOWNLOAD",
    id: payload.id,
    outputFile: payload.outputFile,
  });
  if (result?.error) setStatus(`Could not open folder: ${result.error}`, "failed");
}

async function commitHistoryDelete(item) {
  const label = item.title || "Lesson";
  const id = historyEdit?.id || item.id;
  const outputFile = historyEdit?.outputFile || item.outputFile;
  const key = HISTORY_KEY[captureMode];
  const list = await loadHistory(captureMode);
  const next = removeHistoryEntry(list, id, outputFile);
  await dismissHistoryEntry(captureMode, id, outputFile);
  setCurrentSelectedKeys(currentSelectedKeys().filter((entryKey) => entryKey !== historyEntryKey(item)));
  await chrome.storage.local.set({ [key]: next });
  historyCache = next;
  clearHistoryEdit();
  setStatus(`Removed ${label} from the list. File stays on disk.`, "ready");
  renderHistory(next);
  await refresh();
}

function updateSelectionControls() {
  const modeName = captureMode === "audio" ? "audio" : "videos";
  const visible = visibleHistoryKeys(historyCache);
  const selected = currentSelectedKeys();
  const selectedCount = selected.filter((key) => visible.includes(key)).length;
  const allOn = isSelectAllActive(selected, visible);
  if (selectAllButton) {
    selectAllButton.textContent = allOn
      ? `Clear ${captureMode === "audio" ? "audio" : "video"} selection`
      : `Select all ${modeName}`;
    selectAllButton.setAttribute("aria-pressed", allOn ? "true" : "false");
  }
  if (bulkRemoveButton) {
    bulkRemoveButton.hidden = selectedCount === 0;
    if (selectedCount === 0) {
      setCurrentBulkArmed(false);
      bulkRemoveButton.textContent = "Remove selected";
    } else if (currentBulkArmed()) {
      bulkRemoveButton.textContent = `Click again to remove ${selectedCount}`;
    } else {
      bulkRemoveButton.textContent = `Remove selected (${selectedCount})`;
    }
  }
}

function toggleHistorySelection(item) {
  const key = historyEntryKey(item);
  if (!key) return;
  const selected = currentSelectedKeys();
  setCurrentSelectedKeys(
    selected.includes(key)
      ? selected.filter((entryKey) => entryKey !== key)
      : [...selected, key],
  );
  setCurrentBulkArmed(false);
  renderHistoryFromCache();
}

function onSelectAllClick() {
  setCurrentSelectedKeys(toggleSelectAll(currentSelectedKeys(), visibleHistoryKeys(historyCache)));
  setCurrentBulkArmed(false);
  renderHistoryFromCache();
}

async function commitBulkRemove() {
  const modeName = captureMode === "audio" ? "audio" : "video";
  const visible = new Set(visibleHistoryKeys(historyCache));
  const keys = currentSelectedKeys().filter((key) => visible.has(key));
  if (!keys.length) return;
  if (!currentBulkArmed()) {
    setCurrentBulkArmed(true);
    updateSelectionControls();
    setStatus(`Click Remove selected again to confirm. ${modeName} files stay on disk.`, "ready");
    return;
  }
  const key = HISTORY_KEY[captureMode];
  const list = await loadHistory(captureMode);
  const removing = list.filter((row) => keys.includes(historyEntryKey(row)));
  for (const row of removing) {
    await dismissHistoryEntry(captureMode, row.id, row.outputFile);
  }
  const next = removeSelectedEntries(list, keys);
  await chrome.storage.local.set({ [key]: next });
  setCurrentSelectedKeys([]);
  setCurrentBulkArmed(false);
  clearHistoryEdit();
  historyCache = next;
  setStatus(`Removed ${removing.length} ${modeName} from the list. Files stay on disk.`, "ready");
  renderHistory(next);
  await refresh();
}

async function commitHistoryRename(item, entered) {
  const title = readableTitle(entered);
  if (!String(entered || "").trim() || !title) {
    setStatus("Enter a name before renaming.", "failed");
    return;
  }
  const id = historyEdit?.id || item.id;
  const previousOutputFile = historyEdit?.outputFile || item.outputFile;
  const result = await chrome.runtime.sendMessage({
    type: "LESSON_RENAME_DOWNLOAD",
    id,
    outputFile: previousOutputFile,
    title,
  });
  if (result?.error) {
    setStatus(`Could not rename: ${result.error}`, "failed");
    return;
  }
  const key = HISTORY_KEY[captureMode];
  const list = await loadHistory(captureMode);
  const updated = renameHistoryEntry(
    list,
    id,
    result.title || title,
    result.outputFile || previousOutputFile,
    previousOutputFile,
  );
  if (updated.error) {
    setStatus(updated.error, "failed");
    return;
  }
  await chrome.storage.local.set({ [key]: updated.list });
  historyCache = updated.list;
  clearHistoryEdit();
  setStatus(`Renamed to ${result.title || title}.`, "saved");
  renderHistory(updated.list);
  await refresh();
}

let historyCache = [];

async function renderHistoryFromCache() {
  renderHistory(historyCache);
}

function renderHistory(items) {
  historyCache = Array.isArray(items) ? items : [];
  const visibleKeys = new Set(visibleHistoryKeys(historyCache));
  setCurrentSelectedKeys(currentSelectedKeys().filter((key) => visibleKeys.has(key)));
  const modeName = captureMode === "audio" ? "audio" : "video";
  historyLabel.textContent = captureMode === "audio" ? "Audio" : "Video";
  historyCount.textContent = `${historyCache.length} saved`;
  historyList.replaceChildren();
  const empty = historyCache.length === 0;
  historyEmpty.hidden = !empty;
  historyEmpty.textContent = `No ${modeName} captures yet.`;
  historyList.hidden = empty;
  clearHistory.hidden = empty;
  if (historyToolbar) historyToolbar.hidden = empty;
  updateSelectionControls();
  for (const item of historyCache) {
    const row = document.createElement("li");
    const entryKey = historyEntryKey(item);
    const selected = entryKey && currentSelectedKeys().includes(entryKey);
    if (selected) row.classList.add("is-selected");
    const editing = historyEdit && sameHistoryEdit(item) ? historyEdit : null;

    if (editing?.mode === "rename") {
      row.classList.add("is-editing");
      const field = document.createElement("div");
      field.className = "history-edit";
      const input = document.createElement("input");
      input.type = "text";
      input.className = "history-rename-input";
      input.value = editing.draft;
      input.setAttribute("aria-label", "New capture name");
      input.addEventListener("input", () => {
        if (historyEdit && historyEdit.id === item.id) historyEdit.draft = input.value;
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commitHistoryRename(item, input.value).catch((error) => {
            setStatus(`Could not rename: ${error.message || error}`, "failed");
          });
        }
        if (event.key === "Escape") {
          event.preventDefault();
          clearHistoryEdit();
          renderHistoryFromCache();
        }
      });
      const actions = document.createElement("div");
      actions.className = "history-actions";
      const save = document.createElement("button");
      save.type = "button";
      save.className = "history-text-btn";
      save.textContent = "Save";
      save.addEventListener("click", () => {
        commitHistoryRename(item, input.value).catch((error) => {
          setStatus(`Could not rename: ${error.message || error}`, "failed");
        });
      });
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "history-text-btn";
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => {
        clearHistoryEdit();
        renderHistoryFromCache();
      });
      actions.append(save, cancel);
      field.append(input);
      row.append(field, actions);
      historyList.append(row);
      queueMicrotask(() => {
        input.focus();
        input.select();
      });
      continue;
    }

    if (editing?.mode === "delete") {
      row.classList.add("is-editing");
      const copy = document.createElement("div");
      const title = document.createElement("span");
      title.className = "title";
      title.textContent = item.title || "Lesson";
      const meta = document.createElement("span");
      meta.className = "meta";
      meta.textContent = "Remove from list only? File stays on disk.";
      copy.append(title, meta);
      const actions = document.createElement("div");
      actions.className = "history-actions";
      const confirmBtn = document.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.className = "history-text-btn is-danger";
      confirmBtn.textContent = "Remove";
      confirmBtn.addEventListener("click", () => {
        commitHistoryDelete(item).catch((error) => {
          setStatus(`Could not remove: ${error.message || error}`, "failed");
        });
      });
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "history-text-btn";
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => {
        clearHistoryEdit();
        renderHistoryFromCache();
      });
      actions.append(confirmBtn, cancel);
      row.append(copy, actions);
      historyList.append(row);
      continue;
    }

    const select = document.createElement("input");
    select.type = "checkbox";
    select.className = "history-select";
    select.checked = Boolean(selected);
    select.setAttribute("aria-label", `Select ${item.title || "Lesson"}`);
    select.addEventListener("click", (event) => {
      event.stopPropagation();
    });
    select.addEventListener("change", () => {
      toggleHistorySelection(item);
    });
    const copy = document.createElement("div");
    const title = document.createElement("span");
    title.className = "title";
    title.textContent = item.title || "Lesson";
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = historyMeta(item);
    copy.append(title, meta);
    const actions = document.createElement("div");
    actions.className = "history-actions";
    const rename = document.createElement("button");
    rename.type = "button";
    rename.className = "rename";
    rename.setAttribute("aria-label", "Rename");
    rename.innerHTML = RENAME_ICON;
    rename.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      beginHistoryEdit(item, "rename");
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "delete-item";
    remove.setAttribute("aria-label", "Remove from list");
    remove.innerHTML = DELETE_ICON;
    remove.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      beginHistoryEdit(item, "delete");
    });
    const open = document.createElement("button");
    open.type = "button";
    open.className = "folder";
    open.setAttribute("aria-label", "Show in folder");
    open.innerHTML = FOLDER_ICON;
    open.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      revealHistoryItem(item).catch((error) => {
        setStatus(`Could not open folder: ${error.message || error}`, "failed");
      });
    });
    actions.append(rename, remove, open);
    row.append(select, copy, actions);
    historyList.append(row);
  }
}

async function refresh() {
  const tab = await activeTab();
  const [state, queue] = await Promise.all([
    chrome.runtime.sendMessage({
      type: captureMode === "audio" ? "LESSON_AUDIO_DOWNLOAD_STATUS" : "LESSON_DIRECT_DOWNLOAD_STATUS",
      tabId: tab.id,
    }),
    chrome.runtime.sendMessage({ type: "LESSON_CAPTURE_JOBS" }),
  ]);
  const jobs = queue?.jobs || [];
  // Record from the jobs feed and from the current status. Status alone can
  // show "Saved" while the capped recent-jobs list omits that completed id.
  await rememberCompleted(jobs, state);

  start.disabled = Boolean(state.active);
  start.textContent = startLabel(state);
  const title = readableTitle(state.displayTitle || state.title);
  if (state.error) {
    setStatus(formatPanelError(state.error), "failed");
  } else if (state.active) {
    setStatus(captureMode === "audio"
      ? "Downloading this audio. You can keep using the tab while it finishes."
      : "Downloading this displayed video. You can click Next and capture the next one.", "ready");
  } else if (state.status === "complete") {
    const note = state.note && !/[\\/]/.test(state.note) ? ` ${state.note}` : "";
    setStatus(`Saved ${title}.${note}`, "saved");
  } else if (state.status === "cancelled") {
    setStatus(captureMode === "audio"
      ? "Stopped. Capture again when you want this audio."
      : "Stopped. Capture again when you want this video.", "ready");
  } else {
    setStatus(captureMode === "audio"
      ? "Ready. Capture saves the lesson that is playing."
      : "Ready. This captures the displayed video. Click Next, then Capture this video for each following step.", "ready");
  }

  const runningJobs = jobs.filter((job) => job.status === "downloading");
  const active = Boolean(state.active) || runningJobs.length > 0;
  running.hidden = !active;
  if (active) {
    const card = runningJobs.find((job) => job.id && job.id === state.id) || runningJobs[0] || state;
    shownJobId = card?.id || state.id || null;
    progressTitle.textContent = readableTitle(card.displayTitle || card.title || state.displayTitle || state.title);
    const waiting = card.status === "queued" || state.status === "queued";
    setBar(card.percent ?? state.percent, waiting && card.percent == null);
    progressText.textContent = detailFor(card.status ? card : state);
    const waitingCount = queue?.queued ?? 0;
    summary.textContent = waitingCount > 0
      ? `${runningJobs.length} running, ${waitingCount} waiting`
      : `${runningJobs.length} running`;
  } else {
    shownJobId = null;
    summary.textContent = "";
  }

  // Do not rebuild the archive list while a rename/delete row is open — the
  // 1s refresh would steal focus and make the buttons look dead.
  if (!historyEdit) renderHistory(await loadHistory(captureMode));
  await refreshNowPlaying();
}

start.addEventListener("click", async () => {
  const rawName = String(captureNameInput?.value || "").trim();
  if (!rawName) {
    setStatus("Enter a capture name before starting.", "failed");
    captureNameInput?.focus();
    return;
  }
  const tab = await activeTab();
  const payload = captureMode === "audio"
    ? { type: "LESSON_AUDIO_DOWNLOAD_START", tabId: tab.id, captureName: rawName }
    : { type: "LESSON_DIRECT_DOWNLOAD_START", tabId: tab.id, captureName: rawName };
  const result = await chrome.runtime.sendMessage(payload);
  if (result.error) {
    setStatus(formatPanelError(result.error), "failed");
    return;
  }
  setStatus(captureMode === "audio"
    ? "Audio queued. You can keep using the tab while it downloads."
    : "Video queued. You can keep using the tab while it downloads.", "ready");
  await refresh();
});

stop?.addEventListener("click", async () => {
  const tab = await activeTab();
  const result = await chrome.runtime.sendMessage({
    type: captureMode === "audio" ? "LESSON_AUDIO_DOWNLOAD_STOP" : "LESSON_CAPTURE_STOP",
    tabId: tab.id,
    lessonUrl: tab.url,
  });
  if (result?.error && shownJobId) {
    const fallback = await chrome.runtime.sendMessage({
      type: "LESSON_DIRECT_DOWNLOAD_CANCEL", id: shownJobId,
    });
    setStatus(fallback?.error ? formatPanelError(fallback.error) : "Stopped this download.", fallback?.error ? "failed" : "ready");
  } else {
    setStatus(result.error ? formatPanelError(result.error) : "Stopped this download.", result.error ? "failed" : "ready");
  }
  await refresh();
});

stopAll?.addEventListener("click", async () => {
  stopAll.disabled = true;
  const result = await chrome.runtime.sendMessage({ type: "LESSON_DIRECT_DOWNLOAD_CANCEL_ALL" });
  setStatus(result.error ? formatPanelError(result.error) : "Stopped all downloads.", result.error ? "failed" : "ready");
  await refresh();
});

clearHistory?.addEventListener("click", async () => {
  const modeName = captureMode === "audio" ? "audio" : "video";
  // Avoid window.confirm — it is unreliable in the Chrome side panel.
  if (clearHistory.dataset.armed === "1") {
    clearHistory.dataset.armed = "0";
    clearHistory.textContent = "Clear history";
    clearHistoryEdit();
    setCurrentSelectedKeys([]);
    setCurrentBulkArmed(false);
    await chrome.storage.local.set({ [HISTORY_KEY[captureMode]]: [] });
    setStatus(`Cleared ${modeName} history. Files stay on disk.`, "ready");
    await refresh();
    return;
  }
  clearHistory.dataset.armed = "1";
  clearHistory.textContent = `Click again to clear ${modeName} list`;
  setTimeout(() => {
    if (clearHistory.dataset.armed === "1") {
      clearHistory.dataset.armed = "0";
      clearHistory.textContent = "Clear history";
    }
  }, 4000);
});

selectAllButton?.addEventListener("click", () => {
  onSelectAllClick();
});
bulkRemoveButton?.addEventListener("click", () => {
  commitBulkRemove().catch((error) => {
    setStatus(`Could not remove selected: ${error.message || error}`, "failed");
  });
});

themeButton?.addEventListener("click", () => { toggleTheme().catch(() => {}); });
modeAudio?.addEventListener("click", () => { setMode("audio").catch(() => {}); });
modeVideo?.addEventListener("click", () => { setMode("video").catch(() => {}); });

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "CAPTURE_STATUS") refresh();
});

Promise.all([loadTheme(), loadMode()]).then(refresh).catch(refresh);
setInterval(() => { refresh().catch(() => {}); }, 1000);
