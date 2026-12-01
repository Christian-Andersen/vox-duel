export type SpeakerId = "pro" | "con";

export type TranscriptSpeaker = SpeakerId | "you";

export interface DebateLine {
  speaker: SpeakerId;
  text: string;
}
