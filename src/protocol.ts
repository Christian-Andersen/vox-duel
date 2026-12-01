/**
 * Typed message protocol between the UI thread and the inference worker.
 * Every worker response carries the request id it answers, except broadcast
 * status + progress notifications.
 */

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface InitRequest {
  type: "init";
  requestId: number;
  llmModel: string;
}

export interface GenerateRequest {
  type: "generate";
  requestId: number;
  session: number;
  turnId: number;
  messages: LlmMessage[];
  maxTokens: number;
  temperature: number;
  topP: number;
}

export interface SynthesizeRequest {
  type: "synthesize";
  requestId: number;
  session: number;
  turnId: number;
  text: string;
  voice: string;
  speed: number;
}

export interface InterruptRequest {
  type: "interrupt";
  requestId: number;
  session: number;
}

export type WorkerRequest = InitRequest | GenerateRequest | SynthesizeRequest | InterruptRequest;

export type WorkerStage = "llm" | "tts";

export interface ProgressResponse {
  type: "progress";
  requestId: number;
  stage: WorkerStage;
  progress: number;
  label: string;
}

export interface ReadyResponse {
  type: "ready";
  requestId: number;
  llmModel: string;
  ttsModel: string;
  device: string;
  ttsReady: boolean;
  ttsError: string | null;
}

export interface TokenResponse {
  type: "token";
  requestId: number;
  turnId: number;
  text: string;
}

export interface GeneratedResponse {
  type: "generated";
  requestId: number;
  turnId: number;
  text: string;
  tokens: number;
  tokensPerSecond: number;
}

export interface AudioResponse {
  type: "audio";
  requestId: number;
  turnId: number;
  samples: Float32Array;
  sampleRate: number;
  duration: number;
}

export interface CancelledResponse {
  type: "cancelled";
  requestId: number;
  turnId: number | null;
}

export interface ErrorResponse {
  type: "error";
  requestId: number | null;
  scope: "init" | "generate" | "tts" | "worker";
  message: string;
  fatal: boolean;
}

export interface StatusResponse {
  type: "status";
  requestId: number | null;
  message: string;
}

export type WorkerResponse =
  | ProgressResponse
  | ReadyResponse
  | TokenResponse
  | GeneratedResponse
  | AudioResponse
  | CancelledResponse
  | ErrorResponse
  | StatusResponse;
