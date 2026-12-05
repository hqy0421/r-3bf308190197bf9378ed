import { builtinPacks, parsePack, serializePack, validatePack } from "./catalog/pack.mjs";
import { DraftEditor } from "./catalog/editor.mjs";
import { exportJournal, readState, writeState } from "./walk/journal.mjs";
import { drawMap } from "./site/map.mjs";
import { CueAudio, resolveTrack, Transport } from "./walk/media.mjs";
import { Session } from "./walk/session.mjs";
import { mountWorkbench } from "./workbench/index.mjs";

const byId = id => document.getElementById(id);
const languageNames = { "zh-CN": "简体中文", en: "English" };
const eventNames = { start: "起步", cue: "讲解开始", choice: "选择路线", branch: "抵达岔口", finish: "走览结束",
  heard: "讲解完成", language: "切换语言", map: "切换底图", revision: "更新展览包" };
const audio = new CueAudio();
const saved = readState(window.localStorage);
const packs = new Map(builtinPacks);
for (const [id, data] of Object.entries(saved.packs)) {
  try {
    if (id === data.id) packs.set(id, validatePack(data));
  } catch {
    // Keep the built-in exhibit available when a stored copy cannot be read.
  }
}

let session;
let editor;
let draftPreview;
let storageFailed = false;

const workbench = mountWorkbench(byId("workbench-tools"), window.localStorage, () => ({
  session,
  editor,
  draftChanged(stopId, language) {
    if (byId("draft-stop").value === stopId && byId("draft-language").value === language) populateDraft();
  },
}));

function notify(message) {
  byId("notice").textContent = message;
}

function persist() {
  if (!session) return;
  saved.active = session.pack.id;
  Object.defineProperty(saved.sessions, session.pack.id, { value: session.snapshot(), enumerable: true, configurable: true, writable: true });
  if (!writeState(window.localStorage, saved) && !storageFailed) {
    storageFailed = true;
    notify("浏览器未能保存现场进度。");
  }
}

function setOptions(id, choices, selected) {
  const select = byId(id);
  select.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
  if (choices.some(([value]) => value === selected)) select.value = selected;
}

function languageOptions() {
  return session.pack.languages.map(code => [code, languageNames[code] ?? code]);
}

function openExhibit(id, remember = true) {
  if (!packs.has(id)) return;
  if (session) {
    if (remember) persist();
    session.transport.clear();
  }
  session = new Session(packs.get(id), { transport: new Transport({ audio }) });
  session.restore(Object.hasOwn(saved.sessions, id) ? saved.sessions[id] : null);
  editor = new DraftEditor(session.pack);
  draftPreview = null;
  renderPack();
  if (remember) persist();
}

function renderPack() {
  const { pack } = session;
  setOptions("exhibit", Array.from(packs.values(), item => [item.id, item.title]), pack.id);
  setOptions("layer", pack.layers.map(item => [item.id, item.title]), session.layerId);
  setOptions("entry", pack.entries.map(item => [item.id, item.title]), session.cursor?.entryId);
  setOptions("language", languageOptions(), session.language);
  setOptions("draft-stop", pack.stops.map(item => [item.id, item.title + " · " + session.leg(item.legId).title]));
  setOptions("draft-language", languageOptions(), pack.primary);
  byId("exhibit-title").textContent = pack.title;
  populateDraft();
  setOptions("draft-incoming", pack.legs.flatMap(leg => [
    [leg.id + ":1", leg.title + " · 正向"],
    [leg.id + ":-1", leg.title + " · 反向"],
  ]));
  populateBranchDraft();
  renderRoute(true);
  workbench.refresh();
}

function renderRoute(syncCoordinates = false) {
  const { cursor } = session;
  const text = !cursor ? "选择入口开始。地图获得焦点后，可用方向键行进。"
    : session.leg().title + (cursor.direction === 1 ? " · 正向" : " · 反向") +
      ({walking:" · 行进中", branch:" · 已到分岔", finished:" · 已到终点"}[cursor.status]);
  const status = byId("route-status");
  if (status.textContent !== text) status.textContent = text;
  byId("position").textContent = cursor ? `当前位置 ${cursor.x.toFixed(1)}, ${cursor.y.toFixed(1)} · 地图坐标` : "";
  if (cursor && syncCoordinates) {
    byId("gps-x").value = cursor.x;
    byId("gps-y").value = cursor.y;
  }
  const options = session.options();
  byId("branches").hidden = options.length === 0;
  byId("branch-options").replaceChildren(...options.map(leg => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = leg.title;
    button.addEventListener("click", () => {
      session.choose(leg.id);
      afterWalk();
      byId("map").focus();
    });
    return button;
  }));
  drawMap(byId("map"), session, draftPreview);
  renderMedia();
  renderJournal();
}

