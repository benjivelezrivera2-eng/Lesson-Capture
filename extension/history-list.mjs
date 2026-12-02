// Pure helpers for the side-panel archive list (chrome.storage history rows).

function norm(value) {
  return String(value || "").trim();
}

function normPath(value) {
  return norm(value).replace(/\//g, "\\").toLowerCase();
}

/** Match a row by download id, falling back to outputFile when ids differ or are missing. */
export function sameHistoryEntry(row, id, outputFile) {
  if (!row || typeof row !== "object") return false;
  const rowId = norm(row.id);
  const wantId = norm(id);
  if (rowId && wantId && rowId === wantId) return true;
  const rowPath = normPath(row.outputFile);
  const wantPath = normPath(outputFile);
  return Boolean(rowPath && wantPath && rowPath === wantPath);
}

export function removeHistoryEntry(list, id, outputFile) {
  const rows = Array.isArray(list) ? list : [];
  return rows.filter((row) => !sameHistoryEntry(row, id, outputFile));
}

export function renameHistoryEntry(list, id, title, outputFile, previousOutputFile) {
  const rows = Array.isArray(list) ? list : [];
  const nextTitle = norm(title).replace(/\s+/g, " ");
  if (!nextTitle) return { list: rows, error: "Enter a name before renaming." };
  let found = false;
  const matchPath = previousOutputFile || outputFile;
  const next = rows.map((row) => {
    if (!sameHistoryEntry(row, id, matchPath)) return row;
    found = true;
    return {
      ...row,
      id: norm(row.id) || norm(id) || row.id,
      title: nextTitle,
      outputFile: outputFile || row.outputFile,
    };
  });
  if (!found) return { list: rows, error: "That capture is no longer in the list." };
  return { list: next, error: null };
}

export function shouldRecordCompletedJob(list, dismissedIds, job) {
  if (!job || !job.id || !job.outputFile) return false;
  const dismissed = Array.isArray(dismissedIds) ? dismissedIds.map(norm) : [];
  if (dismissed.includes(norm(job.id))) return false;
  if (dismissed.includes(norm(job.outputFile))) return false;
  const rows = Array.isArray(list) ? list : [];
  if (rows.some((row) => sameHistoryEntry(row, job.id, job.outputFile))) return false;
  return true;
}

/**
 * Build the completed-capture list that should land in the archive.
 * Includes jobs from the jobs feed plus the current status payload, because
 * "Saved …" can arrive from the status path while the short recent-jobs feed
 * omits that same completed download.
 */
export function completedCapturesToRecord(jobs, statusCapture) {
  const fromJobs = (Array.isArray(jobs) ? jobs : []).filter(
    (job) => job && job.status === "complete" && job.id && job.outputFile,
  );
  const seen = new Set(fromJobs.map((job) => norm(job.id)));
  const extras = [];
  if (
    statusCapture &&
    statusCapture.status === "complete" &&
    statusCapture.id &&
    statusCapture.outputFile &&
    !seen.has(norm(statusCapture.id))
  ) {
    extras.push({
      id: statusCapture.id,
      title: statusCapture.title || statusCapture.displayTitle || "Lesson",
      displayTitle: statusCapture.displayTitle || statusCapture.title || "Lesson",
      kind: statusCapture.kind === "audio" ? "audio" : "video",
      durationSeconds: Number.isFinite(Number(statusCapture.durationSeconds))
        ? Number(statusCapture.durationSeconds)
        : null,
      status: "complete",
      outputFile: statusCapture.outputFile,
    });
  }
  return [...fromJobs, ...extras];
}

export function historyRowsAfterRecording(list, dismissedIds, completedJobs) {
  const rows = Array.isArray(list) ? list.slice() : [];
  let changed = false;
  for (const job of Array.isArray(completedJobs) ? completedJobs : []) {
    if (!shouldRecordCompletedJob(rows, dismissedIds, job)) continue;
    rows.unshift({
      id: job.id,
      title: norm(job.displayTitle || job.title) || "Lesson",
      durationSeconds: Number.isFinite(Number(job.durationSeconds)) ? Number(job.durationSeconds) : null,
      savedAt: job.savedAt || Date.now(),
      outputFile: job.outputFile,
    });
    changed = true;
  }
  return { list: rows, changed };
}

/** Payload for reveal/rename: always include the archive row's on-disk path. */
export function revealRequestForEntry(row) {
  return {
    id: norm(row?.id),
    outputFile: norm(row?.outputFile),
  };
}

export function findHistoryEntry(list, id, outputFile) {
  const rows = Array.isArray(list) ? list : [];
  return rows.find((row) => sameHistoryEntry(row, id, outputFile)) || null;
}

/** Stable key for multi-select: prefer download id, else file path. */
export function historyEntryKey(row) {
  const id = norm(row?.id);
  if (id) return id;
  return normPath(row?.outputFile);
}

export function visibleHistoryKeys(list) {
  return (Array.isArray(list) ? list : []).map(historyEntryKey).filter(Boolean);
}

export function isSelectAllActive(selectedKeys, visibleKeys) {
  const selected = new Set(selectedKeys || []);
  const visible = Array.isArray(visibleKeys) ? visibleKeys.filter(Boolean) : [];
  return visible.length > 0 && visible.every((key) => selected.has(key));
}

/** Toggle every visible key on or off. Returns the next selected-key list. */
export function toggleSelectAll(selectedKeys, visibleKeys) {
  const selected = new Set(selectedKeys || []);
  const visible = Array.isArray(visibleKeys) ? visibleKeys.filter(Boolean) : [];
  if (isSelectAllActive(selected, visible)) {
    for (const key of visible) selected.delete(key);
  } else {
    for (const key of visible) selected.add(key);
  }
  return [...selected];
}

export function removeSelectedEntries(list, selectedKeys) {
  const selected = new Set(selectedKeys || []);
  const rows = Array.isArray(list) ? list : [];
  return rows.filter((row) => !selected.has(historyEntryKey(row)));
}
