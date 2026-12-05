import { compareSurveyPoint, importSurveyRegister, recordSurvey, restoreSurveyPoints, restoreSurveyRegister, surveyCsv,
  surveyPoint, surveyTrack } from "./register.mjs";
import { scopedStorage } from "../workbench/storage.mjs";
import { actions, button, download, field, input, list, node, options, panel, section, submit, table } from "../workbench/dom.mjs";

const number = value => value === null ? "—" : value.toFixed(2);
const coords = point => `${number(point.x)}, ${number(point.y)}`;

function drawSurvey(canvas, pack, points, current) {
  const context = canvas.getContext("2d");
  const margin = 15;
  const scale = Math.min((canvas.width - margin * 2) / pack.bounds.width, (canvas.height - margin * 2) / pack.bounds.height);
  const toCanvas = point => [margin + point.x * scale, margin + point.y * scale];
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#ebf3ec";
  context.fillRect(margin, margin, pack.bounds.width * scale, pack.bounds.height * scale);
  const places = new Map(pack.places.map(place => [place.id, place]));
  context.strokeStyle = "#658074";
  context.lineWidth = 2;
  for (const leg of pack.legs) {
    context.beginPath();
    context.moveTo(...toCanvas(places.get(leg.from)));
    context.lineTo(...toCanvas(places.get(leg.to)));
    context.stroke();
  }
  context.strokeStyle = "#537890";
  context.lineWidth = 1;
  for (const stop of pack.stops) {
    context.beginPath();
    context.arc(...toCanvas(stop.center), stop.radius * scale, 0, Math.PI * 2);
    context.stroke();
  }
  if (points.length) {
    context.beginPath();
    context.moveTo(...toCanvas(points[0]));
    for (const point of points.slice(1)) context.lineTo(...toCanvas(point));
    context.strokeStyle = "#a73518";
    context.lineWidth = 3;
    context.stroke();
  }
  context.font = "13px system-ui";
  context.fillStyle = "#69210f";
  for (const [index, point] of points.entries()) {
    const [x, y] = toCanvas(point);
    context.beginPath();
    context.arc(x, y, 4, 0, Math.PI * 2);
    context.fill();
    context.fillText(String(index + 1), x + 6, y - 6);
  }
  if (current) {
    context.strokeStyle = "#301780";
    context.beginPath();
    context.arc(...toCanvas(current), 6, 0, Math.PI * 2);
    context.stroke();
  }
}