function renderMedia() {
  const active = session.transport.current;
  const snapshot = session.transport.snapshot();
  const caption = byId("cue-caption");
  const text = active?.track.caption ?? "走入路线上的讲解区域后，稿件会显示在这里。";
  if (caption.textContent !== text) caption.textContent = text;
  const stop = active && session.stop(active.stopId);
  byId("cue-title").textContent = stop?.title ?? "现场讲解";
  byId("cue-language").textContent = snapshot ? (languageNames[snapshot.language] ?? snapshot.language) +
    (snapshot.language !== session.language ? " · 备用语言" : "") : "";
  byId("cue-time").textContent = snapshot ? `${snapshot.offset.toFixed(1)} / ${snapshot.duration.toFixed(1)} 秒` : "0.0 / 0.0 秒";
  const seek = byId("seek");
  seek.disabled = !snapshot;
  seek.max = snapshot?.duration ?? 1;
  seek.value = snapshot?.offset ?? 0;
  byId("toggle").disabled = !snapshot || snapshot.offset >= snapshot.duration;
  byId("toggle").textContent = snapshot && !snapshot.paused ? "暂停" : "播放";
}

function renderJournal() {
  const events = session.journal.select(byId("event-kind").value);
  byId("history").replaceChildren(...events.map(event => {
    const row = document.createElement("li");
    const subject = event.title ?? session.leg(event.legId)?.title ?? event.legId;
    row.textContent = [eventNames[event.kind], subject, event.trackLanguage, "v" + event.revision].filter(Boolean).join(" · ");
    return row;
  }));
  byId("journal-out").disabled = session.journal.events.length === 0;
}

function populateDraft() {
  const item = editor.draft.stops.find(stop => stop.id === byId("draft-stop").value);
  const track = resolveTrack(item, byId("draft-language").value, editor.draft.primary);
  byId("draft-x").value = item.center.x;
  byId("draft-y").value = item.center.y;
  byId("draft-radius").value = item.radius;
  byId("draft-caption").value = track.caption;
  byId("draft-duration").value = track.duration;
  byId("draft-result").textContent = "";
}

function draftBranchKey() {
  const [id, direction] = byId("draft-incoming").value.split(":");
  return [id, Number(direction)];
}

function populateBranchDraft() {
  const [id, direction] = draftBranchKey();
  const branch = editor.draft.branches.find(item => item.legId === id && item.direction === direction);
  const choices = editor.branchChoices(id, direction);
  byId("draft-options").replaceChildren(...choices.map(leg => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = leg.id;
    input.checked = !!branch?.options.includes(leg.id);
    label.append(input, leg.title);
    return label;
  }));
  byId("draft-branch-save").disabled = choices.length === 0;
}

function updateDraft() {
  const id = byId("draft-stop").value;
  const language = byId("draft-language").value;
  draftPreview = editor.editStop(id, { x: byId("draft-x").valueAsNumber, y: byId("draft-y").valueAsNumber,
    radius: byId("draft-radius").valueAsNumber, language, caption: byId("draft-caption").value,
    duration: byId("draft-duration").valueAsNumber });
  const preview = session.cursor && editor.preview(id, session.cursor, language);
  byId("draft-result").textContent = preview
    ? (preview.inside ? "当前位置在草稿围栏内。" : "当前位置在草稿围栏外。") : "草稿围栏已在地图上标出。";
  drawMap(byId("map"), session, draftPreview);
}

