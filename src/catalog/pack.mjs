import { distance, inMap, projectSegment } from "../site/geometry.mjs";
import { resolveTrack } from "../walk/media.mjs";

const cue = (caption, duration, tone) => ({ caption, duration, tone });
const bilingual = (zh, en, duration, tone) => ({
  "zh-CN": cue(zh, duration, tone),
  en: cue(en, duration + 4, tone + 65),
});
const place = (id, title, x, y) => ({ id, title, x, y });
const leg = (id, title, from, to) => ({ id, title, from, to });

const pier = {
  schema: 1,
  id: "tidal-pier",
  title: "潮汐码头",
  revision: 1,
  primary: "zh-CN",
  languages: ["zh-CN", "en"],
  bounds: { width: 100, height: 65 },
  layers: [
    { id: "visitor", title: "访客地图", land: "#e6eee2", grid: "#cadacb", ink: "#376b59" },
    { id: "survey", title: "测绘底图", land: "#dae8ee", grid: "#b1ced9", ink: "#345f78" },
  ],
  places: [
    place("gate", "潮门", 9, 32), place("junction", "分潮亭", 48, 32),
    place("east", "锚链台", 88, 23), place("west", "芦苇台", 88, 44),
    place("archive", "潮汐资料室", 59, 51),
  ],
  legs: [
    leg("arrival", "进场栈桥", "gate", "junction"),
    leg("anchor", "锚链支线", "junction", "east"),
    leg("reed", "芦苇支线", "junction", "west"),
    leg("archive-walk", "资料室连廊", "west", "archive"),
  ],
  entries: [
    { id: "front", title: "潮门 · 正向", legId: "arrival", direction: 1 },
    { id: "reverse", title: "锚链台 · 反向", legId: "anchor", direction: -1 },
  ],
  // 随包携带的禁行引用（有向来路编号）；内置基线全部双向可走，
  // 活动期间的临时换向由现场 Session 的通行状态持有。
  directions: [],
  branches: [
    { legId: "arrival", direction: 1, options: ["anchor", "reed"] },
    { legId: "anchor", direction: -1, options: ["arrival", "reed"] },
    { legId: "reed", direction: 1, options: ["archive-walk"] },
  ],
  stops: [
    { id: "waterline", legId: "arrival", title: "水位尺", center: { x: 28, y: 32 }, radius: 5,
      tracks: bilingual("靠近水位尺，观察不同潮位留下的颜色。", "Look for the colors left by different tide levels.", 18, 370) },
    { id: "chain-rivet", legId: "anchor", title: "共享地标 · 铆钉", center: { x: 60, y: 34 }, radius: 8,
      tracks: bilingual("从锚链侧看，铆钉用来固定索具。", "From the chain path the rivets once secured the rigging.", 23, 440) },
    { id: "reed-rivet", legId: "reed", title: "共享地标 · 铆钉", center: { x: 60, y: 34 }, radius: 8,
      tracks: bilingual("芦苇侧这排铆钉标出了旧堤边界。", "The same rivets mark the former embankment on this side.", 21, 520) },
    { id: "specimen", legId: "archive-walk", title: "潮泥样本", center: { x: 73, y: 48 }, radius: 6,
      tracks: { "zh-CN": cue("请看桌上的三层潮泥样本。", 16, 610) } },
  ],
};

const glasshouse = {
  ...pier,
  id: "glasshouse",
  title: "回声温室",
  layers: [{ id: "visitor", title: "温室地图", land: "#efe9db", grid: "#ded1b4", ink: "#88673c" }],
  places: [place("gate", "暖房门", 11, 31), place("junction", "种子屋", 67, 31)],
  legs: [leg("arrival", "种子步道", "gate", "junction")],
  entries: [{ id: "front", title: "暖房门 · 正向", legId: "arrival", direction: 1 }],
  directions: [],
  branches: [],
  stops: [{ id: "waterline", legId: "arrival", title: "种子架", center: { x: 34, y: 31 }, radius: 7,
    tracks: bilingual("架上是供辨识的合成种子模型。", "The shelf contains models for identifying seeds.", 13, 330) }],
};

