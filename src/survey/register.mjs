import { distance, finitePoint, inMap, projectSegment } from "../site/geometry.mjs";
import { boundedText, distinctBy, whole } from "../workbench/storage.mjs";

const maxPoints = 30;
const maxSurveys = 40;

function coordinate(point, bounds) {
  if (!inMap(point, bounds)) throw new Error("测点超出场馆坐标范围。");
  return { x: point.x, y: point.y };
}

export function measureLeg(pack, legId, point) {
  const leg = pack.legs.find(item => item.id === legId);
  if (!leg) throw new Error("请选择有效的测绘路段。");
  const from = pack.places.find(place => place.id === leg.from);
  const to = pack.places.find(place => place.id === leg.to);
  const projection = projectSegment(point, from, to);
  const span = distance(from, to);
  const cross = (to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x);
  return {
    legId,
    title: leg.title,
    from: { x: from.x, y: from.y },
    to: { x: to.x, y: to.y },
    span,
    nearest: projection.nearest,
    along: projection.fraction * span,
    offset: projection.distance,
    side: Math.abs(cross) < 1e-8 ? "线上" : cross > 0 ? "正侧" : "负侧",
  };
}

export function surveyPoint(pack, point) {
  const location = coordinate(point, pack.bounds);
  const measurements = pack.legs.map(leg => measureLeg(pack, leg.id, location));
  measurements.sort((left, right) => left.offset - right.offset || left.legId.localeCompare(right.legId));
  const stops = pack.stops.map(stop => {
    const centerDistance = distance(location, stop.center);
    return {
      id: stop.id,
      legId: stop.legId,
      title: stop.title,
      center: { ...stop.center },
      radius: stop.radius,
      clearance: centerDistance - stop.radius,
    };
  });
  stops.sort((left, right) => left.clearance - right.clearance || left.id.localeCompare(right.id));
  return { location, measurements, stops };
}

export function surveyTrack(pack, points) {
  if (!Array.isArray(points) || points.length > maxPoints) throw new Error("测线最多保留 30 个点。");
  const samples = points.map(point => coordinate(point, pack.bounds));
  const spans = [];
  let length = 0;
  for (let index = 1; index < samples.length; index++) {
    const from = samples[index - 1];
    const to = samples[index];
    const lengthToNext = distance(from, to);
    length += lengthToNext;
    spans.push({
      index,
      from,
      to,
      length: lengthToNext,
      cumulative: length,
      heading: lengthToNext === 0 ? null : (Math.atan2(to.x - from.x, from.y - to.y) * 180 / Math.PI + 360) % 360,
    });
  }
  return { samples, spans, length, span: samples.length > 1 ? distance(samples[0], samples.at(-1)) : 0 };
}

function geometryFor(pack) {
  return {
    id: pack.id,
    title: pack.title,
    revision: pack.revision,
    bounds: { ...pack.bounds },
    places: pack.places.map(({ id, title, x, y }) => ({ id, title, x, y })),
    legs: pack.legs.map(({ id, title, from, to }) => ({ id, title, from, to })),
    stops: pack.stops.map(({ id, title, legId, center, radius }) => ({ id, title, legId, center: { ...center }, radius })),
  };
}

function subject(item) {
  return boundedText(item.id, "地图编号", 64);
}

function restoreGeometry(raw, exhibitId) {
  if (raw?.id !== exhibitId) throw new Error("测绘校验记录属于其他场馆。");
  const bounds = { width: raw.bounds?.width, height: raw.bounds?.height };
  if (!Object.values(bounds).every(value => Number.isFinite(value) && value >= 10 && value <= 1000)) {
    throw new Error("测量记录的地图范围无效。");
  }
  const identity = item => ({ id: subject(item), title: boundedText(item.title, "地图名称", 500) });
  const places = distinctBy(raw.places, subject, 250, "地点记录有误。")
    .map(item => ({ ...identity(item), ...coordinate(item, bounds) }));
  const legs = distinctBy(raw.legs, subject, 250, "路段记录有误。").map(item => {
    if (item.from === item.to || !places.some(place => place.id === item.from) || !places.some(place => place.id === item.to)) {
      throw new Error("历史路段引用的地点缺失。");
    }
    return { ...identity(item), from: item.from, to: item.to };
  });
  const stops = distinctBy(raw.stops, subject, 250, "讲解点记录有误。").map(item => {
    if (!legs.some(leg => leg.id === item.legId) || !Number.isFinite(item.radius) || item.radius < 1 || item.radius > 30) {
      throw new Error("讲解点的历史围栏无效。");
    }
    return { ...identity(item), legId: item.legId, center: coordinate(item.center, bounds), radius: item.radius };
  });
  return {
    id: exhibitId,
    title: boundedText(raw.title, "场馆", 500),
    revision: whole(raw.revision, "地图版本", 1, Number.MAX_SAFE_INTEGER),
    bounds,
    places,
    legs,
    stops,
  };
}

