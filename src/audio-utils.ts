/** Pure helpers for shaping synthesized PCM before it reaches Web Audio. */

export function clampSample(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  if (value > 1) {
    return 1;
  }
  if (value < -1) {
    return -1;
  }
  return value;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

/** Rough duration of a spoken line, used for silent + replay fallbacks. */
export function estimateSpeechMs(text: string): number {
  const words = countWords(text);
  return Math.min(14_000, Math.max(1_800, Math.round(words * 330 + 500)));
}

/**
 * Normalizes a TTS clip, adds a short fade at both ends, and pads the tail so
 * the next turn does not clip the final consonant.
 */
export function finalizeAudio(input: Float32Array, sampleRate: number): Float32Array<ArrayBuffer> {
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 24_000;
  const pad = Math.round(safeRate * 0.18);
  const sourceLength = Math.max(0, input.length);
  const output = new Float32Array(sourceLength + pad);

  let peak = 0;
  for (let i = 0; i < sourceLength; i += 1) {
    const value = input[i] ?? 0;
    if (Number.isFinite(value)) {
      peak = Math.max(peak, Math.abs(value));
    }
  }

  const gain = peak > 0 ? Math.min(3.5, 0.82 / peak) : 1;
  const fadeIn = Math.min(Math.round(safeRate * 0.012), sourceLength);
  const fadeOut = Math.min(Math.round(safeRate * 0.02), sourceLength);

  for (let i = 0; i < sourceLength; i += 1) {
    let value = clampSample((input[i] ?? 0) * gain);
    if (fadeIn > 0 && i < fadeIn) {
      value *= i / fadeIn;
    }
    if (fadeOut > 0 && i >= sourceLength - fadeOut) {
      value *= (sourceLength - 1 - i) / fadeOut;
    }
    output[i] = value;
  }

  return output;
}
