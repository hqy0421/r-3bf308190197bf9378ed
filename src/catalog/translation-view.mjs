import { applyTranslation, createTranslation, emptyTranslationDesk, glossaryMatches, locateTranslation, markReviewed,
  readTranslationDesk, reviseTranslation, saveGlossaryTerm, translationRows } from "./translation.mjs";
import { scopedStorage } from "../workbench/storage.mjs";
import { actions, button, download, field, input, list, node, options, panel, section, submit, table } from "../workbench/dom.mjs";

const statusNames = { draft: "待校读", reviewed: "已校读", applied: "已带入草稿" };

function trackBlock(label, data, language) {
  const box = node("div", undefined, { class: "work-panel" });
  box.append(node("strong", label), node("p", data?.caption ?? "还没有这条语轨", { lang: language }),
    node("small", data ? `${data.duration} 秒` : "游客端会用主语言稿"));
  return box;
}

export function mountTranslation(area, getContext) {
  const ui = section("译稿校读台", "将主语言底稿与译文逐条比对。确认后的译稿可带入编排草稿，仍由编排者发布。");
  const store = scopedStorage(area, "translation");
  const language = node("select");
  const coverage = node("div");
  const stops = node("select");
  const show = node("div");
  const filters = node("select");
  const backlog = node("div");
  const suggestion = node("textarea", undefined, { maxlength: "500", required: "" });
  const duration = input("number", { min: "1", max: "240", step: "any", required: "" });
  const notes = node("textarea", undefined, { maxlength: "600" });
  const create = node("form", undefined, { class: "work-fields" });
  const termForm = node("form", undefined, { class: "work-fields" });
  const original = input("text", { maxlength: "80", required: "" });
  const translated = input("text", { maxlength: "100", required: "" });
  const usage = input("text", { maxlength: "180" });
  const termList = node("div");
  const hints = node("div");
  let exhibitId;
  let desk;
  let editTermId = "";
  let pendingRow = "";
  const draft = () => getContext().editor.draft;
  const selectedJob = () => desk.jobs.find(job => job.id === pendingRow);

  options(filters, [["", "所有记录"], ...Object.entries(statusNames)]);

  function write(next) {
    store.write(exhibitId, next);
    desk = next;
  }

  function renderHints() {
    const row = translationRows(draft(), language.value).find(row => row.id === stops.value);
    const hits = row ? glossaryMatches(desk.terms, language.value, row.source.caption, suggestion.value) : [];
    hints.replaceChildren(...(hits.length ? [list(hits.map(term =>
      `${term.original} → ${term.translated} · ${term.present ? "已出现" : "请核对"}` +
      (term.note ? ` · ${term.note}` : "")), "")] : []));
  }

  function renderStops({ sync = true } = {}) {
    const pack = draft();
    const rows = translationRows(pack, language.value);
    const count = rows.filter(row => row.target).length;
    coverage.replaceChildren(node("p", `${count} / ${rows.length} 个讲解点在当前草稿中已有该语言稿件`));
    if (rows.length) coverage.append(table(["讲解点", "所在路段", "译稿情况"], rows.map(row => [
      row.title, row.leg, row.target ? `${row.target.duration} 秒` : "缺译稿",
    ]), "语言覆盖"));
    options(stops, rows.map(row => [row.id, `${row.title} · ${row.leg}`]));
    const row = rows.find(item => item.id === stops.value);
    create.hidden = !row;
    const target = selectedJob();
    if (row) {
      show.replaceChildren(trackBlock("主语言底稿", row.source, pack.primary),
        trackBlock("当前草稿", row.target, language.value));
      if (sync) {
        const editing = target?.stopId === row.id && target.language === language.value && target.status !== "applied";
        suggestion.value = editing ? target.suggestion.caption : row.target?.caption ?? "";
        duration.value = editing ? target.suggestion.duration : row.target?.duration ?? row.source.duration;
        notes.value = editing ? target.note : "";
      }
    } else {
      show.replaceChildren(node("p", "该场馆未配置其他语言。"));
    }
    renderHints();
  }

  function renderBacklog() {
    const jobs = desk.jobs.filter(job => job.language === language.value &&
      (!filters.value || job.status === filters.value));
    backlog.replaceChildren(list(jobs.map(job => {
      const box = node("details");
      const location = locateTranslation(draft(), job);
      const status = job.status === "applied" ? "曾带入编排草稿，可对照当前内容" :
        ({ current: "当前草稿与底本一致", changed: "当前源稿或译稿有变更", missing: "当前找不到对应讲解点或语言" })[location.kind];
      box.open = job.id === pendingRow;
      box.append(node("summary", `${job.stopTitle} · ${statusNames[job.status]}`), node("p", `底本 v${job.baseRevision} · ${status}`),
        trackBlock("提交校读时的原文", job.source, job.sourceLanguage),
        trackBlock("提交校读时的旧译稿", job.target, job.language),
        trackBlock("拟采用译稿", job.suggestion, job.language));
      if (job.note) box.append(node("p", job.note));
      if (location.kind === "changed") {
        box.append(trackBlock("现在的原文", location.row.source, draft().primary),
          trackBlock("现在的译稿", location.row.target, job.language));
      }
      const edit = button("加载建议稿", ui.attempt(() => {
        if (location.kind !== "current") throw new Error("原稿有变更，可手工对照后新建一条校读记录。");
        pendingRow = job.id;
        stops.value = job.stopId;
        renderStops();
        renderBacklog();
        suggestion.focus();
      }), { class: "secondary" });
      edit.disabled = job.status === "applied";
      const review = button("标记已校读", ui.attempt(() => {
        write(markReviewed(desk, job.id));
        renderBacklog();
        return "已标记校读完成。";
      }));
      review.disabled = job.status !== "draft";
      const apply = button("带入编排草稿", ui.attempt(() => {
        const { editor, draftChanged } = getContext();
        const prior = structuredClone(editor.draft);
        try {
          write(applyTranslation(desk, job.id, editor));
        } catch (error) {
          editor.draft = prior;
          throw error;
        }
        draftChanged(job.stopId, job.language);
        pendingRow = "";
        renderStops();
        renderBacklog();
        return "译稿已带入当前编排草稿。";
      }));
      apply.disabled = job.status !== "reviewed" || location.kind !== "current";
      const remove = button("移除校读记录", ui.attempt(() => {
        write({ ...desk, jobs: desk.jobs.filter(row => row.id !== job.id) });
        if (pendingRow === job.id) pendingRow = "";
        renderStops();
        renderBacklog();
        return "已移除本机校读记录。";
      }), { class: "secondary" });
      box.append(actions(edit, review, apply, remove));
      return box;
    }), "此语言没有符合条件的校读记录。"));
  }

  function blankTerm() {
    editTermId = "";
    original.value = translated.value = usage.value = "";
  }

  function renderTerms() {
    termForm.hidden = !language.value;
    const rows = desk.terms.filter(term => term.language === language.value);
    termList.replaceChildren(list(rows.map(term => {
      const row = node("div");
      const edit = button("编辑", () => {
        editTermId = term.id;
        original.value = term.original;
        translated.value = term.translated;
        usage.value = term.note;
        original.focus();
      }, { class: "secondary" });
      const remove = button("移除", ui.attempt(() => {
        write({ ...desk, terms: desk.terms.filter(item => item.id !== term.id) });
        if (editTermId === term.id) blankTerm();
        renderTerms();
        renderHints();
      }), { class: "secondary" });
      row.append(node("p", `${term.original} → ${term.translated}`), ...(term.note ? [node("p", term.note)] : []),
        actions(edit, remove));
      return row;
    }), "还没有当前语言的术语指引。"));
  }

  function resetSuggestion() {
    pendingRow = "";
    renderStops();
    renderBacklog();
  }

  submit(create, ui.attempt(() => {
    const track = { caption: suggestion.value, duration: duration.valueAsNumber };
    const job = selectedJob();
    const editing = job?.stopId === stops.value && job.language === language.value && job.status !== "applied";
    const id = editing ? job.id : crypto.randomUUID();
    if (editing && locateTranslation(draft(), job).kind !== "current") throw new Error("底本发生变化，请先新开校读。");
    write(editing ? reviseTranslation(desk, id, track, notes.value)
      : createTranslation(desk, draft(), { id, language: language.value, stopId: stops.value, suggestion: track, note: notes.value }));
    pendingRow = id;
    filters.value = "";
    renderBacklog();
    return "校读记录已保存。";
  }));
  submit(termForm, ui.attempt(() => {
    write(saveGlossaryTerm(desk, {
      id: editTermId || crypto.randomUUID(), language: language.value,
      original: original.value, translated: translated.value, note: usage.value,
    }));
    blankTerm();
    renderTerms();
    renderHints();
    return "用语指引已保存。";
  }));
  language.addEventListener("change", () => {
    blankTerm();
    resetSuggestion();
    renderTerms();
  });
  stops.addEventListener("change", resetSuggestion);
  filters.addEventListener("change", renderBacklog);
  suggestion.addEventListener("input", renderHints);
  create.append(field("拟采用译文", suggestion), field("建议时长（秒）", duration), field("校读备注", notes), hints,
    actions(node("button", "保存待校读稿", { type: "submit" }),
      button("新开校读", resetSuggestion, { class: "secondary" })));
  termForm.append(field("原文术语", original), field("推荐译法", translated), field("说明", usage),
    actions(node("button", "保存用语", { type: "submit" }), button("清空输入", blankTerm, { class: "secondary" })));
  const exportDesk = button("导出校读记录", ui.attempt(() => {
    download(exhibitId + ".translations.json", JSON.stringify(desk, null, 2));
    return "已导出本场馆的校读记录和术语。";
  }), { class: "secondary" });
  const refreshDraft = button("读取当前编排草稿", () => {
    renderStops({ sync: false });
    renderBacklog();
  }, { class: "secondary" });
  ui.body.append(actions(field("校读语言", language), refreshDraft, exportDesk), coverage,
    panel("对读", field("讲解点", stops), show, create),
    panel("校读记录", field("处理状态", filters), backlog),
    panel("术语指引", termForm, termList));

  return {
    element: ui.element,
    refresh() {
      const pack = draft();
      if (exhibitId !== pack.id) {
        exhibitId = pack.id;
        pendingRow = "";
        filters.value = "";
        blankTerm();
        ui.say("");
      }
      desk = store.read(exhibitId, raw => readTranslationDesk(raw, exhibitId), () => emptyTranslationDesk(exhibitId));
      options(language, pack.languages.filter(lang => lang !== pack.primary).map(lang => [lang, lang]));
      renderStops();
      renderBacklog();
      renderTerms();
    },
  };
}
