import { departingDirection, directionKey as packDirectionKey, endpoint, parseDirectionKey as packParseDirectionKey } from "./pack.mjs";

// 栈桥单向通行规则。
//
// 图上每条路段 leg 是无向的，一次有向行进用来路编号 `legId:direction` 表示：
//   direction = 1  -> leg.from 驶向 leg.to（正向）
//   direction = -1 -> leg.to 驶向 leg.from（反向）
// 编排里的岔口目录本来就按 `(legId, direction)` 记录“游客到达亭子时的来路”，
// 禁行引用沿用同一套编号：blocked 中列出的有向来路在当前活动时段禁止通行。
// 规则是现场运行状态，可随活动频繁换向；展览包内的 directions 只是随包携带的
// 禁行引用，导入时要对照现场原稿逐条核对，不直接覆盖现场状态。

export { packDirectionKey as directionKey, packParseDirectionKey as parseDirectionKey };

const MAX_REASON = 200;

function legIndex(pack) {
  return new Map((pack.legs ?? []).map(leg => [leg.id, leg]));
}

function placeTitle(pack, placeId) {
  return pack.places.find(place => place.id === placeId)?.title ?? placeId;
}

// 把任意形态的一条禁行引用归一化为 { ok, ref, key, ... }。
// 接受："anchor:-1"、{ legId:"anchor", direction:-1 }、{ key:"anchor:-1" }。
export function normalizeDirectionReference(raw) {
  if (typeof raw === "string") {
    const parsed = packParseDirectionKey(raw);
    if (!parsed) {
      return { ok: false, code: "bad-key", key: raw, raw,
        message: `禁行引用「${raw}」不是有效的来路编号，应为“路段编号:1”或“路段编号:-1”` };
    }
    return { ok: true, key: packDirectionKey(parsed.legId, parsed.direction),
      ref: { legId: parsed.legId, direction: parsed.direction } };
  }
  if (raw && typeof raw === "object") {
    if (typeof raw.key === "string") return normalizeDirectionReference(raw.key);
    const legId = raw.legId;
    const direction = raw.direction;
    if (typeof legId !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(legId) ||
        direction !== 1 && direction !== -1) {
      const key = typeof legId === "string" && legId ? `${legId}:${direction ?? "?"}` : String(raw?.legId ?? raw);
      return { ok: false, code: "bad-reference", key, raw,
        message: `禁行引用「${key}」缺少有效路段编号或方向（方向只允许 1 或 -1）` };
    }
    const ref = { legId, direction };
    if (typeof raw.reason === "string" && raw.reason.trim()) ref.reason = raw.reason.trim().slice(0, MAX_REASON);
    return { ok: true, key: packDirectionKey(legId, direction), ref };
  }
  return { ok: false, code: "bad-reference", key: String(raw), raw, message: "禁行引用必须是来路编号或包含 legId、direction 的对象" };
}

function referenceList(input) {
  if (input == null) return [];
  if (Array.isArray(input)) return input;
  if (typeof input === "string") return [input];
  if (typeof input === "object") {
    if (Array.isArray(input.blocked)) return input.blocked;
    if (Array.isArray(input.directions)) return input.directions;
    if (Array.isArray(input.closures)) return input.closures;
    if (Array.isArray(input.references)) return input.references;
  }
  return [];
}