export function mountSurvey(area, getContext) {
  const ui = section("地图测绘", "对照路段和围栏记录现场测点。距离以地图坐标单位计，正负侧按路段正向计算。");
  const store = scopedStorage(area, "survey");
  const canvas = node("canvas", undefined, { width: "610", height: "250", "aria-label": "测线和地图示意，数值在下方" });
  const entry = node("form", undefined, { class: "work-fields" });
  const x = input("number", { step: "any", required: "" });
  const y = input("number", { step: "any", required: "" });
  const title = input("text", { maxlength: "80", required: "" });
  const note = node("textarea", undefined, { maxlength: "600" });
  const saving = node("form", undefined, { class: "work-fields" });
  const surveyList = node("div");
  const surveyBody = node("div");
  const result = node("div");
  const activeLabel = node("p");
  const archiveSelector = node("select");
  const importFile = input("file", { accept: ".json,application/json" });
  const removePoint = button("移除末点", ui.attempt(() => {
    points.pop();
    render();
  }), { class: "secondary" });
  let pack;
  let selected;
  let mapKey;
  let register;
  let point;
  let points = [];

  function currentPoint() {
    return { x: x.valueAsNumber, y: y.valueAsNumber };
  }

  function readPoint() {
    const location = currentPoint();
    surveyPoint(pack, location);
    point = location;
    return location;
  }

  function renderSurvey() {
    const track = surveyTrack(pack, points);
    removePoint.disabled = points.length === 0;
    const sections = [];
    if (point) {
      const info = surveyPoint(pack, point);
      sections.push(node("p", `正在查看 ${coords(info.location)}`));
      sections.push(table(["路段", "沿线", "偏距", "方向"], info.measurements.map(item => [
        item.title, number(item.along), number(item.offset), item.side,
      ]), "投影到中心线"));
      sections.push(table(["讲解点", "路段", "与围栏边界距离"], info.stops.map(item => [
        item.title, pack.legs.find(leg => leg.id === item.legId).title,
        item.clearance <= 0 ? `内 ${number(-item.clearance)}` : `外 ${number(item.clearance)}`,
      ]), "测点与讲解围栏"));
    }
    if (points.length) {
      sections.push(node("p", `${points.length} 点 · 测线长 ${number(track.length)} · 首尾直距 ${number(track.span)}`));
      sections.push(table(["测点", "坐标", "到下一点长度", "到下一点方位角"], track.samples.map((sample, index) => [
        String(index + 1), coords(sample), number(track.spans[index]?.length ?? null),
        number(track.spans[index]?.heading ?? null),
      ]), "测线分段"));
    }
    result.replaceChildren(...sections);
  }

  function renderRegister() {
    options(archiveSelector, register.surveys.map(row => [row.id, `${row.title} · v${row.geometry.revision}`]), selected);
    selected = archiveSelector.value;
    archiveSelector.disabled = !register.surveys.length;
    const row = register.surveys.find(item => item.id === selected);
    if (!row) {
      surveyBody.replaceChildren(node("p", "尚无测绘记录。"));
      return;
    }
    const track = surveyTrack(row.geometry, row.points);
    const indexChoice = node("select");
    options(indexChoice, row.points.map((sample, index) => [String(index), `点 ${index + 1} · ${coords(sample)}`]));
    const changedOnly = input("checkbox");
    const comparisonHelp = node("p");
    const comparison = node("div");
    const compare = () => {
      const rows = compareSurveyPoint(row, pack, Number(indexChoice.value));
      if (!rows) {
        comparisonHelp.textContent = "";
        comparison.replaceChildren(node("p", "该测点超出当前范围。"));
        return;
      }
      const isDifferent = item => item.before === null || item.after === null || Math.abs(item.before - item.after) >= 0.005;
      const changed = rows.filter(isDifferent);
      const showing = changedOnly.checked ? changed : rows;
      comparisonHelp.textContent = `${changed.length} 个围栏在此测点的距离有变化，含新增和移除。`;
      if (!showing.length) {
        comparison.replaceChildren(node("p", "此测点没有不同的围栏距离。"));
        return;
      }
      comparison.replaceChildren(table(["讲解点", "原版边界距离", "当前边界距离", "距离变动"], showing.map(item => [
        item.title, number(item.before), number(item.after),
        item.before === null ? "新增" : item.after === null ? "移除" : number(item.after - item.before),
      ]), `v${row.geometry.revision} 与 v${pack.revision} 围栏对照（负数为区内）`));
    };
    indexChoice.addEventListener("change", compare);
    changedOnly.addEventListener("change", compare);
    compare();
    const clone = button("以历史测点新建测线", ui.attempt(() => {
      points = restoreSurveyPoints(row, pack);
      point = points.at(-1);
      x.value = point.x;
      y.value = point.y;
      render();
      return "已复制测点，可按当前地图重新查看。";
    }), { class: "secondary" });
    const remove = button("移除这一条记录", ui.attempt(() => {
      const next = { ...register, surveys: register.surveys.filter(item => item.id !== row.id) };
      store.write(pack.id, next);
      register = next;
      renderRegister();
      return "已移除当前记录。";
    }), { class: "secondary" });
    const exportRows = button("下载这条测线的数据表", ui.attempt(() => {
      download(pack.id + ".survey.csv", surveyCsv(row), "text/csv;charset=utf-8");
      return "已导出测点、距离和当时的路段。";
    }), { class: "secondary" });
    surveyBody.replaceChildren(
      node("p", `${row.geometry.title} · v${row.geometry.revision} · ${number(track.length)} 地图单位`),
      ...(row.note ? [node("p", row.note)] : []),
      list(row.points.map(sample => coords(sample)), ""),
      actions(field("对照测点", indexChoice), field("只看变化", changedOnly)), comparisonHelp, comparison,
      actions(clone, exportRows, remove),
    );
  }

  function render() {
    renderSurvey();
    renderRegister();
    canvas.hidden = !pack;
    drawSurvey(canvas, pack, points, point);
    activeLabel.textContent = `${pack.title} · 地图 v${pack.revision}`;
  }

  submit(entry, ui.attempt(() => {
    readPoint();
    render();
  }));
  const add = button("加到测线", ui.attempt(() => {
    const location = readPoint();
    points = surveyTrack(pack, [...points, location]).samples;
    render();
    return `已添加点 ${points.length}。`;
  }));
  const capture = button("带入走览坐标", ui.attempt(() => {
    const { cursor } = getContext().session;
    if (!cursor) throw new Error("请先从一个入口开始走览。");
    x.value = cursor.x;
    y.value = cursor.y;
    readPoint();
    render();
  }), { class: "secondary" });
  const clear = button("清空未保存测线", ui.attempt(() => {
    points = [];
    point = null;
    x.value = y.value = "";
    render();
  }), { class: "secondary" });
  entry.append(field("测点 X", x), field("测点 Y", y),
    actions(node("button", "查看测点", { type: "submit" }), add, capture, removePoint, clear));
  saving.append(field("测绘标题", title), field("备注", note), node("button", "保存测线", { type: "submit" }));
  submit(saving, ui.attempt(() => {
    const id = crypto.randomUUID();
    const next = recordSurvey(register, pack, { id, title: title.value, note: note.value, points });
    store.write(pack.id, next);
    register = next;
    selected = id;
    title.value = "";
    note.value = "";
    renderRegister();
    return "原地图和测点已保存。";
  }));
  archiveSelector.addEventListener("change", () => {
    selected = archiveSelector.value;
    renderRegister();
  });
  const exportSurvey = button("导出测绘登记", ui.attempt(() => {
    if (!register.surveys.length) throw new Error("请先保存一条测绘记录。");
    download(pack.id + ".surveys.json", JSON.stringify(register, null, 2));
    return "已导出原版地图、测点和备注。";
  }), { class: "secondary" });
  importFile.addEventListener("change", ui.attempt(async () => {
    const file = importFile.files[0];
    const initialId = pack.id;
    importFile.value = "";
    if (!file) return;
    if (file.size > 2_500_000) throw new Error("测绘登记文件过大。");
    const raw = await file.text();
    if (initialId !== pack.id) throw new Error("场馆已切换，请在原场馆选择文件。");
    const restored = importSurveyRegister(register, raw, () => crypto.randomUUID());
    if (restored.count) {
      store.write(pack.id, restored.register);
      register = restored.register;
      selected = register.surveys[0].id;
      renderRegister();
    }
    return `已接收 ${restored.count} 条，已存在 ${restored.duplicate} 条。`;
  }));
  surveyList.append(field("历史测绘", archiveSelector), actions(exportSurvey, field("读入测绘登记", importFile)), surveyBody);
  ui.body.append(activeLabel, entry, canvas, result, saving, panel("测绘登记", surveyList));

  return {
    element: ui.element,
    refresh() {
      pack = getContext().session.pack;
      const nextKey = `${pack.id}/${pack.revision}`;
      if (mapKey !== nextKey) {
        points = [];
        point = null;
        x.value = y.value = title.value = note.value = "";
        selected = "";
        ui.say("");
      }
      mapKey = nextKey;
      register = store.read(pack.id, raw => restoreSurveyRegister(raw, pack.id),
        () => ({ schema: 1, exhibitId: pack.id, surveys: [] }));
      render();
    },
  };
}
