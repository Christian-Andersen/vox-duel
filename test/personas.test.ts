import { describe, expect, it } from "vitest";

import {
  buildDebateMessages,
  fallbackLine,
  PERSONAS,
  PRESETS,
  sanitizeTurnText,
} from "../src/personas";

describe("presets and personas", () => {
  it("ships four distinct preset motions", () => {
    expect(PRESETS).toHaveLength(4);
    expect(new Set(PRESETS.map((preset) => preset.id)).size).toBe(4);
    for (const preset of PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.topic.length).toBeGreaterThan(20);
    }
  });

  it("gives each persona a distinct identity and voice", () => {
    expect(PERSONAS.pro.name).not.toBe(PERSONAS.con.name);
    expect(PERSONAS.pro.side).toBe("PRO");
    expect(PERSONAS.con.side).toBe("CON");
    expect(PERSONAS.pro.voice.id).not.toBe(PERSONAS.con.voice.id);
    expect(PERSONAS.pro.systemPrompt).toContain("Ava Voss");
    expect(PERSONAS.con.systemPrompt).toContain("Rex Calder");
  });
});

describe("buildDebateMessages", () => {
  it("builds an opening prompt with the motion and concision rules", () => {
    const messages = buildDebateMessages({
      topic: "Tabs are better than spaces.",
      persona: PERSONAS.pro,
      history: [],
      interjections: [],
      turnNumber: 1,
    });

    expect(messages).toHaveLength(2);
    const [system, user] = messages;
    expect(system?.role).toBe("system");
    expect(system?.content).toContain("Tabs are better than spaces.");
    expect(system?.content).toContain("Maximum 60 words");
    expect(system?.content).toContain("Open with a bold position");
    expect(user?.content).toContain("empty — you have the floor");
  });

  it("includes recent transcript turns and audience curveballs", () => {
    const messages = buildDebateMessages({
      topic: "Monoliths beat microservices.",
      persona: PERSONAS.con,
      history: [
        { speaker: "pro", text: "Monoliths are simpler to deploy." },
        { speaker: "con", text: "Until they become impossible to change." },
        { speaker: "pro", text: "Boundaries can live in one process." },
      ],
      interjections: ["What about a tiny team with no ops budget?"],
      turnNumber: 4,
    });

    const user = messages[1]?.content ?? "";
    expect(user).toContain("AVA VOSS (PRO)");
    expect(user).toContain("REX CALDER (CON)");
    expect(user).toContain("What about a tiny team with no ops budget?");
    expect(user).toContain("YOUR TURN: 4");
    expect(messages[0]?.content).toContain("audience has thrown in a curveball");
  });
});

describe("sanitizeTurnText", () => {
  it("removes speaker labels, markdown, and stage directions", () => {
    const raw =
      "**PRO:** “This is **bold** and _italic_.”\n[applause]\n(She smiles) The second sentence stands.";
    const cleaned = sanitizeTurnText(raw);

    expect(cleaned).not.toContain("**");
    expect(cleaned).not.toContain("PRO:");
    expect(cleaned).not.toContain("applause");
    expect(cleaned).not.toContain("She smiles");
    expect(cleaned).toContain("This is bold and italic.");
    expect(cleaned).toContain("The second sentence stands.");
  });

  it("strips leaked reasoning blocks", () => {
    const raw =
      "<think >check the motion, pick a side.</think >Tabs win because one keystroke sets width.";
    const cleaned = sanitizeTurnText(raw);

    expect(cleaned).not.toContain("check the motion");
    expect(cleaned).not.toContain("Thinking");
    expect(cleaned).toContain("Tabs win because one keystroke sets width.");
  });

  it("drops an unterminated reasoning block", () => {
    expect(sanitizeTurnText("Visible claim. <think >1. still reasoning about the motion")).toBe(
      "Visible claim.",
    );
  });

  it("keeps at most three sentences", () => {
    const cleaned = sanitizeTurnText(
      "One is true. Two is true. Three is true. Four is true. Five is true.",
    );
    const sentences = cleaned.match(/[^.!?]+[.!?]+/g) ?? [];
    expect(sentences.length).toBeLessThanOrEqual(3);
  });

  it("trims an overlong single sentence to a speakable length", () => {
    const cleaned = sanitizeTurnText(Array.from({ length: 90 }, (_, i) => `word${i}`).join(" "));
    const words = cleaned.split(/\s+/);
    expect(words.length).toBeLessThanOrEqual(72);
    expect(cleaned.endsWith("…") || cleaned.endsWith(".")).toBe(true);
  });

  it("returns an empty string for empty or markup-only output", () => {
    expect(sanitizeTurnText("")).toBe("");
    expect(sanitizeTurnText("**[applause]**")).toBe("");
  });

  it("adds terminal punctuation when the model omits it", () => {
    expect(sanitizeTurnText("This argument needs a full stop")).toBe(
      "This argument needs a full stop.",
    );
  });

  it("produces a non-empty standby line for every speaker", () => {
    for (const speaker of ["pro", "con"] as const) {
      const line = fallbackLine(speaker, 3);
      expect(line.length).toBeGreaterThan(20);
      expect(line.endsWith(".")).toBe(true);
    }
  });
});
