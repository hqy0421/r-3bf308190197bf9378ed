import { departingDirection, endpoint, serializePack, validatePack } from "./pack.mjs";
import { inMap, pointInside } from "../site/geometry.mjs";
import { resolveTrack } from "../walk/media.mjs";

export class DraftEditor {
  constructor(pack) {
    this.draft = structuredClone(pack);
  }

  editStop(id, changes) {
    const stop = this.draft.stops.find(item => item.id === id);
    if (!stop) throw new Error("找不到待编排的讲解点");
    const { x, y, radius, language, caption, duration } = changes;
    const center = { x, y };
    if (!inMap(center, this.draft.bounds) || !Number.isFinite(radius) || radius < 1 || radius > 30 ||
        !this.draft.languages.includes(language) || !caption.trim() || caption.length > 500 ||
        !Number.isFinite(duration) || duration < 1 || duration > 240) {
      throw new Error("请检查坐标、半径、稿件和媒体时长");
    }
    stop.center = center;
    stop.radius = radius;
    const fallback = resolveTrack(stop, language, this.draft.primary);
    stop.tracks[language] = { caption, duration, tone: fallback.tone };
    return stop;
  }

  branchChoices(legId, direction) {
    const leg = this.draft.legs.find(item => item.id === legId);
    if (!leg || ![1, -1].includes(direction)) throw new Error("请选择岔口来路");
    const junction = endpoint(leg, direction);
    return this.draft.legs.filter(item => item.id !== legId && [item.from, item.to].includes(junction));
  }

  editBranch(legId, direction, options) {
    const valid = new Set(this.branchChoices(legId, direction).map(leg => leg.id));
    if (new Set(options).size !== options.length || options.some(id => !valid.has(id))) {
      throw new Error("岔口目标需连接来路的终点");
    }
    const others = this.draft.branches.filter(item => item.legId !== legId || item.direction !== direction);
    this.draft.branches = options.length ? [...others, {legId, direction, options: [...options]}] : others;
    return options.map(id => departingDirection(this.draft.legs.find(item => item.id === id),
      endpoint(this.draft.legs.find(item => item.id === legId), direction)));
  }

  preview(id, point, language) {
    const stop = this.draft.stops.find(item => item.id === id);
    if (!stop) throw new Error("找不到待预览的讲解点");
    return { inside: pointInside(point, stop), track: resolveTrack(stop, language, this.draft.primary) };
  }

  publish(current, apply) {
    if (current.id !== this.draft.id || current.revision !== this.draft.revision) {
      throw new Error("现场版已变化，请重新打开草稿");
    }
    const next = { ...structuredClone(this.draft), revision: current.revision + 1 };
    validatePack(next);
    apply(next);
    this.draft = structuredClone(next);
    return next;
  }

  export() {
    return serializePack(this.draft);
  }
}
