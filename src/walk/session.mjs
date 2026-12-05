import { departingDirection, endpoint, makeLayer } from "../catalog/pack.mjs";
import { distance, inMap, pointInside } from "../site/geometry.mjs";
import { Journal } from "./journal.mjs";
import { resolveTrack, Transport } from "./media.mjs";

const arrivalRadius = 3;
const highAccuracy = 12;

export class Session {
  constructor(pack, { transport = new Transport(), makeId = () => crypto.randomUUID() } = {}) {
    this.pack = pack;
    this.transport = transport;
    this.makeId = makeId;
    this.layerId = pack.layers[0].id;
    this.language = pack.primary;
    this.journal = new Journal("");
    this.cursor = null;
  }

  leg(id = this.cursor?.legId) {
    return this.pack.legs.find(item => item.id === id);
  }

  place(id) {
    return this.pack.places.find(item => item.id === id);
  }

  stop(id) {
    return this.pack.stops.find(item => item.id === id);
  }

  record(kind, details = {}) {
    return this.journal.append(kind, {
      exhibitId: this.pack.id, revision: this.pack.revision, layerId: this.layerId, language: this.language,
      legId: this.cursor?.legId, direction: this.cursor?.direction, ...details,
    });
  }

  start(entryId) {
    const entry = this.pack.entries.find(item => item.id === entryId);
    if (!entry) throw new Error("找不到入口");
    this.transport.clear();
    this.journal = new Journal(this.makeId());
    const { legId, direction } = entry;
    const start = this.place(endpoint(this.leg(legId), direction, false));
    this.cursor = { entryId, legId, direction, x: start.x, y: start.y, status: "walking" };
    this.record("start", { entryId });
    this.activateAt(this.cursor);
  }

  options() {
    if (this.cursor?.status !== "branch") return [];
    const branch = this.pack.branches.find(item => item.legId === this.cursor.legId && item.direction === this.cursor.direction);
    return (branch?.options ?? []).map(id => this.leg(id));
  }

  choose(legId) {
    const next = this.options().find(item => item.id === legId);
    if (!next) throw new Error("当前没有这条分岔路线");
    const previousLeg = this.cursor.legId;
    const junction = endpoint(this.leg(), this.cursor.direction);
    const point = this.place(junction);
    const direction = departingDirection(next, junction);
    Object.assign(this.cursor, { legId, direction, x: point.x, y: point.y, status: "walking" });
    this.record("choice", { previousLeg, junction });
    this.activateAt(this.cursor);
  }

  activateAt(point) {
    for (const stop of this.pack.stops) {
      if (stop.legId !== this.cursor.legId || this.journal.claimed(stop.legId, stop.id) || !pointInside(point, stop)) continue;
      const track = resolveTrack(stop, this.language, this.pack.primary);
      this.record("cue", { stopId: stop.id, title: stop.title, trackLanguage: track.language, at: { x: point.x, y: point.y } });
      this.transport.load(stop.id, track);
    }
  }

  move({ x, y, accuracy = 0 }, source = "keyboard") {
    if (!this.cursor || this.cursor.status !== "walking") return { accepted: false, reason: "先选择入口或分岔路线" };
    const point = { x, y };
    if (!inMap(point, this.pack.bounds)) return { accepted: false, reason: "定位超出地图" };
    if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > highAccuracy) return { accepted: false, reason: "定位精度不足" };
    Object.assign(this.cursor, point);
    this.activateAt(point);
    const exit = this.place(endpoint(this.leg(), this.cursor.direction));
    if (distance(point, exit) <= arrivalRadius) {
      const branch = this.pack.branches.some(item => item.legId === this.cursor.legId && item.direction === this.cursor.direction);
      this.cursor.status = branch ? "branch" : "finished";
      this.record(branch ? "branch" : "finish", { placeId: exit.id, source });
    }
    return { accepted: true };
  }

  setLanguage(language) {
    if (!this.pack.languages.includes(language)) throw new Error("展览包不含该语言");
    if (language === this.language) return;
    this.language = language;
    const active = this.transport.current;
    if (active) this.transport.swap(resolveTrack(this.stop(active.stopId), language, this.pack.primary));
    if (this.cursor) this.record("language", { trackLanguage: this.transport.current?.track.language });
  }

  setLayer(layerId) {
    makeLayer(this.pack, layerId);
    if (this.layerId === layerId) return;
    this.layerId = layerId;
    if (this.cursor) this.record("map");
  }

  togglePlayback() {
    if (!this.transport.current) return;
    if (this.transport.current.started === null) this.transport.resume();
    else this.transport.pause();
  }

  tick() {
    const active = this.transport.current;
    if (!active || active.started === null || this.transport.position() < active.track.duration) return false;
    this.transport.pause();
    this.record("heard", { stopId: active.stopId, trackLanguage: active.track.language });
    return true;
  }

  snapshot() {
    return { revision: this.pack.revision, bounds: this.pack.bounds, language: this.language, layerId: this.layerId,
      cursor: this.cursor && { ...this.cursor }, runId: this.journal.runId, events: this.journal.events,
      media: this.transport.snapshot() };
  }

  restore(saved, { autoplay = false } = {}) {
    if (!saved || typeof saved !== "object") return;
    if (this.pack.languages.includes(saved.language)) this.language = saved.language;
    if (this.pack.layers.some(item => item.id === saved.layerId)) this.layerId = saved.layerId;
    if (!Array.isArray(saved.events) || !saved.events.every(event => event?.exhibitId === this.pack.id) ||
        typeof saved.runId !== "string") return;
    this.journal = new Journal(saved.runId, saved.events);
    const current = saved.cursor;
    if (!current || !this.leg(current.legId) || ![1, -1].includes(current.direction) ||
        !["walking", "branch", "finished"].includes(current.status) || !inMap(current, this.pack.bounds)) return;
    this.cursor = { ...current };
    if (current.status === "branch" && this.options().length === 0) this.cursor.status = "finished";
    const cue = this.stop(saved.media?.stopId);
    if (cue && Number.isFinite(saved.media.offset) && saved.media.duration > 0) {
      const track = resolveTrack(cue, this.language, this.pack.primary);
      const offset = saved.media.offset / saved.media.duration * track.duration;
      this.transport.load(cue.id, track, offset, autoplay && !saved.media.paused);
    }
  }

  replacePack(pack) {
    if (pack.id !== this.pack.id) throw new Error("需要为另一场馆打开独立走览");
    const saved = this.snapshot();
    this.transport.clear();
    this.pack = pack;
    this.cursor = null;
    if (!pack.languages.includes(this.language)) this.language = pack.primary;
    if (!pack.layers.some(layer => layer.id === this.layerId)) this.layerId = pack.layers[0].id;
    this.restore(saved, { autoplay: true });
    if (this.journal.runId) this.record("revision", { previousRevision: saved.revision });
  }
}
