import type { SpeakerId } from "./types";

export interface DebateTurn {
  id: number;
  speaker: SpeakerId;
  voice: string;
  text: string;
  audioSamples: Float32Array | null;
  sampleRate: number;
  duration: number;
  source: "live" | "replay";
}

export type NewDebateTurn = Omit<DebateTurn, "id">;

/**
 * Main-thread lookahead queue. Exactly one turn may be active while one
 * additional turn is generated and synthesized in the background.
 */
export class TurnQueue {
  private upcoming: DebateTurn[] = [];
  private active: DebateTurn | null = null;
  private nextId = 1;

  get activeTurn(): DebateTurn | null {
    return this.active;
  }

  get upcomingCount(): number {
    return this.upcoming.length;
  }

  get totalSize(): number {
    return this.upcoming.length + (this.active ? 1 : 0);
  }

  enqueue(turn: NewDebateTurn): DebateTurn {
    const queued: DebateTurn = { ...turn, id: this.nextId };
    this.nextId += 1;
    this.upcoming.push(queued);
    return queued;
  }

  takeNext(): DebateTurn | null {
    const next = this.upcoming.shift() ?? null;
    this.active = next;
    return next;
  }

  completeActive(id?: number): void {
    if (!this.active) {
      return;
    }
    if (id !== undefined && this.active.id !== id) {
      return;
    }
    this.active = null;
  }

  peekUpcoming(): DebateTurn | null {
    return this.upcoming[0] ?? null;
  }

  clear(): DebateTurn[] {
    const removed = this.active ? [this.active, ...this.upcoming] : [...this.upcoming];
    this.active = null;
    this.upcoming = [];
    return removed;
  }
}
