import test from "node:test";
import assert from "node:assert/strict";
import { builtinPacks, parsePack } from "../src/catalog/pack.mjs";
import { writeState, readState } from "../src/walk/journal.mjs";
import {
  directionKey,
  legMode,
  reviewImportedDirections,
  resolveDirectionState,
  withLegMode,
  DirectionRules,
} from "../src/catalog/directions.mjs";
import { DraftEditor } from "../src/catalog/editor.mjs";
import { Session } from "../src/walk/session.mjs";

const pack = () => structuredClone(builtinPacks.get("tidal-pier"));
const makeSession = (p = pack(), directions = null) =>
  new Session(p, { makeId: () => "walk-direction", directions });

// 让走览从指定入口到达分潮亭 (48,32)，返回会话。
function arrivePavilion(session, entryId) {
  session.start(entryId);
  const result = session.move({ x: 48, y: 32, accuracy: 2 }, "gps");
  assert.equal(result.accepted, true);
  assert.equal(session.cursor.status, "branch");
  return session;
}

test("禁行入口被编排点名，同一路段仍可从反方向进入", () => {
  const p = pack();
  const state = resolveDirectionState(p, [{ legId: "anchor", direction: -1 }]);
  const report = requireEntryReport(p, state);

  // 「锚链台 · 反向」入口的起步来路正是 anchor:-1，应被指出为受影响入口。
  assert.deepEqual(report.affected.map(row => row.entryId), ["reverse"]);
  assert.equal(report.affected[0].key, "anchor:-1");
  assert.match(report.affected[0].message, /禁行/);
  // 潮门正向入口（arrival:1）不受影响。
  assert.deepEqual(report.available.map(row => row.entryId), ["front"]);

  // 走览侧：直接开始禁行入口会被拒绝并给出中文原因。
  const blocked = makeSession(p, [{ legId: "anchor", direction: -1 }]);
  assert.throws(() => blocked.start("reverse"), /禁行.*anchor:-1|anchor:-1.*禁行/);
  assert.doesNotThrow(() => blocked.start("front"));

  // 同一条锚链栈桥的反方向 anchor:1（分潮亭→锚链台）仍开放：
  // 从潮门进来的游客在亭子里仍能选到锚链支线。
  const atPavilion = arrivePavilion(makeSession(p, [{ legId: "anchor", direction: -1 }]), "front");
  assert.deepEqual(atPavilion.options().map(leg => leg.id), ["anchor", "reed"]);
  const anchorExit = atPavilion.exitPlan("arrival", 1).exits.find(row => row.legId === "anchor");
  assert.equal(anchorExit.key, "anchor:1");
  assert.equal(anchorExit.blocked, false);
});

test("不同来路到同一亭子各自看到当时能走的出口，旧走览重开按现行规则", () => {
  const p = pack();
  // 活动期间进场栈桥的反向（亭子→潮门）禁行：这是 anchor:-1 来路在亭子里的一个出口。
  const rules = [{ legId: "arrival", direction: -1 }];

  // 来路一：潮门正向 arrival:1 到达分潮亭，候选 anchor/reed 都不走 arrival:-1。
  const fromGate = arrivePavilion(makeSession(p, rules), "front");
  assert.deepEqual(fromGate.options().map(leg => leg.id), ["anchor", "reed"]);

  // 来路二：锚链台反向 anchor:-1 到达同一亭子，岔口候选 arrival/reed；
  // 其中 arrival 的出发方向正是 arrival:-1，被当前规则收窄掉。
  const fromChain = arrivePavilion(makeSession(p, rules), "reverse");
  assert.deepEqual(fromChain.options().map(leg => leg.id), ["reed"]);
  const plan = fromChain.exitPlan("anchor", -1);
  assert.deepEqual(plan.blocked.map(row => row.key), ["arrival:-1"]);
  assert.deepEqual(plan.open.map(row => row.key), ["reed:1"]);

  // 活动中同一条栈桥换向：reed:1 改为禁行后，这条来路的出口立刻换成 arrival。
  fromChain.setDirections([{ legId: "reed", direction: 1 }]);
  assert.deepEqual(fromChain.options().map(leg => leg.id), ["arrival"]);

  // 旧走览停在亭子（branch 游标）时保存；重开的新会话按“当时的现行规则”重算出口，
  // 而不是沿用保存时的过滤结果。
  const saved = fromChain.snapshot();
  const reopenedChanged = makeSession(p, [{ legId: "reed", direction: 1 }]);
  reopenedChanged.restore(saved);
  assert.equal(reopenedChanged.cursor.status, "branch");
  assert.deepEqual(reopenedChanged.options().map(leg => leg.id), ["arrival"]);

  const reopenedSame = makeSession(p, [{ legId: "arrival", direction: -1 }]);
  reopenedSame.restore(saved);
  assert.deepEqual(reopenedSame.options().map(leg => leg.id), ["reed"]);

  // 所有出口都受限：恢复后不再停留在可选择的分岔状态。
  const sealed = makeSession(p, [{ legId: "arrival", direction: -1 }, { legId: "reed", direction: 1 }]);
  sealed.restore(saved);
  assert.equal(sealed.cursor.status, "finished");
  assert.deepEqual(sealed.options(), []);
});

