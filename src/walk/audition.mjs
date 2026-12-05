import { resolveTrack } from "./media.mjs";
import { cueTone } from "./tone-sample.mjs";

const sampleRate = 22050;
const allowedGaps = [0.25, 0.5, 1, 2];

export function auditionTrack(pack, selection) {
  const stop = pack.stops.find(item => item.id === selection.stopId);
  if (!stop || !pack.languages.includes(selection.language)) throw new Error("请选择存在的讲解点和语言。");
  const actual = resolveTrack(stop, selection.language, pack.primary);
  return {
    exhibitId: pack.id,
    revision: pack.revision,
    title: stop.title,
    stopId: stop.id,
    requested: selection.language,
    actual: actual.language,
    caption: actual.caption,
    duration: actual.duration,
    tone: actual.tone,
  };
}

function setting(value, label, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${label}需在 ${min} 至 ${max} 之间。`);
  return value;
}

function sampleWindow(track, part) {
  const start = setting(part.start, "试音起点", 0, track.duration);
  const length = setting(part.length, "单段试音时长", 0.25, 6);
  const end = Math.min(track.duration, start + length);
  if (end - start < 0.25) throw new Error("所选试音起点距语轨末尾太近。");
  return { start, end };
}

export function auditionPlan(first, second, settings) {
  if (!allowedGaps.includes(settings.gap)) throw new Error("请选择指定的段间停顿。");
  const plan = {
    sampleRate,
    gain: setting(settings.gain, "音量", 0.01, 0.4),
    gap: settings.gap,
    segments: [{ label: "A", track: first, ...sampleWindow(first, settings.first) }],
  };
  if (second) plan.segments.push({ label: "B", track: second, ...sampleWindow(second, settings.second) });
  let cursor = 0;
  for (const [index, clip] of plan.segments.entries()) {
    clip.frames = Math.round((clip.end - clip.start) * sampleRate);
    if (index > 0) cursor += Math.round(plan.gap * sampleRate);
    clip.fileStart = cursor;
    cursor += clip.frames;
    clip.fileEnd = cursor;
  }
  return { ...plan, frames: cursor };
}

function ascii(view, offset, value) {
  for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index));
}

function waveHeader(view, rate, dataBytes) {
  ascii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  ascii(view, 8, "WAVE");
  ascii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(view, 36, "data");
  view.setUint32(40, dataBytes, true);
}

export function auditionWave(plan) {
  const bytes = new Uint8Array(44 + plan.frames * 2);
  const view = new DataView(bytes.buffer);
  waveHeader(view, plan.sampleRate, plan.frames * 2);
  const fade = Math.round(plan.sampleRate * 0.035);
  for (const clip of plan.segments) {
    const pulsePhase = Math.round(clip.start * plan.sampleRate);
    for (let frame = 0; frame < clip.frames; frame++) {
      const fadeIn = Math.min(1, frame / fade);
      const fadeOut = Math.min(1, (clip.frames - 1 - frame) / fade);
      const elapsed = (pulsePhase + frame) / plan.sampleRate;
      const sample = cueTone(clip.track.tone, elapsed) * fadeIn * fadeOut;
      view.setInt16(44 + (clip.fileStart + frame) * 2, Math.round(sample * plan.gain * 32767), true);
    }
  }
  return bytes;
}

export function describeAudition(plan) {
  const seconds = frame => Number((frame / plan.sampleRate).toFixed(3));
  return {
    version: 1,
    audio: { kind: "synthetic-cue-tone", channels: 1, sampleRate: plan.sampleRate, duration: seconds(plan.frames) },
    clips: plan.segments.map(clip => ({
      take: clip.label,
      source: clip.track,
      elapsed: { start: clip.start, end: clip.end },
      sample: { start: seconds(clip.fileStart), end: seconds(clip.fileEnd) },
    })),
  };
}
