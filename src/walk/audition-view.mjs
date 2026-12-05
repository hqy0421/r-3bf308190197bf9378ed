import { auditionPlan, auditionTrack, auditionWave, describeAudition } from "./audition.mjs";
import { actions, button, download, field, input, node, options, panel, section, submit, table } from "../workbench/dom.mjs";

function recorder(label) {
  const stops = node("select");
  const languages = node("select");
  const offset = input("number", { min: "0", step: "0.05", value: "0", required: "" });
  const length = input("number", { min: "0.25", max: "6", step: "0.05", value: "3", required: "" });
  const source = node("p");
  const block = panel(label, actions(field("讲解点", stops), field("请求语言", languages)),
    actions(field("从第几秒开始", offset), field("取样秒数", length)), source);

  function update(pack) {
    options(stops, pack.stops.map(stop => [stop.id, stop.title]));
    options(languages, pack.languages.map(code => [code, code]), languages.value || pack.primary);
  }

  function selection(pack) {
    return auditionTrack(pack, { stopId: stops.value, language: languages.value });
  }

  function describe(pack) {
    const track = selection(pack);
    source.textContent = `${track.duration} 秒 · ${track.tone} Hz · ${track.actual}` +
      (track.actual !== track.requested ? " · 使用备用语轨" : "");
    offset.max = Math.max(0, track.duration - 0.25);
  }

  return {
    block, update, selection, describe, stops, languages, offset, length,
    part: () => ({ start: offset.valueAsNumber, length: length.valueAsNumber }),
  };
}

export function mountAudition(getContext) {
  const ui = section("讲解提示音试音", "比较合成提示音和相应稿件。试听在这里单独播放，不写入走览记录。");
  const first = recorder("样本 A");
  const second = recorder("样本 B");
  const compare = input("checkbox");
  const gap = node("select");
  const gain = input("range", { min: "0.01", max: "0.4", step: "0.01", value: "0.18" });
  const gainOutput = node("output");
  const form = node("form", undefined, { class: "work-fields" });
  const preview = node("div");
  const audio = node("audio", undefined, { controls: "", preload: "metadata", "aria-label": "生成的提示音样本" });
  const caption = node("p");
  let pack;
  let key;
  let last;
  let objectUrl;

  options(gap, [["0.25", "0.25 秒"], ["0.5", "0.5 秒"], ["1", "1 秒"], ["2", "2 秒"]], "0.5");
  compare.checked = true;

  function clearAudio() {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    caption.replaceChildren();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
    last = undefined;
    preview.hidden = true;
  }

  function setCompare() {
    second.block.hidden = !compare.checked;
    second.offset.disabled = second.length.disabled = !compare.checked;
    gap.disabled = !compare.checked;
  }

  function playPosition() {
    if (!last) return;
    const position = audio.currentTime * last.plan.sampleRate;
    const clip = last.plan.segments.find(clip => position >= clip.fileStart && position < clip.fileEnd);
    const label = clip ? `${clip.label} · ${clip.track.caption}` : audio.ended ? "试音已结束" : "段间停顿";
    if (caption.textContent !== label) caption.textContent = label;
    caption.lang = clip?.track.actual ?? "zh-CN";
  }

  function updateGain() {
    gainOutput.textContent = Math.round(gain.valueAsNumber * 100) + "%";
  }

  function buildPreview() {
    const alternate = compare.checked ? second.selection(pack) : null;
    const plan = auditionPlan(first.selection(pack), alternate, {
      first: first.part(), second: second.part(), gain: gain.valueAsNumber, gap: Number(gap.value),
    });
    const bytes = auditionWave(plan);
    clearAudio();
    objectUrl = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    audio.src = objectUrl;
    const description = describeAudition(plan);
    last = { plan, description, title: pack.id + "-cue-v" + pack.revision };
    const rows = description.clips.map(clip => [
      clip.take, clip.source.title, `${clip.source.requested} → ${clip.source.actual}`,
      `${clip.elapsed.start}–${clip.elapsed.end} 秒`, `${clip.sample.start}–${clip.sample.end} 秒`,
    ]);
    timings.replaceChildren(table(["样本", "讲解点", "用稿", "源语轨区间", "试听文件区间"], rows, "试音取样"));
    preview.hidden = false;
    playPosition();
  }

  const prepare = node("button", "生成提示音样本", { type: "submit" });
  submit(form, ui.attempt(() => {
    buildPreview();
    return `已生成 ${last.description.audio.duration} 秒提示音。`;
  }));
  const timings = node("div");
  const saveWave = button("下载 WAV", ui.attempt(() => {
    const anchor = node("a", undefined, { href: objectUrl, download: last.title + ".wav" });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    return "已下载当前试音文件。";
  }), { class: "secondary" });
  const saveInfo = button("下载取样单", ui.attempt(() => {
    download(last.title + ".json", JSON.stringify(last.description, null, 2));
    return "已下载取样区间及对应稿件。";
  }), { class: "secondary" });
  audio.addEventListener("timeupdate", playPosition);
  for (const item of [first, second]) {
    for (const control of [item.stops, item.languages]) control.addEventListener("change", () => {
      item.describe(pack);
      clearAudio();
    });
    for (const control of [item.offset, item.length]) control.addEventListener("input", clearAudio);
  }
  compare.addEventListener("change", () => {
    setCompare();
    clearAudio();
  });
  gap.addEventListener("change", clearAudio);
  gain.addEventListener("input", () => {
    updateGain();
    clearAudio();
  });
  preview.append(audio, caption, timings, actions(saveWave, saveInfo));
  preview.hidden = true;
  setCompare();
  updateGain();
  form.append(first.block, field("比较第二段", compare), second.block,
    actions(field("段间留白", gap), field("样本音量", gain), gainOutput), prepare);
  ui.body.append(form, preview);

  return {
    element: ui.element,
    refresh() {
      pack = getContext().session.pack;
      const nextKey = `${pack.id}/${pack.revision}`;
      if (nextKey !== key) {
        clearAudio();
        ui.say("");
      }
      key = nextKey;
      for (const item of [first, second]) {
        item.update(pack);
        item.describe(pack);
      }
    },
  };
}