// 对照某个展览包的图解析一组禁行引用：
// 有效引用去重后进入 state.blocked；无法解析的（编号格式错、路段不存在）进入 issues。
// 不抛异常——导入带问题引用的展览包时，编排员要能看到是哪条来路出了问题。
export function resolveDirectionState(pack, input = []) {
  const legs = legIndex(pack);
  const blocked = [];
  const seen = new Set();
  const issues = [];
  for (const raw of referenceList(input)) {
    const normalized = normalizeDirectionReference(raw);
    if (!normalized.ok) {
      issues.push({ code: normalized.code, key: normalized.key, raw, message: normalized.message });
      continue;
    }
    const { legId, direction } = normalized.ref;
    const key = normalized.key;
    if (!legs.has(legId)) {
      issues.push({ code: "unknown-leg", key, legId, direction, raw,
        message: `禁行引用指向原稿中不存在的路段「${legId}」（来路 ${key}），请核对展览包版本` });
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    blocked.push(normalized.ref.reason ? { ...normalized.ref } : { legId, direction });
  }
  return { schema: 1, exhibitId: pack.id, blocked, issues };
}

export function isDirectionBlocked(state, legId, direction) {
  return !!state && Array.isArray(state.blocked) &&
    state.blocked.some(ref => ref.legId === legId && ref.direction === direction);
}

export function keyIsBlocked(state, key) {
  const parsed = packParseDirectionKey(key);
  return !!parsed && isDirectionBlocked(state, parsed.legId, parsed.direction);
}

// 一条路段当前的通行模式（按“允许方向”命名，与 withLegMode 的模式值一致）：
//   both    两个方向都可走（默认）
//   forward 只允许正向 1（禁反向 -1）
//   reverse 只允许反向 -1（禁正向 1）
//   closed  两个方向都被禁行
export function legMode(state, legId) {
  const blockForward = isDirectionBlocked(state, legId, 1);
  const blockReverse = isDirectionBlocked(state, legId, -1);
  if (!blockForward && !blockReverse) return "both";
  if (blockForward && !blockReverse) return "reverse";
  if (!blockForward && blockReverse) return "forward";
  return "closed";
}

const MODE_BLOCKED_DIRECTION = { both: [], forward: [-1], reverse: [1], closed: [1, -1] };

// 返回把某条路段设为指定模式后的新 blocked 数组；只动这一条路段，
// 其他栈桥的禁行引用原样保留（一个出口受限不能关掉无关入口）。
export function withLegMode(blocked, legId, mode) {
  if (!Object.hasOwn(MODE_BLOCKED_DIRECTION, mode)) throw new Error("未知的通行方向模式");
  const keep = (Array.isArray(blocked) ? blocked : [])
    .filter(ref => ref.legId !== legId)
    .map(ref => ({ ...ref }));
  for (const direction of MODE_BLOCKED_DIRECTION[mode]) keep.push({ legId, direction });
  return keep;
}

function directionWord(direction) {
  return direction === 1 ? "正向（from→to）" : "反向（to→from）";
}

// 编排报告：哪些入口的起步来路直接落在禁行方向上。
// 被点名的只是受影响入口；同一路段的反方向（或经亭子岔口转入的同路段另一方向）仍可走。
export function entryDirectionReport(pack, state) {
  const legs = legIndex(pack);
  const affected = [];
  const available = [];
  for (const entry of pack.entries) {
    const leg = legs.get(entry.legId);
    const key = packDirectionKey(entry.legId, entry.direction);
    const blocked = isDirectionBlocked(state, entry.legId, entry.direction);
    if (!leg) {
      const row = {
        entryId: entry.id, entry: { ...entry }, key, legId: entry.legId, legTitle: entry.legId,
        direction: entry.direction, directionLabel: entry.direction === 1 ? "正向" : "反向",
        startPlace: entry.legId, endPlace: entry.legId, blocked,
        message: `入口「${entry.title}」引用的路段「${entry.legId}」不在原稿地图中`,
      };
      (blocked ? affected : available).push(row);
      continue;
    }
    const startPlaceId = endpoint(leg, entry.direction, false);
    const endPlaceId = endpoint(leg, entry.direction, true);
    const row = {
      entryId: entry.id,
      entry: { ...entry },
      key,
      legId: entry.legId,
      legTitle: leg?.title ?? entry.legId,
      direction: entry.direction,
      directionLabel: entry.direction === 1 ? "正向" : "反向",
      startPlace: placeTitle(pack, startPlaceId),
      endPlace: placeTitle(pack, endPlaceId),
      blocked,
      message: blocked
        ? `入口「${entry.title}」直接进入禁行方向 ${key}（${leg?.title ?? entry.legId} · ${entry.direction === 1 ? "正向" : "反向"}，从 ${placeTitle(pack, startPlaceId)} 驶向 ${placeTitle(pack, endPlaceId)}）`
        : "",
    };
    (blocked ? affected : available).push(row);
  }
  return { affected, available };
}

// 游客从某条来路到达亭子（岔口）时，针对这条来路计算“当时能走的出口”。
// 岔口候选来自包内 branches 中按 (legId, direction) 登记的选项；
// 每个目标路段从亭子出发的方向由几何连接决定，再用当前禁行状态过滤。
export function approachPlan(pack, legId, direction, state) {
  const leg = pack.legs.find(item => item.id === legId);
  if (!leg || direction !== 1 && direction !== -1) {
    throw new Error("缺少有效的岔口来路");
  }
  const junction = endpoint(leg, direction);
  const branch = pack.branches.find(item => item.legId === legId && item.direction === direction) ?? null;
  const exits = (branch?.options ?? []).map(nextId => {
    const nextLeg = pack.legs.find(item => item.id === nextId);
    // 版本漂移时岔口目标可能已不在原稿图上：报告层不崩，按缺失出口单列。
    if (!nextLeg) {
      return { legId: nextId, leg: null, title: nextId, direction: null,
        directionLabel: "", key: nextId, blocked: false, missing: true };
    }
    const departDirection = departingDirection(nextLeg, junction);
    const key = packDirectionKey(nextId, departDirection);
    const blocked = isDirectionBlocked(state, nextId, departDirection);
    return {
      legId: nextId,
      leg: nextLeg,
      title: nextLeg?.title ?? nextId,
      direction: departDirection,
      directionLabel: departDirection === 1 ? "正向" : "反向",
      key,
      blocked,
    };
  });
  return {
    key: packDirectionKey(legId, direction),
    junction,
    junctionTitle: placeTitle(pack, junction),
    branch,
    exits,
    open: exits.filter(row => !row.blocked && !row.missing),
    blocked: exits.filter(row => row.blocked),
    missing: exits.filter(row => row.missing),
  };
}

// 供 Session.options() 使用：返回当前来路下可走出口对应的路段对象（保持岔口登记顺序）。
export function availableExitLegs(pack, legId, direction, state) {
  return approachPlan(pack, legId, direction, state).open.map(row => row.leg);
}

// 编排员视角的完整核对报告：引用解析问题、受影响入口、各来路被收窄的出口。
export function inspectDirectionReferences(pack, references) {
  const state = resolveDirectionState(pack, references);
  const entries = entryDirectionReport(pack, state);
  const affectedApproaches = [];
  for (const branch of pack.branches) {
    const plan = approachPlan(pack, branch.legId, branch.direction, state);
    if (plan.blocked.length > 0) {
      affectedApproaches.push({
        key: plan.key,
        junctionTitle: plan.junctionTitle,
        blockedExits: plan.blocked.map(row => ({ key: row.key, title: row.title })),
        openExits: plan.open.map(row => ({ key: row.key, title: row.title })),
      });
    }
  }
  return {
    state,
    issues: state.issues,
    validReferences: state.blocked,
    affectedEntries: entries.affected,
    availableEntries: entries.available,
    affectedApproaches,
    summary: {
      references: referenceList(references).length,
      valid: state.blocked.length,
      invalid: state.issues.length,
      affectedEntries: entries.affected.length,
      affectedApproaches: affectedApproaches.length,
    },
  };
}

// 导入带禁行引用的展览包时的现场核对：
// livePack 是现场仍在使用的原稿（本地同场馆当前包 / 当前会话包），
// imported 是读入的展览包（或直接是引用数组）。
// 现场图与现行状态不被外来引用替换；引用逐条对照原稿解析，
// 解析不了的来路进入 report.issues，编排员据此定位“是哪条来路出了问题”。
export function reviewImportedDirections(livePack, imported) {
  const importedPack = imported && typeof imported === "object" && !Array.isArray(imported) ? imported : null;
  const references = importedPack ? (importedPack.directions ?? importedPack.blocked ?? importedPack.closures ?? []) : imported;
  const report = inspectDirectionReferences(livePack, references);
  return {
    livePack,
    importedExhibitId: importedPack?.id ?? null,
    importedRevision: importedPack?.revision ?? null,
    references: Array.isArray(references) ? references : [],
    report,
    issues: report.issues,
    affectedEntries: report.affectedEntries,
  };
}

// 面向界面的一行式摘要（测试与 UI 都可复用）。
export function describeDirectionReport(report) {
  const parts = [];
  parts.push(`禁行引用 ${report.summary.valid} 条有效`);
  if (report.summary.invalid) parts.push(`${report.summary.invalid} 条来路无法解析`);
  if (report.summary.affectedEntries) parts.push(`影响 ${report.summary.affectedEntries} 个入口`);
  if (report.summary.affectedApproaches) parts.push(`收窄 ${report.summary.affectedApproaches} 条来路的出口`);
  return parts.join("，");
}

// 可选的面向对象封装，便于以“规则集”方式在别处持有和传递。
export class DirectionRules {
  constructor(pack, input = []) {
    this.packId = pack.id;
    const resolved = resolveDirectionState(pack, input);
    this.blocked = resolved.blocked;
    this.issues = resolved.issues;
  }

  get state() {
    return { schema: 1, exhibitId: this.packId, blocked: this.blocked };
  }

  isBlocked(legId, direction) {
    return isDirectionBlocked(this.state, legId, direction);
  }

  mode(legId) {
    return legMode(this.state, legId);
  }

  withLegMode(legId, mode) {
    const next = new DirectionRules({ id: this.packId }, []);
    next.blocked = withLegMode(this.blocked, legId, mode);
    next.issues = [];
    return next;
  }

  entryReport(pack) {
    return entryDirectionReport(pack, this.state);
  }

  approach(pack, legId, direction) {
    return approachPlan(pack, legId, direction, this.state);
  }

  inspect(pack) {
    return inspectDirectionReferences(pack, this.blocked);
  }
}

// 常见命名别名，方便按不同习惯引用同一套规则。
export const planDirectionReport = inspectDirectionReferences;
export const buildDirectionReport = inspectDirectionReferences;
export const planEntries = entryDirectionReport;
export const findAffectedEntries = entryDirectionReport;
export const exitsForApproach = approachPlan;
export const visibleExitLegs = availableExitLegs;
export const reconcileImportedDirections = reviewImportedDirections;
export const importDirectionReferences = reviewImportedDirections;
export const normalizeRules = resolveDirectionState;
