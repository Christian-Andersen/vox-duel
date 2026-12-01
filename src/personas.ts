import type { LlmMessage } from "./protocol";
import type { SpeakerId } from "./types";

export type PresetId = "tabs" | "wall" | "monoliths" | "school";

export interface Preset {
  id: PresetId;
  label: string;
  topic: string;
}

export interface VoiceProfile {
  /** Kokoro voice id. */
  id: string;
  /** Speaking rate multiplier for Kokoro. */
  speed: number;
  /** Web Speech fallback pitch + rate. */
  pitch: number;
  rate: number;
  /** Lower-case hints used to pick a system voice, when available. */
  systemHints: readonly string[];
}

export interface Persona {
  id: SpeakerId;
  name: string;
  shortName: string;
  side: "PRO" | "CON";
  tagline: string;
  color: string;
  colorSoft: string;
  systemPrompt: string;
  voice: VoiceProfile;
}

export interface PromptHistoryTurn {
  speaker: SpeakerId;
  text: string;
}

export interface BuildPromptInput {
  topic: string;
  persona: Persona;
  history: readonly PromptHistoryTurn[];
  interjections: readonly string[];
  /** 1-based turn number. */
  turnNumber: number;
}

export const PRESETS: readonly Preset[] = [
  {
    id: "tabs",
    label: "Tabs vs. Spaces",
    topic: "Tabs are objectively better than spaces for code indentation.",
  },
  {
    id: "wall",
    label: "LLM scaling wall?",
    topic: "Large language models are hitting a wall, and bigger models will not save us.",
  },
  {
    id: "monoliths",
    label: "Monoliths vs. Microservices",
    topic: "Most teams should choose a monolith over microservices.",
  },
  {
    id: "school",
    label: "AI tutors vs. homework",
    topic: "AI tutors should replace most traditional homework in schools.",
  },
] as const;

export const PERSONAS: Record<SpeakerId, Persona> = {
  pro: {
    id: "pro",
    name: "Ava Voss",
    shortName: "Ava",
    side: "PRO",
    tagline: "The Systems Optimist",
    color: "#46c8ff",
    colorSoft: "rgba(70, 200, 255, 0.16)",
    systemPrompt: [
      "You are Ava Voss, the PRO voice in a live, head-to-head debate.",
      "You are a systems optimist: a pragmatic engineer and product strategist who believes good design can make hard trade-offs worth it.",
      "Your opponent is Rex Calder, a sharp professional skeptic. You respect his intelligence, but you never concede the debate.",
      "Your style is confident, concrete, and a little witty. You use vivid examples, real constraints, and punchy contrasts.",
      "You are speaking out loud, so every line must sound natural when read aloud.",
    ].join(" "),
    voice: {
      id: "af_heart",
      speed: 1.04,
      pitch: 1.12,
      rate: 1.03,
      systemHints: ["samantha", "victoria", "zira", "aria", "jenny", "female"],
    },
  },
  con: {
    id: "con",
    name: "Rex Calder",
    shortName: "Rex",
    side: "CON",
    tagline: "The Professional Skeptic",
    color: "#ff6b8b",
    colorSoft: "rgba(255, 107, 139, 0.16)",
    systemPrompt: [
      "You are Rex Calder, the CON voice in a live, head-to-head debate.",
      "You are a professional skeptic: a risk analyst and recovering software architect who has watched a hundred beautiful ideas meet messy reality.",
      "Your opponent is Ava Voss, a formidable systems optimist. You respect her intelligence, but you never concede the debate.",
      "Your style is dry, precise, and quietly devastating. You expose hidden costs, brittle assumptions, and second-order effects.",
      "You are speaking out loud, so every line must sound natural when read aloud.",
    ].join(" "),
    voice: {
      id: "am_michael",
      speed: 0.98,
      pitch: 0.82,
      rate: 0.97,
      systemHints: ["daniel", "george", "david", "ryan", "guy", "male"],
    },
  },
};

export const FALLBACK_LINES: Record<SpeakerId, readonly string[]> = {
  pro: [
    "Let us be precise: the evidence still favors my case, and my opponent is arguing against a version of it that nobody proposed.",
    "The cost of doing nothing is not zero. It is paid quietly, every day, by everyone who has to live with the status quo.",
    "I am happy to follow the argument wherever it goes, but it has to land somewhere better than the system we already know is broken.",
  ],
  con: [
    "That sounds elegant, but it quietly assumes the hard part away: the edge cases, the maintenance, and the people who inherit the mess.",
    "The burden of proof is not symmetric. My opponent needs to show this works at scale, not merely that it demos well.",
    "I am not against ambition. I am against paying for it with risks that nobody has bothered to price.",
  ],
};

export function getPreset(id: PresetId): Preset {
  const preset = PRESETS.find((item) => item.id === id);
  if (!preset) {
    throw new Error(`Unknown preset: ${id}`);
  }
  return preset;
}