export const builtinPacks = new Map([pier, glasshouse].map(pack => [pack.id, pack]));

const validId = value => typeof value === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(value);
const label = value => typeof value === "string" && value.trim() && value.length <= 500;
const color = value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const direction = value => value === 1 || value === -1;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function indexed(list, title) {
  if (!Array.isArray(list) || list.length === 0) throw new Error(title + "不能为空");
  const entries = new Map();
  for (const row of list) {
    if (!row || !validId(row.id) || !label(row.title) || entries.has(row.id)) throw new Error(title + "名称或编号无效");
    entries.set(row.id, row);
  }
  return entries;
}

export function endpoint(leg, forward, destination = true) {
  return (forward === 1) === destination ? leg.to : leg.from;
}

export function departingDirection(leg, placeId) {
  if (leg.from === placeId) return 1;
  if (leg.to === placeId) return -1;
  throw new Error("路段与此岔口不相连");
}

// 有向来路编号：与岔口目录使用的 `(legId, direction)` 同一套约定，
// 也是禁行引用（展览包 directions）和现场通行管制的引用键。
export function directionKey(legId, direction) {
  return `${legId}:${direction}`;
}

export function parseDirectionKey(key) {
  if (typeof key !== "string") return null;
  const match = /^([a-z][a-z0-9-]{0,63}):(1|-1)$/.exec(key);
  return match ? { legId: match[1], direction: Number(match[2]) } : null;
}

// 禁行引用只做容器与基本形状校验；引用能否在图上解析由 directions 模块
// 出核对报告（导入带问题引用的包时不应直接拒绝整个展览包）。
function directionReferenceShape(ref) {
  if (typeof ref === "string") return /^[a-z][a-z0-9-]{0,63}:(1|-1)$/.test(ref);
  if (!ref || typeof ref !== "object") return false;
  if (typeof ref.key === "string") return /^[a-z][a-z0-9-]{0,63}:(1|-1)$/.test(ref.key);
  return validId(ref.legId) && direction(ref.direction);
}