function storePack(pack) {
  packs.set(pack.id, pack);
  Object.defineProperty(saved.packs, pack.id, { value: pack, enumerable: true, configurable: true, writable: true });
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function guarded(action) {
  try {
    return action();
  } catch (error) {
    notify(error.message);
  }
}

function afterWalk() {
  renderRoute(true);
  persist();
  workbench.updateWalk();
}

function move(point, source) {
  const result = session.move(point, source);
  if (result.accepted) {
    notify("");
    afterWalk();
  } else {
    notify(result.reason);
  }
}

byId("exhibit").addEventListener("change", event => openExhibit(event.target.value));
byId("start-form").addEventListener("submit", event => {
  event.preventDefault();
  session.start(byId("entry").value);
  notify("");
  afterWalk();
  byId("map").focus();
});
byId("gps-form").addEventListener("submit", event => {
  event.preventDefault();
  move({ x: byId("gps-x").valueAsNumber, y: byId("gps-y").valueAsNumber, accuracy: byId("gps-accuracy").valueAsNumber }, "gps");
});
const arrows = new Map([["ArrowLeft", [-3, 0]], ["ArrowUp", [0, -3]], ["ArrowRight", [3, 0]], ["ArrowDown", [0, 3]]]);
byId("map").addEventListener("keydown", event => {
  if (!arrows.has(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (!session.cursor) return;
  const [dx, dy] = arrows.get(event.key);
  const { width, height } = session.pack.bounds;
  move({ x: Math.max(0, Math.min(width, session.cursor.x + dx)),
    y: Math.max(0, Math.min(height, session.cursor.y + dy)) }, "keyboard");
});
byId("layer").addEventListener("change", event => {
  session.setLayer(event.target.value);
  renderRoute();
  persist();
});
byId("language").addEventListener("change", event => {
  session.setLanguage(event.target.value);
  renderMedia();
  renderJournal();
  persist();
});
byId("seek").addEventListener("input", event => {
  session.transport.seek(event.target.valueAsNumber);
  renderMedia();
  persist();
});
byId("toggle").addEventListener("click", () => {
  session.togglePlayback();
  renderMedia();
  persist();
});
byId("audio-enable").addEventListener("click", async event => {
  const button = event.currentTarget;
  try {
    if (!(await audio.unlock())) throw new Error("当前浏览器无法播放提示音。");
    const { current } = session.transport;
    if (current && current.started !== null) audio.play(current.track, session.transport.position());
    button.disabled = true;
    button.textContent = "提示音已开启";
  } catch (error) {
    notify(error.message);
  }
});
for (const id of ["draft-stop", "draft-language"]) byId(id).addEventListener("change", populateDraft);
byId("draft-incoming").addEventListener("change", populateBranchDraft);
byId("draft-branch-save").addEventListener("click", () => guarded(() => {
  const [id, direction] = draftBranchKey();
  const options = Array.from(byId("draft-options").querySelectorAll("input:checked"), input => input.value);
  editor.editBranch(id, direction, options);
  notify("岔口选择已写入草稿。");
}));
byId("draft-form").addEventListener("submit", event => {
  event.preventDefault();
  guarded(updateDraft);
});
byId("publish").addEventListener("click", () => guarded(() => {
  updateDraft();
  editor.publish(session.pack, pack => {
    session.replacePack(pack);
    storePack(pack);
  });
  draftPreview = null;
  renderPack();
  persist();
  notify("已发布版本 " + session.pack.revision);
}));
byId("pack-out").addEventListener("click", () => guarded(() => {
  download(session.pack.id + ".storyroute.json", serializePack(session.pack));
}));
byId("pack-in").addEventListener("change", async event => {
  const input = event.currentTarget;
  try {
    const file = input.files[0];
    if (!file) return;
    if (file.size > 500_000) throw new Error("展览包过大");
    const pack = parsePack(await file.text());
    const current = packs.get(pack.id);
    if (current && current.revision >= pack.revision) throw new Error("本地已有相同或较新的展览版本。");
    storePack(pack);
    if (session.pack.id === pack.id) {
      session.replacePack(pack);
      editor = new DraftEditor(pack);
      draftPreview = null;
      renderPack();
      persist();
    } else {
      openExhibit(pack.id);
    }
    notify("已打开 " + pack.title + " · v" + pack.revision);
  } catch (error) {
    notify(error.message);
  } finally {
    input.value = "";
  }
});
byId("event-kind").addEventListener("change", renderJournal);
byId("journal-out").addEventListener("click", () =>
  download(session.pack.id + ".walk.json", exportJournal(session.pack, session.journal)));
window.addEventListener("pagehide", persist);
const first = packs.has(saved.active) ? saved.active : "tidal-pier";
openExhibit(first, false);
setInterval(() => {
  if (session.tick()) {
    renderJournal();
    persist();
  }
  if (session.transport.current?.started !== null && session.transport.current) renderMedia();
  else if (session.transport.current && byId("toggle").textContent === "暂停") renderMedia();
}, 200);
