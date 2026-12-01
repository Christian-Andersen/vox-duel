import { describe, expect, it } from "vitest";

import { PRESETS } from "../src/personas";
import { getReplayScript, REPLAY_SCRIPTS } from "../src/replay";

describe("bundled replay scripts", () => {
  it("ships a complete bundled script for every preset", () => {
    expect(REPLAY_SCRIPTS).toHaveLength(PRESETS.length + 1);
    for (const script of REPLAY_SCRIPTS) {
      expect(script.lines.length).toBeGreaterThanOrEqual(6);
      expect(script.title.length).toBeGreaterThan(0);
    }
  });

  it("alternates pro and con speakers and keeps every line bounded", () => {
    for (const script of REPLAY_SCRIPTS) {
      script.lines.forEach((line, index) => {
        expect(line.speaker).toBe(index % 2 === 0 ? "pro" : "con");
        expect(line.text.trim().length).toBeGreaterThan(20);
        expect(line.text.split(/\s+/).length).toBeLessThanOrEqual(60);
      });
    }
  });

  it("matches every preset topic to its script", () => {
    for (const preset of PRESETS) {
      const { script, matched } = getReplayScript(preset.topic);
      expect(matched).toBe(true);
      expect(script.id).toBe(preset.id);
    }
  });

  it("matches preset labels as well as full topics", () => {
    const { script, matched } = getReplayScript("Tabs vs. Spaces");
    expect(matched).toBe(true);
    expect(script.id).toBe("tabs");
  });

  it("falls back to the generic script for custom motions", () => {
    const { script, matched } = getReplayScript("Should pineapple belong on pizza?");
    expect(matched).toBe(false);
    expect(script.id).toBe("generic");
    expect(script.lines.length).toBeGreaterThan(0);
  });
});