export function validatePack(pack) {
  if (!pack || pack.schema !== 1 || !validId(pack.id) || !label(pack.title) ||
      !Number.isSafeInteger(pack.revision) || pack.revision < 1) throw new Error("展览包身份或版本无效");
  const bounds = pack.bounds;
  if (!bounds || ![bounds.width, bounds.height].every(value => Number.isFinite(value) && value >= 10 && value <= 1000)) {
    throw new Error("地图尺寸无效");
  }
  const languages = pack.languages;
  if (!Array.isArray(languages) || new Set(languages).size !== languages.length ||
      !languages.every(value => typeof value === "string" && /^[a-z]{2}(?:-[A-Z]{2})?$/.test(value)) ||
      !languages.includes(pack.primary)) throw new Error("语言目录无效");

  const layers = indexed(pack.layers, "地图层");
  const places = indexed(pack.places, "地点");
  const legs = indexed(pack.legs, "路段");
  const entries = indexed(pack.entries, "入口");
  const stops = indexed(pack.stops, "讲解点");

  for (const layer of layers.values()) {
    if (![layer.land, layer.grid, layer.ink].every(color)) throw new Error("地图颜色无效");
  }
  for (const point of places.values()) {
    if (!inMap(point, bounds)) throw new Error("地点超出地图");
  }
  for (const segment of legs.values()) {
    const start = places.get(segment.from);
    const end = places.get(segment.to);
    if (!start || !end || distance(start, end) < 7) throw new Error("路段端点无效或过近");
  }
  for (const entry of entries.values()) {
    if (!legs.has(entry.legId) || !direction(entry.direction)) throw new Error("入口缺少有效路段或方向");
  }
  if (own(pack, "directions")) {
    if (!Array.isArray(pack.directions) || !pack.directions.every(directionReferenceShape)) {
      throw new Error("禁行引用目录格式无效");
    }
  }
  const branchKeys = new Set();
  if (!Array.isArray(pack.branches)) throw new Error("缺少岔口目录");
  for (const branch of pack.branches) {
    const key = branch?.legId + ":" + branch?.direction;
    if (!branch || !legs.has(branch.legId) || !direction(branch.direction) || branchKeys.has(key) ||
        !Array.isArray(branch.options) || branch.options.length === 0 ||
        new Set(branch.options).size !== branch.options.length) throw new Error("岔口配置无效");
    branchKeys.add(key);
    const junction = endpoint(legs.get(branch.legId), branch.direction);
    for (const next of branch.options) {
      if (next === branch.legId || !legs.has(next)) throw new Error("岔口目标无效");
      departingDirection(legs.get(next), junction);
    }
  }
  for (const stop of stops.values()) {
    if (!legs.has(stop.legId) || !inMap(stop.center, bounds) ||
        !Number.isFinite(stop.radius) || stop.radius < 1 || stop.radius > 30) throw new Error("讲解点超界或缺少路段");
    const segment = legs.get(stop.legId);
    if (projectSegment(stop.center, places.get(segment.from), places.get(segment.to)).distance > stop.radius) {
      throw new Error("讲解围栏没有覆盖所属路段");
    }
    if (!stop.tracks || Array.isArray(stop.tracks) || !own(stop.tracks, pack.primary) ||
        !resolveTrack(stop, pack.primary, pack.primary)) throw new Error("讲解点缺少主语言");
    for (const [language, track] of Object.entries(stop.tracks)) {
      if (!languages.includes(language) || !track || !label(track.caption) ||
          !Number.isFinite(track.duration) || track.duration < 1 || track.duration > 240 ||
          !Number.isFinite(track.tone) || track.tone < 100 || track.tone > 1800) throw new Error("讲解轨无效");
    }
  }

  const pending = Array.from(entries.values());
  const reached = new Set();
  const reachableLegs = new Set();
  for (let cursor = 0; cursor < pending.length; cursor++) {
    const current = pending[cursor];
    const key = current.legId + ":" + current.direction;
    if (reached.has(key)) continue;
    reached.add(key);
    reachableLegs.add(current.legId);
    const exit = endpoint(legs.get(current.legId), current.direction);
    const branch = pack.branches.find(item => item.legId === current.legId && item.direction === current.direction);
    for (const legId of branch?.options ?? []) {
      pending.push({legId, direction: departingDirection(legs.get(legId), exit)});
    }
  }
  if (reachableLegs.size !== legs.size) throw new Error("存在无法从入口走到的路段");
  return pack;
}

export function makeLayer(pack, layerId) {
  const layer = pack.layers.find(item => item.id === layerId);
  if (!layer) throw new Error("找不到该地图层");
  return layer;
}

export function parsePack(raw) {
  if (typeof raw !== "string" || raw.length > 500_000) throw new Error("展览包过大");
  return validatePack(JSON.parse(raw));
}

export function serializePack(pack) {
  return JSON.stringify(validatePack(pack), null, 2);
}

// 栈桥单向通行 / 禁行引用规则层（实现见 directions.mjs），
// 从包模型入口一并导出，编排、走览与会话都按同一套来路编号工作。
export {
  normalizeDirectionReference,
  resolveDirectionState,
  isDirectionBlocked,
  keyIsBlocked,
  legMode,
  withLegMode,
  entryDirectionReport,
  approachPlan,
  availableExitLegs,
  inspectDirectionReferences,
  reviewImportedDirections,
  describeDirectionReport,
  DirectionRules,
  planDirectionReport,
  buildDirectionReport,
  planEntries,
  findAffectedEntries,
  exitsForApproach,
  visibleExitLegs,
  reconcileImportedDirections,
  importDirectionReferences,
  normalizeRules,
} from "./directions.mjs";
