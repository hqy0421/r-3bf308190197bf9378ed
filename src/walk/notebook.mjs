import { boundedText, distinctBy, whole } from "../workbench/storage.mjs";

const maxBooks = 14;
const maxEntries = 80;

function bookId(value) {
  return boundedText(value, "手册编号", 100);
}

function entrySource(entry) {
  return entry.kind === "cue"
    ? JSON.stringify(["cue", entry.runId, entry.eventNumber])
    : JSON.stringify(["stop", entry.stopId]);
}

function annotation(raw) {
  if (!raw || !["planned", "cue"].includes(raw.kind)) throw new Error("摘记来源无效。");
  const note = {
    id: bookId(raw.id),
    kind: raw.kind,
    stopId: boundedText(raw.stopId, "讲解点编号", 64),
    title: boundedText(raw.title, "摘记标题", 500),
    revision: whole(raw.revision, "稿件版本", 1, Number.MAX_SAFE_INTEGER),
    note: boundedText(raw.note, "摘记内容", 800, { optional: true }),
    checked: raw.checked === true,
  };
  if (raw.kind === "cue") {
    note.runId = bookId(raw.runId);
    note.eventNumber = whole(raw.eventNumber, "播放记录顺序", 1, Number.MAX_SAFE_INTEGER);
    note.trackLanguage = boundedText(raw.trackLanguage, "实际语轨", 24);
  }
  if (raw.legId) note.legId = boundedText(raw.legId, "路段编号", 64);
  return note;
}

export function readNotebook(raw, exhibitId) {
  if (raw?.schema !== 1 || raw.exhibitId !== exhibitId) {
    throw new Error("手册版本无效或属于另一座场馆。");
  }
  const entries = distinctBy(raw.entries, entry => entry?.id, maxEntries, "摘记编号重复或数量超限。")
    .map(annotation);
  distinctBy(entries, entrySource, maxEntries, "同一来源在已有手册中重复。");
  return { schema: 1, exhibitId, id: bookId(raw.id), name: boundedText(raw.name, "手册名", 80), entries };
}

export function readBookshelf(raw, exhibitId) {
  if (raw?.schema !== 1 || raw.exhibitId !== exhibitId) throw new Error("手册架场馆无效。");
  const books = distinctBy(raw.books, raw => raw?.id, maxBooks, "手册编号重复或数量超限。");
  return {
    schema: 1,
    exhibitId,
    books: books.map(raw => readNotebook(raw, exhibitId)),
  };
}

export function emptyShelf(exhibitId) {
  return { schema: 1, exhibitId, books: [] };
}

export function createNotebook(shelf, id, name) {
  return replaceNotebook(shelf, readNotebook({
    schema: 1, exhibitId: shelf.exhibitId, id, name, entries: [],
  }, shelf.exhibitId), { isNew: true });
}

export function replaceNotebook(shelf, book, { isNew = false } = {}) {
  book = readNotebook(book, shelf.exhibitId);
  const index = shelf.books.findIndex(item => item.id === book.id);
  if (isNew === (index !== -1)) throw new Error(isNew ? "手册编号已存在。" : "无法找到原手册。");
  if (isNew) {
    if (shelf.books.length >= maxBooks) throw new Error("手册架已满，可以先导出再移除旧手册。");
    return { ...shelf, books: [...shelf.books, book] };
  }
  return { ...shelf, books: shelf.books.map(item => item.id === book.id ? book : item) };
}

export function planStop(pack, stopId) {
  const stop = pack.stops.find(item => item.id === stopId);
  if (!stop) throw new Error("该讲解点在当前场馆包中不存在。");
  return {
    kind: "planned",
    stopId,
    title: stop.title,
    legId: stop.legId,
    revision: pack.revision,
  };
}

export function cueSource(session, eventNumber) {
  const entry = session.journal.events.find(row => row.number === eventNumber && row.kind === "cue");
  if (!entry || entry.exhibitId !== session.pack.id || entry.runId !== session.journal.runId) {
    throw new Error("找不到本次走览中的这条讲解记录。");
  }
  return {
    kind: "cue",
    stopId: entry.stopId,
    title: entry.title,
    legId: entry.legId,
    runId: entry.runId,
    eventNumber,
    revision: entry.revision,
    trackLanguage: entry.trackLanguage,
  };
}

export function addNotebookEntry(book, id, source, note = "") {
  if (book.entries.length >= maxEntries) throw new Error("单本手册已到 80 条摘记。");
  const entry = annotation({ ...source, id, note, checked: false });
  if (book.entries.some(item => item.id === id || entrySource(item) === entrySource(entry))) {
    throw new Error("此来源已在本手册中，可编辑已有摘记。");
  }
  return { ...book, entries: [...book.entries, entry] };
}

export function changeNotebookEntry(book, id, changes) {
  const entry = book.entries.find(item => item.id === id);
  if (!entry) throw new Error("未找到摘记。");
  const edited = annotation({ ...entry, note: changes.note, checked: changes.checked });
  return { ...book, entries: book.entries.map(item => item.id === id ? edited : item) };
}

export function reorderNotebook(book, id, step) {
  const index = book.entries.findIndex(item => item.id === id);
  if (![1, -1].includes(step) || index < 0 || !book.entries[index + step]) return book;
  const entries = book.entries.slice();
  [entries[index], entries[index + step]] = [entries[index + step], entries[index]];
  return { ...book, entries };
}

export function importNotebookCopy(shelf, raw, id) {
  if (typeof raw !== "string" || raw.length > 300_000) throw new Error("走览手册文件过大。");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("无法读出走览手册文件。");
  }
  const book = readNotebook(parsed, shelf.exhibitId);
  return replaceNotebook(shelf, { ...book, id }, { isNew: true });
}

export function filterNotebook(book, kind, query, onlyOpen) {
  const needle = query.trim().toLocaleLowerCase();
  return book.entries.filter(entry => {
    const haystack = [entry.title, entry.note, entry.legId, entry.trackLanguage].filter(Boolean).join(" ").toLocaleLowerCase();
    return (!kind || entry.kind === kind) && (!onlyOpen || !entry.checked) && (!needle || haystack.includes(needle));
  });
}

export function notebookText(book, exhibitTitle) {
  const rows = [book.name, exhibitTitle, ""];
  for (const [index, entry] of book.entries.entries()) {
    const source = entry.kind === "cue"
      ? `走览 ${entry.runId}，第 ${entry.eventNumber} 条，实际语轨 ${entry.trackLanguage}`
      : "计划参观";
    rows.push(`${index + 1}. ${entry.title} [v${entry.revision}]`, source, entry.checked ? "已整理" : "待整理");
    if (entry.note) rows.push(entry.note);
    rows.push("");
  }
  return rows.join("\n");
}
