import { CreateMLCEngine, type ChatCompletionMessageParam, type MLCEngine } from "@mlc-ai/web-llm";
import { KokoroTTS, type GenerateOptions } from "kokoro-js";

import { finalizeAudio } from "./audio-utils";
import { KOKORO_SAMPLE_RATE, TTS_MODEL_ID, TTS_MODEL_LABEL } from "./config";
import type {
  AudioResponse,
  CancelledResponse,
  ErrorResponse,
  GenerateRequest,
  GeneratedResponse,
  InitRequest,
  InterruptRequest,
  ProgressResponse,
  ReadyResponse,
  StatusResponse,
  SynthesizeRequest,
  WorkerRequest,
  WorkerResponse,
} from "./protocol";

interface WorkerScope {
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent<WorkerRequest>) => void): void;
}

const scope = self as unknown as WorkerScope;

type ReadyPayload = Omit<ReadyResponse, "requestId" | "type">;

let engine: MLCEngine | null = null;
let tts: KokoroTTS | null = null;
let initPromise: Promise<ReadyPayload> | null = null;
let currentSession = 0;
let interruptedSession = -1;
let taskChain: Promise<void> = Promise.resolve();

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message.slice(0, 400);
  }
  if (typeof error === "string") {
    return error.slice(0, 400);
  }
  return "Unknown worker error";
}

function post(response: WorkerResponse, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Dedicated workers have no target origin.
    scope.postMessage(response, transfer);
  } else {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Dedicated workers have no target origin.
    scope.postMessage(response);
  }
}

function postProgress(
  requestId: number,
  stage: ProgressResponse["stage"],
  progress: number,
  label: string,
): void {
  post({
    type: "progress",
    requestId,
    stage,
    progress: clamp01(progress),
    label: label.slice(0, 180),
  });
}

function postError(
  requestId: number | null,
  scopeName: ErrorResponse["scope"],
  message: string,
  fatal: boolean,
): void {
  post({ type: "error", requestId, scope: scopeName, message, fatal });
}

function postStatus(requestId: number | null, message: string): void {
  const response: StatusResponse = { type: "status", requestId, message };
  post(response);
}

function postCancelled(requestId: number, turnId: number): void {
  const response: CancelledResponse = { type: "cancelled", requestId, turnId };
  post(response);
}

function enqueue(task: () => Promise<void>): void {
  taskChain = taskChain.then(task).catch((error: unknown) => {
    postError(null, "worker", errorMessage(error), false);
  });
}

function canUseWebGpu(): boolean {
  const maybeNavigator = navigator as Navigator & { gpu?: GPU };
  return typeof maybeNavigator.gpu !== "undefined" && maybeNavigator.gpu !== null;
}

function acceptSession(session: number): boolean {
  if (session === interruptedSession) {
    return false;
  }
  if (session > currentSession) {
    currentSession = session;
  }
  return session === currentSession;
}

function isLive(session: number): boolean {
  return session === currentSession && session !== interruptedSession;
}

function toChatMessages(messages: GenerateRequest["messages"]): ChatCompletionMessageParam[] {
  return messages.map((message) => {
    if (message.role === "system") {
      return { role: "system", content: message.content };
    }
    if (message.role === "assistant") {
      return { role: "assistant", content: message.content };
    }
    return { role: "user", content: message.content };
  });
}

async function loadVoiceModel(requestId: number): Promise<{
  model: KokoroTTS | null;
  device: string;
  error: string | null;
}> {
  const devices: Array<"webgpu" | "wasm"> = canUseWebGpu() ? ["webgpu", "wasm"] : ["wasm"];
  let lastError: unknown = null;

  for (const device of devices) {
    try {
      postProgress(
        requestId,
        "tts",
        0.01,
        `Loading ${TTS_MODEL_LABEL} on ${device.toUpperCase()}…`,
      );
      const model = await KokoroTTS.from_pretrained(TTS_MODEL_ID, {
        dtype: "q8",
        device,
        progress_callback: (info: unknown) => {
          if (!info || typeof info !== "object") {
            return;
          }
          const record = info as Record<string, unknown>;
          const status = typeof record["status"] === "string" ? record["status"] : "progress";
          const progress = typeof record["progress"] === "number" ? record["progress"] : 0;
          const file = typeof record["file"] === "string" ? record["file"] : "";
          const label =
            status === "progress"
              ? `${TTS_MODEL_LABEL} · ${file || "downloading weights"}`
              : `${TTS_MODEL_LABEL} · ${status}`;
          postProgress(requestId, "tts", progress / 100, label);
        },
      });
      return { model, device, error: null };
    } catch (error) {
      lastError = error;
      postStatus(requestId, `${device.toUpperCase()} voice failed — trying a fallback…`);
    }
  }

  return { model: null, device: "unavailable", error: errorMessage(lastError) };
}

