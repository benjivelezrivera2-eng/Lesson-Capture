import test from "node:test";
import assert from "node:assert/strict";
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
  shouldRecordCompletedJob,
  toggleSelectAll,
  visibleHistoryKeys,
} from "../extension/history-list.mjs";

test("sameHistoryEntry matches by id or by outputFile", () => {
  const row = { id: "abc", title: "One", outputFile: "C:\\Videos\\Lesson Captures\\One.mp3" };
  assert.equal(sameHistoryEntry(row, "abc", ""), true);
  assert.equal(sameHistoryEntry(row, "nope", "C:/Videos/Lesson Captures/One.mp3"), true);
  assert.equal(sameHistoryEntry(row, "nope", "C:\\other.mp3"), false);
});

test("successful delete removes the matching archive entry", () => {
  const list = [
    { id: "a", title: "One", outputFile: "C:\\a.mp3" },
    { id: "b", title: "Two", outputFile: "C:\\b.mp3" },
  ];
  assert.deepEqual(removeHistoryEntry(list, "a", "C:\\a.mp3"), [
    { id: "b", title: "Two", outputFile: "C:\\b.mp3" },
  ]);
});

test("successful delete still works when only outputFile matches", () => {
  const list = [
    { id: "old-id", title: "One", outputFile: "C:\\a.mp3" },
    { id: "b", title: "Two", outputFile: "C:\\b.mp3" },
  ];
  assert.deepEqual(removeHistoryEntry(list, "different-id", "C:\\a.mp3"), [
    { id: "b", title: "Two", outputFile: "C:\\b.mp3" },
  ]);
});

test("successful rename updates title and output path for the matched entry", () => {
  const list = [
    { id: "a", title: "Old", outputFile: "C:\\old.mp4", savedAt: 1 },
  ];
  const renamed = renameHistoryEntry(list, "a", "  New Name  ", "C:\\new.mp4", "C:\\old.mp4");
  assert.equal(renamed.error, null);
  assert.deepEqual(renamed.list, [
    { id: "a", title: "New Name", outputFile: "C:\\new.mp4", savedAt: 1 },
  ]);
});

test("successful rename finds the row by outputFile when ids do not match", () => {
  const list = [
    { id: "stored-id", title: "Old", outputFile: "C:\\old.mp4", savedAt: 1 },
  ];
  const renamed = renameHistoryEntry(
    list,
    "handler-id",
    "New Name",
    "C:\\new.mp4",
    "C:\\old.mp4",
  );
  assert.equal(renamed.error, null);
  assert.equal(renamed.list[0].title, "New Name");
  assert.equal(renamed.list[0].outputFile, "C:\\new.mp4");
});

test("renameHistoryEntry rejects blank names and missing rows", () => {
  const list = [{ id: "a", title: "Old", outputFile: "C:\\old.mp4" }];
  assert.equal(renameHistoryEntry(list, "a", "   ").error, "Enter a name before renaming.");
  assert.equal(
    renameHistoryEntry(list, "nope", "X", "C:\\missing.mp4", "C:\\missing.mp4").error,
    "That capture is no longer in the list.",
  );
});

test("shouldRecordCompletedJob skips dismissed ids so deletes stay deleted", () => {
  const list = [];
  const job = { id: "a", outputFile: "C:\\a.mp3" };
  assert.equal(shouldRecordCompletedJob(list, [], job), true);
  assert.equal(shouldRecordCompletedJob(list, ["a"], job), false);
  assert.equal(
    shouldRecordCompletedJob([{ id: "a", outputFile: "C:\\a.mp3" }], [], job),
    false,
  );
});

test("revealRequestForEntry sends the archive row file path for folder open", () => {
  const row = { id: "abc", title: "Lesson", outputFile: "C:\\Videos\\Lesson Captures\\Lesson.mp4" };
  assert.deepEqual(revealRequestForEntry(row), {
    id: "abc",
    outputFile: "C:\\Videos\\Lesson Captures\\Lesson.mp4",
  });
  const list = [
    { id: "abc", title: "Lesson", outputFile: "C:\\Videos\\Lesson Captures\\Renamed.mp4" },
  ];
  const fresh = findHistoryEntry(list, "abc", "C:\\Videos\\Lesson Captures\\Lesson.mp4");
  assert.equal(fresh.outputFile, "C:\\Videos\\Lesson Captures\\Renamed.mp4");
  assert.deepEqual(revealRequestForEntry(fresh), {
    id: "abc",
    outputFile: "C:\\Videos\\Lesson Captures\\Renamed.mp4",
  });
});

test("select-all toggle selects and clears every visible archive key", () => {
  const videoList = [
    { id: "v1", title: "One", outputFile: "C:\\v1.mp4" },
    { id: "v2", title: "Two", outputFile: "C:\\v2.mp4" },
  ];
  const audioList = [
    { id: "a1", title: "Call", outputFile: "C:\\a1.mp3" },
  ];
  const videoKeys = visibleHistoryKeys(videoList);
  const audioKeys = visibleHistoryKeys(audioList);
  assert.deepEqual(videoKeys, ["v1", "v2"]);
  assert.deepEqual(audioKeys, ["a1"]);

  let videoSelected = toggleSelectAll([], videoKeys);
  assert.equal(isSelectAllActive(videoSelected, videoKeys), true);
  assert.deepEqual(videoSelected, ["v1", "v2"]);

  // Audio keeps its own selection independently of video select-all.
  let audioSelected = toggleSelectAll([], audioKeys);
  assert.deepEqual(audioSelected, ["a1"]);
  assert.deepEqual(videoSelected, ["v1", "v2"]);

  videoSelected = toggleSelectAll(videoSelected, videoKeys);
  assert.equal(isSelectAllActive(videoSelected, videoKeys), false);
  assert.deepEqual(videoSelected, []);
  assert.deepEqual(audioSelected, ["a1"]);
});

test("bulk remove deletes only the selected keys from that list", () => {
  const list = [
    { id: "v1", title: "One", outputFile: "C:\\v1.mp4" },
    { id: "v2", title: "Two", outputFile: "C:\\v2.mp4" },
    { id: "v3", title: "Three", outputFile: "C:\\v3.mp4" },
  ];
  const selected = toggleSelectAll([], visibleHistoryKeys(list));
  assert.deepEqual(removeSelectedEntries(list, selected).map(historyEntryKey), []);
  assert.deepEqual(removeSelectedEntries(list, ["v2"]).map(historyEntryKey), ["v1", "v3"]);
});

test("completed capture creates an archive entry even when jobs feed omitted it", () => {
  const jobs = [
    // Recent feed is full of other finishes; the just-saved capture is missing.
    { id: "old1", status: "complete", kind: "video", title: "Old", outputFile: "C:\\old1.mp4" },
  ];
  const status = {
    status: "complete",
    kind: "video",
    id: "new-video",
    title: "Fresh Lesson",
    displayTitle: "Fresh Lesson",
    outputFile: "C:\\Videos\\Lesson Captures\\Fresh Lesson.mp4",
    durationSeconds: 120,
  };
  const toRecord = completedCapturesToRecord(jobs, status);
  assert.equal(toRecord.some((job) => job.id === "new-video"), true);

  const recorded = historyRowsAfterRecording([], [], toRecord.filter((job) => job.id === "new-video"));
  assert.equal(recorded.changed, true);
  assert.equal(recorded.list.length, 1);
  assert.equal(recorded.list[0].id, "new-video");
  assert.equal(recorded.list[0].outputFile, "C:\\Videos\\Lesson Captures\\Fresh Lesson.mp4");
  assert.equal(recorded.list[0].title, "Fresh Lesson");
});
