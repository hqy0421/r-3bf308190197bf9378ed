import { archiveGuide, composeGuide, formatGuideLanguage, guideSources, openGuideAsDraft, paginateGuide, readGuideArchive } from "./guide.mjs";
import { scopedStorage } from "../workbench/storage.mjs";
import { actions, button, checks, download, field, input, node, options, panel, section } from "../workbench/dom.mjs";

const kindNames = { entry: "入口", place: "地点", stop: "讲解点" };
const printableStyles = `
  @page { size: A4; margin: 14mm }
  * { box-sizing: border-box }
  body { margin: 0; font: 15px/1.45 system-ui, sans-serif; color: #203731 }
  .guide-page { max-width: 210mm; margin: 1rem auto; padding: .7rem }
  h1,h2,h3,p,ul { margin: .22rem 0 .5rem }
  h1 { font-size: 1.45rem }
  h2 { font-size: 1.08rem }
  ul { padding-left: 1.2rem }
  .guide-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: .6rem }
  .guide-grid.two { grid-template-columns: 1fr }
  .guide-card { border: 1px solid #7a9589; border-radius: .4rem; padding: .6rem; break-inside: avoid }
  .guide-card small { color: #40534b }
  .guide-locale { border-top: 1px solid #d2ddd6; padding-top: .25rem; overflow-wrap: anywhere }
  @media print {
    .guide-page { margin: 0; padding: 0 }
    .guide-page + .guide-page { break-before: page }
  }
`;

function cardContent(card) {
  const article = node("article", undefined, { class: "guide-card" });
  article.append(node("small", kindNames[card.kind]), node("h2", card.title));
  const facts = node("ul");
  facts.append(...card.facts.map(value => node("li", value)));
  article.append(facts);
  for (const track of card.tracks) {
    const title = formatGuideLanguage(track.requested) +
      (track.actual && track.actual !== track.requested ? ` · 提供 ${formatGuideLanguage(track.actual)}` : "");
    const detail = node("div", undefined, { class: "guide-locale" });
    detail.append(node("strong", title),
      node("p", track.caption || "暂未提供该语言稿件。", { lang: track.actual || "zh-CN" }));
    article.append(detail);
  }
  return article;
}

function guidePages(guide) {
  const pages = paginateGuide(guide);
  return pages.map((cards, index) => {
    const page = node("section", undefined, { class: "guide-page" });
    const grid = node("div", undefined, { class: "guide-grid " + guide.pageSize });
    grid.append(...cards.map(cardContent));
    const rev = `${guide.exhibitTitle} · v${guide.revision} · ${index + 1} / ${pages.length} 组`;
    page.append(node("h1", guide.title), node("p", rev), ...(guide.notice ? [node("p", guide.notice)] : []), grid);
    return page;
  });
}

function printable(guide) {
  const copy = document.implementation.createHTMLDocument(guide.title);
  copy.documentElement.lang = "zh-CN";
  const encoding = copy.createElement("meta");
  encoding.setAttribute("charset", "utf-8");
  const css = copy.createElement("style");
  css.textContent = printableStyles;
  copy.head.prepend(encoding);
  copy.head.append(css);
  copy.body.append(...guidePages(guide));
  return "<!doctype html>\n" + copy.documentElement.outerHTML;
}

