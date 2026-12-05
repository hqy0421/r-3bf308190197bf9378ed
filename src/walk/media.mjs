import { cueTone } from "./tone-sample.mjs";

export function resolveTrack(stop, requested, primary) {
  const language = Object.hasOwn(stop.tracks, requested) ? requested : primary;
  const track = Object.hasOwn(stop.tracks, language) ? stop.tracks[language] : undefined;
  return track ? { ...track, language } : null;
}

// Exhibition fixtures use locally synthesized cue tones and authored caption tracks.
export class CueAudio {
  constructor() {
    this.context = null;
    this.output = null;
  }

  async unlock() {
    const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Context) return false;
    this.context ??= new Context();
    await this.context.resume();
    return true;
  }

  play(track, offset) {
    this.stop();
    const context = this.context;
    if (!context || context.state !== "running" || offset >= track.duration) return;
    const remaining = track.duration - offset;
    const sampleRate = 8000;
    const buffer = context.createBuffer(1, Math.ceil(remaining * sampleRate), sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const seconds = offset + i / sampleRate;
      samples[i] = 0.08 * cueTone(track.tone, seconds);
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
    this.output = source;
  }

  stop() {
    if (!this.output) return;
    this.output.stop();
    this.output.disconnect();
    this.output = null;
  }
}

export class Transport {
  constructor({ now = () => performance.now() / 1000, audio = null } = {}) {
    this.now = now;
    this.audio = audio;
    this.current = null;
  }

  position() {
    const active = this.current;
    if (!active) return 0;
    const elapsed = active.started === null ? 0 : Math.max(0, this.now() - active.started);
    return Math.min(active.track.duration, active.offset + elapsed);
  }

  load(stopId, track, offset = 0, autoplay = true) {
    this.audio?.stop();
    this.current = { stopId, track, offset: Math.max(0, Math.min(offset, track.duration)), started: null };
    if (autoplay) this.resume();
  }

  swap(track) {
    if (!this.current) return;
    const { stopId, track: previous, started } = this.current;
    const offset = this.position() / previous.duration * track.duration;
    this.load(stopId, track, offset, started !== null);
  }

  pause() {
    if (!this.current) return;
    this.current.offset = this.position();
    this.current.started = null;
    this.audio?.stop();
  }

  resume() {
    if (!this.current || this.current.started !== null || this.current.offset >= this.current.track.duration) return;
    this.current.started = this.now();
    this.audio?.play(this.current.track, this.current.offset);
  }

  seek(offset) {
    if (!this.current || !Number.isFinite(offset)) return;
    const { stopId, track, started } = this.current;
    this.load(stopId, track, offset, started !== null);
  }

  clear() {
    this.audio?.stop();
    this.current = null;
  }

  snapshot() {
    if (!this.current) return null;
    const { stopId, track, started } = this.current;
    return { stopId, language: track.language, offset: this.position(), duration: track.duration, paused: started === null };
  }
}