async function initialize(request: InitRequest): Promise<ReadyPayload> {
  postProgress(request.requestId, "llm", 0.01, "Waking the language model…");

  engine = await CreateMLCEngine(request.llmModel, {
    initProgressCallback: (report) => {
      postProgress(request.requestId, "llm", report.progress, report.text);
    },
  });

  postStatus(request.requestId, "Language model ready. Loading the neural voice…");
  const voice = await loadVoiceModel(request.requestId);
  tts = voice.model;

  postProgress(
    request.requestId,
    "tts",
    1,
    voice.model ? "Voice model ready." : "Voice fallback active.",
  );

  return {
    llmModel: request.llmModel,
    ttsModel: TTS_MODEL_ID,
    device: voice.device,
    ttsReady: voice.model !== null,
    ttsError: voice.error,
  };
}

function handleInit(request: InitRequest): void {
  enqueue(async () => {
    if (initPromise) {
      try {
        const ready = await initPromise;
        const response: ReadyResponse = { type: "ready", ...ready, requestId: request.requestId };
        post(response);
      } catch (error) {
        postError(request.requestId, "init", errorMessage(error), true);
      }
      return;
    }

    initPromise = initialize(request);
    try {
      const ready = await initPromise;
      const response: ReadyResponse = { type: "ready", ...ready, requestId: request.requestId };
      post(response);
      postStatus(
        request.requestId,
        "Local engine ready. No network calls are made during the debate.",
      );
    } catch (error) {
      initPromise = null;
      engine = null;
      postError(request.requestId, "init", errorMessage(error), true);
    }
  });
}

function handleGenerate(request: GenerateRequest): void {
  enqueue(async () => {
    if (!acceptSession(request.session)) {
      postCancelled(request.requestId, request.turnId);
      return;
    }

    const activeEngine = engine;
    if (!activeEngine) {
      postError(request.requestId, "generate", "The language model is not loaded yet.", true);
      return;
    }

    const startedAt = performance.now();
    let text = "";
    let tokens = 0;

    try {
      const stream = await activeEngine.chat.completions.create({
        messages: toChatMessages(request.messages),
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: request.maxTokens,
        temperature: request.temperature,
        top_p: request.topP,
        presence_penalty: 0.2,
        frequency_penalty: 0.25,
        stop: ["\nPRO:", "\nCON:", "\nAva:", "\nRex:"],
        // Qwen3.5 defaults to a long internal reasoning pass. Debate turns need
        // to land in the token budget, so keep the model in answer-only mode.
        extra_body: { enable_thinking: false },
      });

      for await (const chunk of stream) {
        if (!isLive(request.session)) {
          break;
        }
        const choice = chunk.choices[0];
        const delta = choice?.delta?.content ?? "";
        if (delta) {
          text += delta;
          tokens += 1;
          post({ type: "token", requestId: request.requestId, turnId: request.turnId, text });
        }
        if (chunk.usage) {
          tokens = chunk.usage.completion_tokens;
        }
      }
    } catch (error) {
      if (!isLive(request.session)) {
        postCancelled(request.requestId, request.turnId);
        return;
      }
      postError(request.requestId, "generate", errorMessage(error), false);
      return;
    }

    if (!isLive(request.session)) {
      postCancelled(request.requestId, request.turnId);
      return;
    }

    const elapsedMs = Math.max(1, performance.now() - startedAt);
    const response: GeneratedResponse = {
      type: "generated",
      requestId: request.requestId,
      turnId: request.turnId,
      text,
      tokens,
      tokensPerSecond: tokens / (elapsedMs / 1000),
    };
    post(response);
  });
}

function handleSynthesize(request: SynthesizeRequest): void {
  enqueue(async () => {
    if (!acceptSession(request.session)) {
      postCancelled(request.requestId, request.turnId);
      return;
    }

    const activeTts = tts;
    if (!activeTts) {
      postError(request.requestId, "tts", "The neural voice model is not available.", false);
      return;
    }

    try {
      const raw = await activeTts.generate(request.text, {
        voice: request.voice as NonNullable<GenerateOptions["voice"]>,
        speed: request.speed,
      });

      if (!isLive(request.session)) {
        postCancelled(request.requestId, request.turnId);
        return;
      }

      const sampleRate =
        Number.isFinite(raw.sampling_rate) && raw.sampling_rate > 0
          ? raw.sampling_rate
          : KOKORO_SAMPLE_RATE;
      const samples = finalizeAudio(raw.audio, sampleRate);
      const response: AudioResponse = {
        type: "audio",
        requestId: request.requestId,
        turnId: request.turnId,
        samples,
        sampleRate,
        duration: samples.length / sampleRate,
      };
      post(response, [samples.buffer]);
    } catch (error) {
      if (!isLive(request.session)) {
        postCancelled(request.requestId, request.turnId);
        return;
      }
      postError(request.requestId, "tts", errorMessage(error), false);
    }
  });
}

function handleInterrupt(request: InterruptRequest): void {
  interruptedSession = request.session;
  if (request.session === currentSession && engine) {
    void engine.interruptGenerate().catch(() => {
      // The engine may already be idle; nothing to clean up.
    });
  }
}

scope.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  switch (request.type) {
    case "init":
      handleInit(request);
      break;
    case "generate":
      handleGenerate(request);
      break;
    case "synthesize":
      handleSynthesize(request);
      break;
    case "interrupt":
      handleInterrupt(request);
      break;
  }
});
