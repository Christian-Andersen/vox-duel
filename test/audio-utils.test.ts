import { describe, expect, it } from "vitest";

import { clampSample, countWords, estimateSpeechMs, finalizeAudio } from "../src/audio-utils";

describe("clampSample", () => {
  it("clamps finite samples and drops non-finite values", () => {
    expect(clampSample(0.5)).toBe(0.5);
    expect(clampSample(3)).toBe(1);
    expect(clampSample(-3)).toBe(-1);
    expect(clampSample(Number.NaN)).toBe(0);
    expect(clampSample(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("countWords / estimateSpeechMs", () => {
  it("counts words and clamps the duration estimate", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("  one   two  ")).toBe(2);
    expect(estimateSpeechMs("")).toBe(1_800);
    expect(estimateSpeechMs("one two three four five six seven eight")).toBeGreaterThan(1_800);
    expect(estimateSpeechMs("word ".repeat(400))).toBe(14_000);
  });
});

describe("finalizeAudio", () => {
  it("normalizes a quiet clip and pads the tail with silence", () => {
    const sampleRate = 24_000;
    const input = new Float32Array(sampleRate);
    for (let i = 0; i < input.length; i += 1) {
      input[i] = Math.sin((i / sampleRate) * 440 * Math.PI * 2) * 0.2;
    }

    const output = finalizeAudio(input, sampleRate);
    expect(output.length).toBe(input.length + sampleRate * 0.18);
    expect(output[0]).toBeCloseTo(0, 3);

    let peak = 0;
    for (let i = 0; i < input.length; i += 1) {
      peak = Math.max(peak, Math.abs(output[i] ?? 0));
    }
    expect(peak).toBeGreaterThan(0.5);
    expect(peak).toBeLessThanOrEqual(0.83);

    const tailStart = input.length;
    const tailPeak = output
      .slice(tailStart)
      .reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    expect(tailPeak).toBe(0);
  });

  it("handles empty and invalid input safely", () => {
    const output = finalizeAudio(new Float32Array(0), 0);
    expect(output.length).toBe(24_000 * 0.18);
    expect(output.every((value) => value === 0)).toBe(true);

    const bad = new Float32Array([Number.NaN, 0.5, -0.5]);
    const safe = finalizeAudio(bad, 24_000);
    expect(Array.from(safe).every((value) => Number.isFinite(value))).toBe(true);
  });
});