test("导入带禁行引用的展览包：现场仍用原稿，报告点名出问题的来路", () => {
  const original = pack(); // 现场原稿 v1
  const imported = pack();
  imported.revision = 2;
  imported.directions = [
    { legId: "anchor", direction: -1, reason: "活动期间锚链台单向入场" },
    { legId: "old-trestle", direction: 1 },   // 原稿图里没有的路段引用
    { key: "reed:-1" },                        // 合法的来路编号
  ];

  const result = reviewImportedDirections(original, imported);
  assert.equal(result.livePack, original); // 现场仍使用原稿对象，不被导入包替换
  assert.equal(result.importedExhibitId, "tidal-pier");
  assert.deepEqual(result.report.issues.map(issue => issue.key), ["old-trestle:1"]);
  assert.match(result.report.issues[0].message, /old-trestle/);
  assert.match(result.report.issues[0].message, /来路/);
  assert.equal(result.report.summary.valid, 2);
  assert.equal(result.report.summary.invalid, 1);
  // 有效引用对照原稿仍能指出受影响入口：anchor:-1 -> reverse。
  assert.deepEqual(result.report.affectedEntries.map(row => row.entryId), ["reverse"]);

  // 导入包本身可以解析（问题引用走报告而不是让整个包导入失败）。
  const reparsed = parsePack(JSON.stringify(imported));
  assert.equal(reparsed.revision, 2);
  assert.equal(reparsed.directions.length, 3);

  // 版本漂移场景：导入包引用了现场原稿已不存在的连廊来路，报告必须点名该键。
  const trimmed = pack();
  trimmed.legs = trimmed.legs.filter(leg => leg.id !== "archive-walk");
  const drifted = pack();
  drifted.directions = [{ legId: "archive-walk", direction: 1 }];
  const drift = reviewImportedDirections(trimmed, drifted);
  assert.deepEqual(drift.issues.map(issue => issue.key), ["archive-walk:1"]);
});

