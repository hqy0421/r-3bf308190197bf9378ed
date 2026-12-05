import { addNotebookEntry, changeNotebookEntry, createNotebook, cueSource, emptyShelf, filterNotebook, importNotebookCopy,
  notebookText, planStop, readBookshelf, reorderNotebook, replaceNotebook } from "./notebook.mjs";
import { scopedStorage, boundedText } from "../workbench/storage.mjs";
import { actions, button, download, field, input, list, node, options, panel, section, submit } from "../workbench/dom.mjs";

export function mountNotebook(area, getContext) {
  const ui = section("我的走览手册", "提前标记想看的讲解点，也可以从本次走览精选已经触发的讲解。摘记存于本机。");
  const storage = scopedStorage(area, "notebook");
  const books = node("select");
  const name = input("text", { maxlength: "80", required: "" });
  const newBook = node("form", undefined, { class: "work-fields" });
  const details = node("div");
  const entryList = node("div");
  const content = node("div");
  const count = node("p");
  const rename = input("text", { maxlength: "80" });
  const sourceType = node("select");
  const source = node("select");
  const description = node("p");
  const firstNote = node("textarea", undefined, { maxlength: "800" });
  const addForm = node("form", undefined, { class: "work-fields" });
  const query = input("search");
  const kind = node("select");
  const onlyOpen = input("checkbox");
  const importFile = input("file", { accept: ".json,application/json" });
  const removal = node("details");
  let exhibitId;
  let shelf;
  let bookId;

  options(kind, [["", "所有来源"], ["planned", "计划参观"], ["cue", "已触发讲解"]]);
  options(sourceType, [["planned", "按讲解目录"], ["cue", "按本次走览记录"]]);

  function active() {
    const book = shelf.books.find(item => item.id === bookId);
    if (!book) throw new Error("请先建立或打开一本走览手册。");
    return book;
  }

  function write(next) {
    storage.write(exhibitId, next);
    shelf = next;
  }

  function update(book) {
    write(replaceNotebook(shelf, book));
  }

  function sourceSelection() {
    const { session } = getContext();
    const choices = sourceType.value === "cue"
      ? session.journal.select("cue").map(event => [String(event.number), `#${event.number} · ${event.title} · v${event.revision}`])
      : session.pack.stops.map(stop => [stop.id, `${stop.title} · ${session.leg(stop.legId).title}`]);
    options(source, choices);
    source.disabled = !choices.length;
    description.textContent = choices.length || sourceType.value !== "cue" ? "" : "本次走览还没有讲解记录。";
  }

  function entryEditor(book, entry) {
    const box = node("details");
    const caption = (entry.checked ? "已整理 · " : "") + entry.title;
    const note = node("textarea", undefined, { maxlength: "800" });
    note.value = entry.note;
    const checked = input("checkbox");
    checked.checked = entry.checked;
    const form = node("form", undefined, { class: "work-fields" });
    const sourceLine = entry.kind === "cue"
      ? `已触发 · 走览 ${entry.runId} · 第 ${entry.eventNumber} 条 · ${entry.trackLanguage}`
      : "计划参观";
    const index = book.entries.findIndex(item => item.id === entry.id);
    const save = node("button", "保存摘记", { type: "submit" });
    const up = button("前移", ui.attempt(() => {
      update(reorderNotebook(active(), entry.id, -1));
      renderEntries(entry.id);
    }), { class: "secondary" });
    up.disabled = index === 0;
    const down = button("后移", ui.attempt(() => {
      update(reorderNotebook(active(), entry.id, 1));
      renderEntries(entry.id);
    }), { class: "secondary" });
    down.disabled = index === book.entries.length - 1;
    const remove = button("移除此摘记", ui.attempt(() => {
      const current = active();
      update({ ...current, entries: current.entries.filter(item => item.id !== entry.id) });
      renderEntries();
      return "已移除摘记。";
    }), { class: "secondary" });
    form.append(field("摘记", note), field("已整理", checked), actions(save, up, down, remove));
    submit(form, ui.attempt(() => {
      update(changeNotebookEntry(active(), entry.id, { note: note.value, checked: checked.checked }));
      renderEntries(entry.id);
      return "已保存摘记。";
    }));
    box.append(node("summary", caption), node("p", `${sourceLine} · 稿件 v${entry.revision}`), form);
    return box;
  }

  function renderEntries(keepOpen) {
    const book = active();
    const matching = filterNotebook(book, kind.value, query.value, onlyOpen.checked);
    count.textContent = `显示 ${matching.length} / ${book.entries.length} 条 · ${book.entries.filter(item => item.checked).length} 条已整理`;
    const entries = matching.map(entry => {
      const editor = entryEditor(book, entry);
      editor.open = entry.id === keepOpen;
      return editor;
    });
    entryList.replaceChildren(list(entries, "暂时没有符合条件的摘记。"));
  }

  function render() {
    options(books, shelf.books.map(item => [item.id, item.name]), bookId);
    bookId = books.value;
    books.disabled = !bookId;
    content.hidden = !bookId;
    if (bookId) {
      rename.value = active().name;
      sourceSelection();
      renderEntries();
    }
  }

  submit(newBook, ui.attempt(() => {
    const id = crypto.randomUUID();
    write(createNotebook(shelf, id, name.value));
    bookId = id;
    name.value = "";
    removal.open = false;
    render();
    return "已建立走览手册。";
  }));
  newBook.append(field("新手册名称", name), node("button", "建立手册", { type: "submit" }));
  books.addEventListener("change", () => {
    bookId = books.value;
    removal.open = false;
    render();
  });
  sourceType.addEventListener("change", sourceSelection);
  ui.element.addEventListener("toggle", () => {
    if (ui.element.open && bookId) sourceSelection();
  });
  const refreshSources = button("刷新来源", sourceSelection, { class: "secondary" });
  addForm.append(field("摘记来源", sourceType), field("选择一条", source), description, field("随手记", firstNote),
    actions(node("button", "加入手册", { type: "submit" }), refreshSources));
  submit(addForm, ui.attempt(() => {
    const { session } = getContext();
    const item = sourceType.value === "cue" ? cueSource(session, Number(source.value)) : planStop(session.pack, source.value);
    const id = crypto.randomUUID();
    update(addNotebookEntry(active(), id, item, firstNote.value));
    query.value = firstNote.value = "";
    onlyOpen.checked = false;
    kind.value = "";
    renderEntries(id);
    return "已加入手册。";
  }));
  for (const filter of [kind, query, onlyOpen]) filter.addEventListener("input", () => renderEntries());
  const renameButton = button("保存手册名", ui.attempt(() => {
    const book = active();
    update({ ...book, name: boundedText(rename.value, "手册名", 80) });
    render();
    return "已保存手册名。";
  }), { class: "secondary" });
  const exportJson = button("导出手册文件", ui.attempt(() => {
    download(exhibitId + ".notebook.json", JSON.stringify(active(), null, 2));
    return "已导出整本手册。";
  }), { class: "secondary" });
  const exportText = button("导出易读文本", ui.attempt(() => {
    download(exhibitId + ".notebook.txt", notebookText(active(), getContext().session.pack.title), "text/plain");
    return "已导出手册文本。";
  }), { class: "secondary" });
  importFile.addEventListener("change", ui.attempt(async () => {
    const file = importFile.files[0];
    const initial = exhibitId;
    importFile.value = "";
    if (!file) return;
    if (file.size > 300_000) throw new Error("走览手册文件过大。");
    const raw = await file.text();
    if (initial !== exhibitId) throw new Error("场馆已切换，请在原场馆选择文件。");
    const id = crypto.randomUUID();
    write(importNotebookCopy(shelf, raw, id));
    bookId = id;
    render();
    return "已打开为独立手册，原本仍保留。";
  }));
  const erase = button("移除整本手册", ui.attempt(() => {
    write({ ...shelf, books: shelf.books.filter(item => item.id !== bookId) });
    bookId = "";
    firstNote.value = "";
    removal.open = false;
    render();
    return "已移除所选手册。";
  }), { class: "secondary" });
  removal.append(node("summary", "移除手册"), node("p", "移除会同时清除这一本的全部本地摘记。"), erase);
  details.append(field("导入手册副本", importFile), newBook, field("打开手册", books));
  content.append(
    panel("收集讲解", addForm),
    panel("整理摘记", actions(field("查找摘记", query), field("来源类别", kind), field("只看待整理", onlyOpen)), count, entryList),
    panel("管理手册", actions(field("手册名称", rename), renameButton), actions(exportJson, exportText), removal),
  );
  ui.body.append(details, content);

  return {
    element: ui.element,
    refreshSources() {
      if (ui.element.open && bookId) sourceSelection();
    },
    refresh() {
      const id = getContext().session.pack.id;
      if (id !== exhibitId) {
        bookId = "";
        firstNote.value = query.value = name.value = "";
        onlyOpen.checked = false;
        kind.value = "";
        ui.say("");
      }
      exhibitId = id;
      shelf = storage.read(exhibitId, raw => readBookshelf(raw, id), () => emptyShelf(id));
      render();
    },
  };
}
