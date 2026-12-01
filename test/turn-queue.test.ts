import { describe, expect, it } from "vitest";

import { TurnQueue, type NewDebateTurn } from "../src/turn-queue";

function makeTurn(speaker: "pro" | "con" = "pro"): NewDebateTurn {
  return {
    speaker,
    voice: speaker === "pro" ? "af_heart" : "am_michael",
    text: `${speaker} turn`,
    audioSamples: null,
    sampleRate: 0,
    duration: 2,
    source: "live",
  };
}

describe("TurnQueue", () => {
  it("assigns monotonically increasing ids and queues upcoming turns", () => {
    const queue = new TurnQueue();
    const first = queue.enqueue(makeTurn("pro"));
    const second = queue.enqueue(makeTurn("con"));

    expect(first.id).toBe(1);
    expect(second.id).toBe(2);
    expect(queue.upcomingCount).toBe(2);
    expect(queue.totalSize).toBe(2);
    expect(queue.activeTurn).toBeNull();
  });

  it("moves the next turn to active and completes it", () => {
    const queue = new TurnQueue();
    const first = queue.enqueue(makeTurn("pro"));
    queue.enqueue(makeTurn("con"));

    expect(queue.takeNext()?.id).toBe(first.id);
    expect(queue.activeTurn?.id).toBe(first.id);
    expect(queue.upcomingCount).toBe(1);
    expect(queue.peekUpcoming()?.id).toBe(2);

    queue.completeActive(first.id);
    expect(queue.activeTurn).toBeNull();
    expect(queue.upcomingCount).toBe(1);
  });

  it("ignores completion for a different active turn", () => {
    const queue = new TurnQueue();
    const first = queue.enqueue(makeTurn("pro"));
    queue.takeNext();

    queue.completeActive(first.id + 10);
    expect(queue.activeTurn?.id).toBe(first.id);
  });

  it("returns null when there is nothing to take and clears everything", () => {
    const queue = new TurnQueue();
    expect(queue.takeNext()).toBeNull();

    queue.enqueue(makeTurn("pro"));
    queue.takeNext();
    queue.enqueue(makeTurn("con"));
    const removed = queue.clear();

    expect(removed).toHaveLength(2);
    expect(queue.activeTurn).toBeNull();
    expect(queue.upcomingCount).toBe(0);
    expect(queue.totalSize).toBe(0);
  });

  it("preserves per-turn audio metadata", () => {
    const queue = new TurnQueue();
    const samples = new Float32Array([0.1, 0.2]);
    const queued = queue.enqueue({
      ...makeTurn("con"),
      audioSamples: samples,
      sampleRate: 24_000,
      duration: 1.5,
    });

    expect(queued.audioSamples).toBe(samples);
    expect(queued.sampleRate).toBe(24_000);
    expect(queued.duration).toBe(1.5);
  });
});