test("一个出口受限不会关掉无关入口，换向只影响目标路段", () => {
  const p = pack();
  // 只限制亭子里的一个出口方向 arrival:-1：没有任何入口的起步键等于它。
  const state = resolveDirectionState(p, [{ legId: "arrival", direction: -1 }]);
  const entries = requireEntryReport(p, state);
  assert.deepEqual(entries.affected.map(row => row.entryId), []);
  assert.deepEqual(entries.available.map(row => row.entryId).sort(), ["front", "reverse"]);

  const session = makeSession(p, [{ legId: "arrival", direction: -1 }]);
  assert.doesNotThrow(() => session.start("front"));
  assert.doesNotThrow(() => session.start("reverse")); // anchor:-1 与该出口无关

  // 单条栈桥换向的纯函数只增删目标路段的引用。
  let blocked = [];
  blocked = withLegMode(blocked, "anchor", "forward"); // 仅正向 => 禁 anchor:-1
  assert.deepEqual(blocked, [{ legId: "anchor", direction: -1 }]);
  blocked = withLegMode(blocked, "reed", "reverse");  // 仅反向 => 禁 reed:1，保留 anchor
  assert.deepEqual(blocked, [{ legId: "anchor", direction: -1 }, { legId: "reed", direction: 1 }]);
  assert.equal(legMode({ blocked }, "anchor"), "forward");
  assert.equal(legMode({ blocked }, "reed"), "reverse");
  blocked = withLegMode(blocked, "anchor", "both");
  assert.deepEqual(blocked, [{ legId: "reed", direction: 1 }]);

  // Session 的运行时换向同样隔离：切 reed 不影响两个入口的可用性。
  const live = makeSession(p, []);
  const report = live.setLegMode("reed", "reverse");
  assert.deepEqual(report.affectedEntries.map(row => row.entryId), []);
  assert.doesNotThrow(() => live.start("front"));
  const other = makeSession(p, live.directions.blocked);
  assert.doesNotThrow(() => other.start("reverse"));
});

test("编排草稿维护禁行引用并随发布包往返，存储按场馆保存现场规则", () => {
  const p = pack();
  const editor = new DraftEditor(p);
  const resolved = editor.setDirectionReferences([
    { legId: "anchor", direction: -1 },
    { legId: "ghost-pier", direction: 1 },
  ]);
  assert.equal(resolved.issues.length, 1);
  assert.deepEqual(editor.directionKeys(), ["anchor:-1"]);
  assert.ok(editor.draft.directions.every(ref => ref.legId !== "ghost-pier"));

  const session = makeSession(p);
  editor.publish(session.pack, next => session.replacePack(next));
  assert.equal(session.pack.revision, 2);
  assert.deepEqual(session.pack.directions, [{ legId: "anchor", direction: -1 }]);
  // 发布包导出再解析，禁行引用保留。
  const roundTrip = parsePack(JSON.stringify(session.pack));
  assert.deepEqual(roundTrip.directions, [{ legId: "anchor", direction: -1 }]);

  // 新现场用包内引用初始化走览规则：受影响入口被拦截，反方向可达。
  const onsite = new Session(roundTrip, { makeId: () => "walk-onsite", directions: roundTrip.directions });
  assert.throws(() => onsite.start("reverse"), /禁行/);
  assert.doesNotThrow(() => onsite.start("front"));

  // 工作区存储契约容纳 directions 目录。
  const backing = new Map();
  const storage = { setItem: (key, value) => backing.set(key, value), getItem: key => backing.get(key) ?? null };
  const state = {
    schema: 1, active: "tidal-pier", packs: {}, sessions: {},
    directions: { "tidal-pier": { schema: 1, exhibitId: "tidal-pier", blocked: [{ legId: "reed", direction: 1 }] } },
  };
  assert.equal(writeState(storage, state), true);
  const restoredDirections = readState(storage).directions["tidal-pier"];
  assert.deepEqual(restoredDirections.blocked, [{ legId: "reed", direction: 1 }]);
  assert.equal(directionKey(restoredDirections.blocked[0].legId, restoredDirections.blocked[0].direction), "reed:1");

  // DirectionRules 封装与纯函数行为一致。
  const rules = new DirectionRules(p, [{ legId: "anchor", direction: -1 }]);
  assert.equal(rules.isBlocked("anchor", -1), true);
  assert.equal(rules.isBlocked("anchor", 1), false);
  assert.deepEqual(rules.inspect(p).affectedEntries.map(row => row.entryId), ["reverse"]);
});

function requireEntryReport(p, state) {
  // 通过 Session 的报告入口走一遍，保证两条 API 面一致。
  const session = new Session(p, { directions: state });
  return session.entryReport();
}