export function mountGuide(area, getContext) {
  const ui = section("参观指引印张", "用已发布的入口、地点和讲解稿制作可离线打印的指引。");
  const storage = scopedStorage(area, "guide");
  const title = input("text", { maxlength: "90" });
  const notice = node("textarea", undefined, { maxlength: "450" });
  const first = node("select");
  const second = node("select");
  const layout = node("select");
  const fallback = input("checkbox");
  const query = input("search");
  const choiceSummary = node("p", "", { "aria-live": "polite" });
  const choice = node("div", undefined, { class: "work-options" });
  const sorted = node("ol", undefined, { class: "work-list" });
  const preview = node("div");
  const archiveSelect = node("select");
  const saveLabel = node("p");
  let keys = [];
  let pack;
  let archive;
  let viewing = "";
  let archiveId = "";
  let lastKey = "";
  const kind = node("select");
  options(kind, [["", "全部项目"], ...Object.entries(kindNames)]);
  options(layout, [["two", "两张 · 单列"], ["four", "四张 · 双列"], ["eight", "八张 · 双列"]], "four");

  function freshGuide() {
    if (viewing) return archive.guides.find(item => item.id === viewing);
    return composeGuide(pack, {
      title: title.value, notice: notice.value,
      pageSize: layout.value, languages: [first.value, second.value].filter(Boolean),
      allowFallback: fallback.checked, keys,
    });
  }

  function updatePreview() {
    let guide;
    try {
      guide = freshGuide();
    } catch (error) {
      preview.replaceChildren(node("p", error.message));
      return;
    }
    preview.replaceChildren(...guidePages(guide));
    saveLabel.textContent = viewing ? `查看已保存的公开稿 v${guide.revision}` : `当前预览 · v${guide.revision}`;
  }

  function renderChoices() {
    const sources = guideSources(pack);
    const needle = query.value.trim().toLocaleLowerCase();
    const showing = sources.filter(source => {
      const matchesKind = !kind.value || source.kind === kind.value;
      const target = [source.title, source.id, source.leg, source.place].filter(Boolean).join(" ").toLocaleLowerCase();
      return matchesKind && target.includes(needle);
    });
    choiceSummary.textContent = `找到 ${showing.length} 项，已安排 ${keys.length} 张卡。`;
    choice.replaceChildren(...checks(showing.map(source => ({
      id: source.key, label: [kindNames[source.kind], source.title, source.leg].filter(Boolean).join(" · "),
    })), (key, keep) => {
      if (keep && keys.length >= 80) {
        ui.say("每份印张最多包含 80 张卡。");
        renderChoices();
        return;
      }
      keys = keep ? [...keys, key] : keys.filter(item => item !== key);
      renderChoices();
      updatePreview();
    }, new Set(keys)));
    const items = new Map(sources.map(source => [source.key, source]));
    sorted.replaceChildren(...keys.map((key, index) => {
      const row = node("li");
      const source = items.get(key);
      const move = step => () => {
        [keys[index], keys[index + step]] = [keys[index + step], keys[index]];
        renderChoices();
        updatePreview();
      };
      const up = button("上移", move(-1), { class: "secondary", "aria-label": `上移 ${source.title}` });
      up.disabled = index === 0;
      const down = button("下移", move(1), { class: "secondary", "aria-label": `下移 ${source.title}` });
      down.disabled = index === keys.length - 1;
      row.append(node("span", source.title), actions(up, down));
      return row;
    }));
  }

  function renderArchive() {
    options(archiveSelect, archive.guides.map(item => [item.id, `v${item.revision} · ${item.title}`]), archiveId);
    archiveId = archiveSelect.value;
    archiveSelect.disabled = !archiveId;
  }

  function languageOptions(firstChoice, secondChoice) {
    const languages = pack.languages.map(code => [code, formatGuideLanguage(code)]);
    options(first, languages, firstChoice);
    options(second, [["", "单语"], ...languages.filter(([code]) => code !== first.value)], secondChoice);
  }

  function store(next) {
    storage.write(pack.id, next);
    archive = next;
  }

  const editing = node("div");
  const currentMode = button("返回当前编辑", () => {
    viewing = "";
    editing.hidden = false;
    updatePreview();
  }, { class: "secondary" });

  function selectArchive() {
    const saved = archive.guides.find(item => item.id === archiveSelect.value);
    if (!saved) throw new Error("请先保存或选中一份印张。");
    archiveId = saved.id;
    return saved;
  }

  const showArchive = button("预览存档", ui.attempt(() => {
    viewing = selectArchive().id;
    editing.hidden = true;
    updatePreview();
  }), { class: "secondary" });
  const takeArchive = button("用存档选目编辑新版", ui.attempt(() => {
    const saved = selectArchive();
    const fields = openGuideAsDraft(saved, pack);
    keys = fields.keys;
    viewing = "";
    editing.hidden = false;
    title.value = saved.title;
    notice.value = saved.notice;
    fallback.checked = saved.allowFallback;
    layout.value = saved.pageSize;
    languageOptions(...fields.languages);
    renderChoices();
    updatePreview();
    return fields.dropped.length ? `已保留当前仍存在的卡片，${fields.dropped.length} 张仅可查存档。` : "已将选目复制到新版。";
  }), { class: "secondary" });
  const removeArchive = button("移除所选存档", ui.attempt(() => {
    const saved = selectArchive();
    store({ ...archive, guides: archive.guides.filter(item => item.id !== saved.id) });
    if (viewing === saved.id) currentMode.click();
    renderArchive();
    return "已移除所选存档。";
  }), { class: "secondary" });
  const save = button("保存这版印张", ui.attempt(() => {
    const id = crypto.randomUUID();
    store(archiveGuide(archive, freshGuide(), id));
    archiveId = id;
    renderArchive();
    return "已保存公开稿件和卡片顺序。";
  }));
  const print = button("打印预览", ui.attempt(() => {
    const content = printable(freshGuide());
    const frame = node("iframe", undefined, { title: "指引打印内容", class: "guide-print-frame" });
    frame.addEventListener("load", () => {
      frame.contentWindow.addEventListener("afterprint", () => frame.remove(), { once: true });
      frame.contentWindow.focus();
      frame.contentWindow.print();
    }, { once: true });
    frame.srcdoc = content;
    ui.element.querySelector(".guide-print-frame")?.remove();
    ui.element.append(frame);
  }));
  const saveHtml = button("下载独立打印页", ui.attempt(() => {
    const guide = freshGuide();
    download(guide.exhibitId + "-guide-v" + guide.revision + ".html", printable(guide), "text/html;charset=utf-8");
    return "打印页可脱离工作台打开。";
  }), { class: "secondary" });
  first.addEventListener("change", () => {
    languageOptions(first.value, second.value);
    updatePreview();
  });
  kind.addEventListener("change", renderChoices);
  query.addEventListener("input", renderChoices);
  for (const control of [title, notice, second, layout, fallback]) control.addEventListener("input", updatePreview);
  editing.append(
    actions(field("指引标题", title), field("第一语言", first), field("第二语言", second), field("纸面安排", layout)),
    field("缺译时附主语言并标明", fallback), field("公开提示", notice),
    panel("选择位置和讲解点", actions(field("项目种类", kind), field("查找卡片", query)), choiceSummary, choice, sorted), save,
  );
  ui.body.append(editing, panel("历史印张", field("已保存印张", archiveSelect),
    actions(showArchive, takeArchive, removeArchive, currentMode)), actions(print, saveHtml), saveLabel, preview);

  return {
    element: ui.element,
    refresh() {
      pack = getContext().session.pack;
      const key = `${pack.id}/${pack.revision}`;
      if (lastKey !== key) {
        viewing = archiveId = "";
        keys = [];
        editing.hidden = false;
        title.value = pack.title + " · 参观指引";
        notice.value = query.value = "";
        fallback.checked = false;
        languageOptions(pack.primary, "");
        ui.say("");
      }
      lastKey = key;
      archive = storage.read(pack.id, raw => readGuideArchive(raw, pack.id), () => ({ schema: 1, exhibitId: pack.id, guides: [] }));
      renderChoices();
      renderArchive();
      updatePreview();
    },
  };
}