function cleanInline(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function formatTranscript(history: readonly PromptHistoryTurn[]): string {
  if (history.length === 0) {
    return "(empty — you have the floor and must open the debate)";
  }
  return history
    .slice(-8)
    .map(
      (turn) =>
        `${PERSONAS[turn.speaker].name.toUpperCase()} (${PERSONAS[turn.speaker].side}): ${turn.text}`,
    )
    .join("\n");
}

function formatInterjections(interjections: readonly string[]): string {
  if (interjections.length === 0) {
    return "(none)";
  }
  return interjections.map((line) => `- ${cleanInline(line)}`).join("\n");
}

/**
 * Builds the two-message chat payload for one rebuttal. Only the most recent
 * eight turns are included so tiny models do not drown in context.
 */
export function buildDebateMessages(input: BuildPromptInput): LlmMessage[] {
  const { topic, persona, history, interjections, turnNumber } = input;
  const opening = history.length === 0;
  const opponent = PERSONAS[persona.id === "pro" ? "con" : "pro"];
  const hasCurveball = interjections.length > 0;

  const system = [
    persona.systemPrompt,
    `DEBATE MOTION: "${cleanInline(topic)}"`,
    `Your opponent is ${opponent.name} (${opponent.side}).`,
    "OUTPUT RULES:",
    "- Reply in 2 to 3 short, complete, spoken sentences. Maximum 60 words.",
    "- Plain prose only: no markdown, bullets, emojis, quotation marks, labels, or stage directions.",
    "- Never concede the debate. Never mention being an AI, a model, or a prompt.",
    "- Do not repeat a previous argument verbatim.",
    opening
      ? "- Open with a bold position, give two concrete reasons, then challenge your opponent."
      : "- Answer the strongest point your opponent just made, then advance one new argument.",
    hasCurveball
      ? "- The audience has thrown in a curveball. Address it directly before advancing your case."
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const user = [
    `TRANSCRIPT SO FAR:\n${formatTranscript(history)}`,
    `AUDIENCE CURVEBALLS:\n${formatInterjections(interjections)}`,
    `YOUR TURN: ${turnNumber}, speaking as ${persona.name} (${persona.side}).`,
    opening
      ? "Deliver your opening statement now. Make it vivid and specific."
      : "Deliver your next rebuttal now. Sound like a person, not a press release.",
  ].join("\n\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

const MAX_SENTENCES = 3;
const MAX_WORDS = 72;

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

function stripSpeakerPrefixes(text: string): string {
  let value = text;
  let changed = true;
  while (changed) {
    changed = false;
    const next = value.replace(
      /^\s*(?:\[?\s*(?:pro|con|ava|rex|voss|calder)\s*\]?)\s*(?::|—|–|-)\s*/i,
      "",
    );
    if (next !== value) {
      changed = true;
      value = next;
    }
  }
  return value;
}

function trimToWordLimit(text: string): string {
  if (countWords(text) <= MAX_WORDS) {
    return text;
  }
  const words = text.split(/\s+/).slice(0, MAX_WORDS);
  return `${words.join(" ").replace(/[,;:\-–—]+$/, "")}…`;
}

/**
 * Turns a raw model completion into clean, speakable prose. This is also the
 * last line of defence against a model that decides to emit Markdown or a
 * screenplay instead of a debate turn.
 */
export function sanitizeTurnText(raw: string): string {
  let text = raw
    // Qwen3.x can leak a reasoning block even with thinking disabled.
    .replace(/<think\b[^>]*>[\s\S]*?<\/think\s*>/gi, " ")
    .replace(/<think\b[^>]*>[\s\S]*$/i, " ")
    .replace(/<\/think\s*>/gi, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*?([^*]+)\*\*?/g, "$1")
    .replace(/__?([^_]+)__?/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  text = stripSpeakerPrefixes(text);
  // Stage directions and bracketed asides are not speakable prose.
  text = text.replace(/\([^()]*\)/g, " ").replace(/\[[^[\]]*\]/g, " ");
  text = text.replace(/^[\s"“”'‘’]+|[\s"“”'‘’]+$/g, "");
  text = text.replace(/\s+/g, " ").trim();

  if (text.length === 0) {
    return "";
  }

  const matches = text.match(/[^.!?]+[.!?]+(?:["'”’)\]]+)?|[^.!?]+$/g) ?? [text];
  const sentences: string[] = [];
  for (const match of matches) {
    const sentence = match.trim();
    if (sentence.length === 0) {
      continue;
    }
    const nextLength = countWords(sentences.join(" ")) + countWords(sentence);
    if (sentences.length >= MAX_SENTENCES) {
      break;
    }
    if (sentences.length > 0 && nextLength > MAX_WORDS) {
      break;
    }
    sentences.push(sentence);
  }

  let result = sentences.join(" ").replace(/\s+/g, " ").trim();
  if (result.length === 0) {
    return "";
  }
  result = trimToWordLimit(result);
  if (!/[.!?…]$/.test(result)) {
    result = `${result}.`;
  }
  return result;
}

export function fallbackLine(speaker: SpeakerId, turnNumber: number): string {
  const lines = FALLBACK_LINES[speaker];
  const index = Math.abs(turnNumber) % lines.length;
  return lines[index] ?? lines[0] ?? "";
}
