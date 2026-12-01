import { estimateSpeechMs } from "./audio-utils";
import type { SpeakerId } from "./types";

interface Channel {
  gain: GainNode;
  analyser: AnalyserNode;
  freq: Uint8Array<ArrayBuffer>;
  time: Uint8Array<ArrayBuffer>;
  synthetic: number;
}

interface ActiveJob {
  kind: "pcm" | "speech" | "silent";
  speaker: SpeakerId;
  finish: () => void;
  abort: () => void;
}

export interface SpeechProfile {
  pitch: number;
  rate: number;
  systemHints: readonly string[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function pickSystemVoice(
  voices: readonly SpeechSynthesisVoice[],
  hints: readonly string[],
): SpeechSynthesisVoice | null {
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const voice of voices) {
    // Only use on-device voices. A cloud-backed system voice would break the
    // app's promise that no transcript text leaves the browser.
    if (!voice.localService || !voice.lang.toLowerCase().startsWith("en")) {
      continue;
    }
    const name = voice.name.toLowerCase();
    let score = 0;
    hints.forEach((hint, index) => {
      if (name.includes(hint)) {
        score += 12 - index;
      }
    });
    if (voice.default) {
      score += 1;
    }
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }

  return best;
}

/**
 * Owns the AudioContext, one analyser per speaker, PCM playback, and the
 * system-speech / silent fallbacks. Both visualizers read from this object, so
 * the UI reacts whether audio comes from Kokoro, the OS, or a timed fallback.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private channels: Record<SpeakerId, Channel> | null = null;
  private active: ActiveJob | null = null;
  private paused = false;
  private voicesPromise: Promise<SpeechSynthesisVoice[]> | null = null;

  get speechSupported(): boolean {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }

  async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      if (typeof AudioContext === "undefined") {
        throw new Error("Web Audio is not available in this browser.");
      }
      const ctx = new AudioContext({ latencyHint: "interactive" });
      const master = ctx.createGain();
      master.gain.value = 0.92;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 5;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.24;
      master.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.channels = {
        pro: this.createChannel(ctx, master),
        con: this.createChannel(ctx, master),
      };
    }

    if (!this.paused && this.ctx.state === "suspended") {
      // Never let a blocked autoplay policy stall the debate. The context will
      // resume on the next real gesture; system speech + captions can continue
      // without it, and synthetic visualizer energy does not need the graph.
      const resume = this.ctx.resume().catch(() => undefined);
      await Promise.race([
        resume,
        new Promise<void>((resolve) => {
          window.setTimeout(resolve, 300);
        }),
      ]);
    }
    return this.ctx;
  }

  getLevel(speaker: SpeakerId): number {
    const channel = this.channels?.[speaker];
    if (!channel) {
      return 0;
    }

    if (
      this.active?.kind === "pcm" &&
      this.active.speaker === speaker &&
      this.ctx?.state === "running"
    ) {
      channel.analyser.getByteTimeDomainData(channel.time);
      let sumSquares = 0;
      for (let i = 0; i < channel.time.length; i += 1) {
        const value = ((channel.time[i] ?? 128) - 128) / 128;
        sumSquares += value * value;
      }
      const rms = Math.sqrt(sumSquares / channel.time.length);
      return clamp(rms * 3.6, 0, 1);
    }

    return channel.synthetic;
  }

  getSpectrum(speaker: SpeakerId, output: Uint8Array): void {
    const channel = this.channels?.[speaker];
    if (!channel) {
      output.fill(0);
      return;
    }

    if (
      this.active?.kind === "pcm" &&
      this.active.speaker === speaker &&
      this.ctx?.state === "running"
    ) {
      channel.analyser.getByteFrequencyData(channel.freq);
      for (let i = 0; i < output.length; i += 1) {
        const ratio = i / Math.max(1, output.length - 1);
        const bin = Math.min(
          channel.freq.length - 1,
          Math.floor(Math.pow(ratio, 1.35) * channel.freq.length),
        );
        output[i] = channel.freq[bin] ?? 0;
      }
      return;
    }

    const level = channel.synthetic;
    if (level <= 0.002) {
      output.fill(0);
      return;
    }

    const t = performance.now() / 1000;
    for (let i = 0; i < output.length; i += 1) {
      const shape =
        0.32 + 0.68 * Math.abs(Math.sin(i * 0.41 + t * 4.7) * Math.cos(i * 0.13 - t * 2.9));
      const falloff = 1 - (i / Math.max(1, output.length)) * 0.35;
      output[i] = clamp(Math.round(level * 255 * shape * falloff), 0, 255);
    }
  }

  async playPcm(speaker: SpeakerId, samples: Float32Array, sampleRate: number): Promise<void> {
    const ctx = await this.ensureContext();
    if (ctx.state !== "running") {
      throw new Error("Audio playback is blocked until the page receives a user gesture.");
    }
    this.haltActive();

    const channel = this.channels?.[speaker];
    if (!channel) {
      throw new Error("Audio channels are not initialized.");
    }

    const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 24_000;
    const buffer = ctx.createBuffer(1, Math.max(1, samples.length), rate);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(channel.gain);

    return new Promise<void>((resolve) => {
      let job: ActiveJob;
      const onEnded = (): void => {
        if (this.active !== job) {
          return;
        }
        this.active = null;
        channel.synthetic = 0;
        resolve();
      };
      job = {
        kind: "pcm",
        speaker,
        finish: resolve,
        abort: () => {
          source.removeEventListener("ended", onEnded);
          try {
            source.stop();
          } catch {
            // Already stopped or never started.
          }
          source.disconnect();
          channel.synthetic = 0;
        },
      };
      this.active = job;
      source.addEventListener("ended", onEnded);
      source.start(ctx.currentTime + 0.04);
    });
  }

  /**
   * Plays a line through the system speech synthesizer, or a timed silent
   * performance when speech is unavailable. The returned promise honours
   * pause/stop and resolves when the line is finished or cancelled.
   */
  async speak(speaker: SpeakerId, text: string, profile: SpeechProfile): Promise<void> {
    this.haltActive();
    await this.ensureContext().catch(() => null);

    const synth = this.speechSupported ? window.speechSynthesis : null;
    if (!synth) {
      await this.waitSilent(speaker, text);
      return;
    }

    let voices = synth.getVoices();
    if (voices.length === 0) {
      voices = await this.loadVoices(synth);
    }
    if (voices.length === 0) {
      await this.waitSilent(speaker, text);
      return;
    }

    const voice = pickSystemVoice(voices, profile.systemHints);
    if (!voice) {
      // All available voices are cloud-backed (or non-English); timed captions
      // are the privacy-safe playback path.
      await this.waitSilent(speaker, text);
      return;
    }

    const channel = this.channels?.[speaker] ?? null;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.pitch = clamp(profile.pitch, 0.1, 2);
    utterance.rate = clamp(profile.rate, 0.5, 2);
    utterance.volume = 1;

    synth.cancel();

    return new Promise<void>((resolve) => {
      const maxSpeechMs = Math.max(6_000, estimateSpeechMs(text) + 3_000);
      let started = false;
      let settled = false;
      let timer = 0;
      let startWatchdog = 0;
      let spokenFor = 0;
      let lastTick = performance.now();

      const settle = () => {
        if (settled) {
          return;
        }
        settled = true;
        this.active = null;
        cleanup();
        resolve();
      };

      const onStart = (): void => {
        started = true;
      };
      const onEnd = (): void => {
        settle();
      };
      const onError = (): void => {
        fallBackToSilent();
      };

      const cleanup = () => {
        window.clearInterval(timer);
        window.clearTimeout(startWatchdog);
        utterance.removeEventListener("start", onStart);
        utterance.removeEventListener("end", onEnd);
        utterance.removeEventListener("error", onError);
        if (channel) {
          channel.synthetic = 0;
        }
      };

      const fallBackToSilent = () => {
        if (settled) {
          return;
        }
        settled = true;
        this.active = null;
        cleanup();
        synth.cancel();
        void this.waitSilent(speaker, text).then(resolve);
      };

      const job: ActiveJob = {
        kind: "speech",
        speaker,
        finish: settle,
        abort: () => {
          cleanup();
          synth.cancel();
        },
      };
      this.active = job;

      timer = window.setInterval(() => {
        const now = performance.now();
        const delta = Math.min(250, now - lastTick);
        lastTick = now;

        if (this.paused) {
          if (channel) {
            channel.synthetic = 0;
          }
          return;
        }

        // A browser can accept an utterance and never fire `end` (headless
        // voices, OS audio failures). Cap the wait so the debate always moves.
        spokenFor += delta;
        if (spokenFor >= maxSpeechMs) {
          synth.cancel();
          settle();
          return;
        }

        if (!channel) {
          return;
        }
        const t = now / 1000;
        channel.synthetic = clamp(
          0.18 + Math.abs(Math.sin(t * 9.3) + 0.5 * Math.sin(t * 17.7)) * 0.3,
          0,
          0.85,
        );
      }, 60);

      startWatchdog = window.setTimeout(() => {
        if (!started) {
          fallBackToSilent();
        }
      }, 4_000);

      utterance.addEventListener("start", onStart);
      utterance.addEventListener("end", onEnd);
      utterance.addEventListener("error", onError);
      synth.speak(utterance);
    });
  }