function restoreRow(row, exhibitId) {
  const geometry = restoreGeometry(row?.geometry, exhibitId);
  const track = surveyTrack(geometry, row.points);
  if (!track.samples.length) throw new Error("历史测绘缺少测点。");
  return {
    id: boundedText(row.id, "测绘编号", 100),
    title: boundedText(row.title, "测绘标题", 80),
    note: boundedText(row.note, "测绘备注", 600, { optional: true }),
    geometry,
    points: track.samples,
  };
}

export function restoreSurveyRegister(raw, exhibitId) {
  if (raw?.schema !== 1) throw new Error("无法识别此测绘登记格式。");
  if (exhibitId !== raw.exhibitId) throw new Error("测绘登记属于另一场馆。");
  const surveys = distinctBy(raw.surveys, item => item?.id, maxSurveys, "测绘登记数量或编号有误。");
  return { schema: 1, exhibitId, surveys: surveys.map(row => restoreRow(row, exhibitId)) };
}

export function recordSurvey(register, pack, details) {
  if (register.exhibitId !== pack.id) throw new Error("请选择本场馆的测绘登记。");
  if (register.surveys.length === maxSurveys) throw new Error("请先导出并移除一份旧测绘。");
  if (register.surveys.some(item => item.id === details.id)) throw new Error("测绘编号已使用。");
  const row = restoreRow({ ...details, geometry: geometryFor(pack) }, pack.id);
  return { ...register, surveys: [row, ...register.surveys] };
}

export function restoreSurveyPoints(row, pack) {
  if (row.geometry.id !== pack.id || row.points.some(point => !inMap(point, pack.bounds))) {
    throw new Error("历史测点超出当前地图，仍可查看原记录。");
  }
  return row.points.map(point => ({ ...point }));
}

export function compareSurveyPoint(row, current, sampleIndex) {
  const point = row.points[sampleIndex];
  if (!finitePoint(point) || !inMap(point, current.bounds) || row.geometry.id !== current.id) return null;
  const before = surveyPoint(row.geometry, point);
  const after = surveyPoint(current, point);
  const currentStops = new Map(after.stops.map(stop => [stop.id, stop]));
  const formerStops = new Map(before.stops.map(stop => [stop.id, stop]));
  const ids = new Set([...formerStops.keys(), ...currentStops.keys()]);
  return [...ids].map(id => {
    const original = formerStops.get(id);
    const live = currentStops.get(id);
    return {
      id,
      title: live?.title ?? original.title,
      before: original?.clearance ?? null,
      after: live?.clearance ?? null,
    };
  });
}

function fingerprint(row) {
  return JSON.stringify([row.title, row.note, row.geometry, row.points]);
}

export function importSurveyRegister(register, raw, makeId) {
  if (typeof raw !== "string" || raw.length > 2_500_000) throw new Error("测绘登记文件超出读取限额。");
  let decoded;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw new Error("测绘登记文件不是有效 JSON。");
  }
  const imported = restoreSurveyRegister(decoded, register.exhibitId);
  const prior = new Set(register.surveys.map(fingerprint));
  const ids = new Set(register.surveys.map(row => row.id));
  const fresh = [];
  let duplicate = 0;
  for (const row of imported.surveys) {
    const content = fingerprint(row);
    if (prior.has(content)) {
      duplicate++;
      continue;
    }
    let id = row.id;
    if (ids.has(id)) id = boundedText(makeId(), "替代测绘编号", 100);
    if (ids.has(id)) throw new Error("无法生成不冲突的测绘编号。");
    ids.add(id);
    prior.add(content);
    fresh.push({ ...row, id });
  }
  if (fresh.length + register.surveys.length > maxSurveys) {
    throw new Error("导入后会超过本机 40 条测绘上限，原记录已保留。");
  }
  return {
    register: { ...register, surveys: [...fresh, ...register.surveys] },
    count: fresh.length,
    duplicate,
  };
}

function spreadsheetCell(value) {
  const text = String(value ?? "");
  const literal = typeof value === "string" && /^[\s]*[=+\-@\t\r\n]/u.test(text) ? "'" + text : text;
  return '"' + literal.replaceAll('"', '""') + '"';
}

export function surveyCsv(record) {
  const { geometry } = record;
  const track = surveyTrack(geometry, record.points);
  const rows = [["场馆", "地图发布", "记录名", "点序号", "X", "Y", "累计距离", "最近路段",
    "最近路段偏距", "最近围栏边界距离"]];
  for (const [index, point] of track.samples.entries()) {
    const sample = surveyPoint(geometry, point);
    rows.push([
      geometry.title, geometry.revision, record.title, index + 1, point.x, point.y,
      track.spans[index - 1]?.cumulative ?? 0,
      sample.measurements[0]?.title, sample.measurements[0]?.offset, sample.stops[0]?.clearance,
    ]);
  }
  return "\ufeff" + rows.map(row => row.map(spreadsheetCell).join(",")).join("\r\n") + "\r\n";
}
