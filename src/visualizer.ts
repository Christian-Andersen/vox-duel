import type { SpeakerId } from "./types";

export interface SignalReader {
  getLevel(speaker: SpeakerId): number;
  getSpectrum(speaker: SpeakerId, output: Uint8Array): void;
}

export interface OrbTheme {
  primary: string;
  secondary: string;
}

const TAU = Math.PI * 2;
const SPECTRUM_BINS = 64;

function parseHex(hex: string): { r: number; g: number; b: number } {
  const normalized = hex.replace("#", "");
  if (normalized.length === 6) {
    const value = Number.parseInt(normalized, 16);
    if (Number.isFinite(value)) {
      return {
        r: (value >> 16) & 255,
        g: (value >> 8) & 255,
        b: value & 255,
      };
    }
  }
  return { r: 255, g: 255, b: 255 };
}

function rgba(hex: string, alpha: number): string {
  const { r, g, b } = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

/**
 * Canvas orb with reactive rings, radial spectrum bars, orbiting particles and
 * a pulsing core. It reads real analyser data when PCM is playing and a
 * synthetic envelope for system-speech / silent fallbacks.
 */
export class OrbVisualizer {
  private readonly canvas: HTMLCanvasElement;
  private readonly speaker: SpeakerId;
  private readonly theme: OrbTheme;
  private readonly signal: SignalReader;
  private readonly context: CanvasRenderingContext2D | null;
  private readonly spectrum = new Uint8Array(SPECTRUM_BINS);
  private readonly resizeObserver: ResizeObserver | null;
  private readonly reducedMotion: boolean;
  private animationId = 0;
  private cssWidth = 1;
  private cssHeight = 1;
  private dpr = 1;
  private energy = 0;

  constructor(
    canvas: HTMLCanvasElement,
    speaker: SpeakerId,
    theme: OrbTheme,
    signal: SignalReader,
  ) {
    this.canvas = canvas;
    this.speaker = speaker;
    this.theme = theme;
    this.signal = signal;
    this.context = canvas.getContext("2d");
    this.reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas);
    } else {
      this.resizeObserver = null;
    }
    this.resize();
  }

  start(): void {
    if (this.animationId !== 0) {
      return;
    }
    const loop = (time: number): void => {
      this.animationId = window.requestAnimationFrame(loop);
      this.draw(time);
    };
    this.animationId = window.requestAnimationFrame(loop);
  }

  stop(): void {
    if (this.animationId !== 0) {
      window.cancelAnimationFrame(this.animationId);
      this.animationId = 0;
    }
  }

  dispose(): void {
    this.stop();
    this.resizeObserver?.disconnect();
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.cssWidth = Math.max(1, rect.width);
    this.cssHeight = Math.max(1, rect.height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(this.cssWidth * this.dpr);
    const height = Math.round(this.cssHeight * this.dpr);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  private draw(time: number): void {
    const ctx = this.context;
    if (!ctx) {
      return;
    }

    const target = this.signal.getLevel(this.speaker);
    this.energy += (target - this.energy) * 0.18;
    this.signal.getSpectrum(this.speaker, this.spectrum);

    const w = this.cssWidth;
    const h = this.cssHeight;
    const cx = w / 2;
    const cy = h / 2;
    const base = Math.min(w, h);
    const radius = base * 0.205;
    const motion = this.reducedMotion ? time * 0.15 : time;
    const energy = Math.max(0, Math.min(1, this.energy));
    const idle = 0.5 + 0.5 * Math.sin(motion * 0.0011);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, base * 0.58);
    glow.addColorStop(0, rgba(this.theme.primary, 0.2 + energy * 0.18 + idle * 0.03));
    glow.addColorStop(0.55, rgba(this.theme.primary, 0.05 + energy * 0.06));
    glow.addColorStop(1, rgba(this.theme.primary, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < 3; i += 1) {
      const ringRadius = radius * (1.38 + i * 0.2) + energy * radius * 0.08;
      const direction = i % 2 === 0 ? 1 : -1;
      ctx.save();
      ctx.rotate((motion * 0.00012 + i * 0.55) * direction);
      ctx.beginPath();
      ctx.ellipse(0, 0, ringRadius, ringRadius * 0.56, 0, 0, TAU);
      ctx.strokeStyle = rgba(i === 1 ? this.theme.secondary : this.theme.primary, 0.12 + i * 0.045);
      ctx.lineWidth = 1;
      ctx.setLineDash([2 + i * 2, 10 + i * 4]);
      ctx.lineDashOffset = motion * (0.012 + i * 0.004);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    const bars = 56;
    const inner = radius * 1.02;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (let i = 0; i < bars; i += 1) {
      const spectrumIndex = Math.floor((i / bars) * this.spectrum.length);
      const value = (this.spectrum[spectrumIndex] ?? 0) / 255;
      const angle = (i / bars) * TAU + (this.reducedMotion ? 0 : motion * 0.00006);
      const length = radius * 0.1 + value * radius * (0.42 + energy * 0.85);
      const x1 = Math.cos(angle) * inner;
      const y1 = Math.sin(angle) * inner;
      const x2 = Math.cos(angle) * (inner + length);
      const y2 = Math.sin(angle) * (inner + length);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = rgba(
        i % 3 === 0 ? this.theme.secondary : this.theme.primary,
        0.16 + value * 0.66,
      );
      ctx.lineWidth = 1.4 + value * 2.4;
      ctx.stroke();
    }
    ctx.restore();

    const pulse = radius * (1 + energy * 0.07 + idle * 0.015);
    ctx.save();
    ctx.shadowColor = rgba(this.theme.primary, 0.65);
    ctx.shadowBlur = 22 + energy * 38;
    const core = ctx.createRadialGradient(
      cx - pulse * 0.28,
      cy - pulse * 0.3,
      pulse * 0.06,
      cx,
      cy,
      pulse,
    );
    core.addColorStop(0, rgba("#ffffff", 0.94));
    core.addColorStop(0.18, rgba(this.theme.primary, 0.92));
    core.addColorStop(0.62, rgba(this.theme.primary, 0.2));
    core.addColorStop(1, rgba(this.theme.primary, 0.02));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, pulse, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, pulse * 0.96, 0, TAU);
    ctx.strokeStyle = rgba(this.theme.secondary, 0.35 + energy * 0.3);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 16; i += 1) {
      const phase = (((motion * 0.000045 * (0.7 + (i % 5) * 0.08) + i * 0.137) % 1) + 1) % 1;
      const angle = i * 2.399 + motion * 0.00008 * (i % 2 === 0 ? 1 : -1);
      const particleRadius = radius * (1.16 + phase * 0.95);
      const alpha = (1 - phase) * (0.16 + energy * 0.5);
      const dot = 0.9 + (1 - phase) * 1.6;
      ctx.beginPath();
      ctx.arc(
        cx + Math.cos(angle) * particleRadius,
        cy + Math.sin(angle) * particleRadius * 0.72,
        dot,
        0,
        TAU,
      );
      ctx.fillStyle = rgba(i % 4 === 0 ? this.theme.secondary : this.theme.primary, alpha);
      ctx.fill();
    }
    ctx.restore();
  }
}