  pause(): void {
    if (this.paused) {
      return;
    }
    this.paused = true;
    if (this.ctx?.state === "running") {
      void this.ctx.suspend().catch(() => undefined);
    }
    if (this.active?.kind === "speech" && this.speechSupported) {
      window.speechSynthesis.pause();
    }
  }

  resume(): void {
    if (!this.paused) {
      return;
    }
    this.paused = false;
    if (this.ctx?.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }
    if (this.active?.kind === "speech" && this.speechSupported) {
      window.speechSynthesis.resume();
    }
  }

  stop(): void {
    this.paused = false;
    this.haltActive();
    if (this.speechSupported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Some browsers throw when the synthesizer is already idle.
      }
    }
    if (this.ctx?.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }
  }

  dispose(): void {
    this.stop();
    const ctx = this.ctx;
    this.ctx = null;
    this.channels = null;
    if (ctx && ctx.state !== "closed") {
      void ctx.close().catch(() => undefined);
    }
  }

  private createChannel(ctx: AudioContext, destination: AudioNode): Channel {
    const gain = ctx.createGain();
    gain.gain.value = 1;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.72;
    gain.connect(analyser);
    analyser.connect(destination);
    return {
      gain,
      analyser,
      freq: new Uint8Array(analyser.frequencyBinCount),
      time: new Uint8Array(analyser.fftSize),
      synthetic: 0,
    };
  }

  private haltActive(): void {
    const job = this.active;
    if (!job) {
      return;
    }
    this.active = null;
    job.abort();
    job.finish();
  }

  private loadVoices(synth: SpeechSynthesis): Promise<SpeechSynthesisVoice[]> {
    if (this.voicesPromise) {
      return this.voicesPromise;
    }

    this.voicesPromise = new Promise<SpeechSynthesisVoice[]>((resolve) => {
      let settled = false;
      const complete = () => {
        if (settled) {
          return;
        }
        settled = true;
        synth.removeEventListener("voiceschanged", complete);
        const voices = synth.getVoices();
        if (voices.length === 0) {
          // Allow a later attempt if the browser loads voices lazily.
          this.voicesPromise = null;
        }
        resolve(voices);
      };
      synth.addEventListener("voiceschanged", complete);
      window.setTimeout(complete, 1_500);
    });

    return this.voicesPromise;
  }

  private waitSilent(speaker: SpeakerId, text: string): Promise<void> {
    const channel = this.channels?.[speaker] ?? null;
    const duration = estimateSpeechMs(text);

    return new Promise<void>((resolve) => {
      let elapsed = 0;
      let last = performance.now();
      let timer = 0;

      const cleanup = () => {
        window.clearTimeout(timer);
        if (channel) {
          channel.synthetic = 0;
        }
      };

      const tick = () => {
        if (this.active !== job) {
          return;
        }
        const now = performance.now();
        const delta = Math.min(250, now - last);
        last = now;
        if (!this.paused) {
          elapsed += delta;
          if (channel) {
            const t = now / 1000;
            channel.synthetic = clamp(
              0.16 + Math.abs(Math.sin(t * 8.1) * Math.cos(t * 3.4)) * 0.34,
              0,
              0.8,
            );
          }
        } else if (channel) {
          channel.synthetic = 0;
        }

        if (elapsed >= duration) {
          this.active = null;
          cleanup();
          resolve();
          return;
        }
        timer = window.setTimeout(tick, 60);
      };

      const job: ActiveJob = {
        kind: "silent",
        speaker,
        finish: resolve,
        abort: cleanup,
      };
      this.active = job;
      timer = window.setTimeout(tick, 60);
    });
  }
}
