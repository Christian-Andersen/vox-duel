import "./styles.css";
import { AudioEngine } from "./audio";
import { estimateSpeechMs } from "./audio-utils";
import {
  LLM_MODEL_ID,
  LLM_MODEL_LABEL,
  MAX_TOKENS_PER_TURN,
  TTS_MODEL_LABEL,
  TURN_TEMPERATURE,
  TURN_TOP_P,
} from "./config";
import {
  buildDebateMessages,
  fallbackLine,
  PERSONAS,
  PRESETS,
  sanitizeTurnText,
  type Preset,
  type PromptHistoryTurn,
} from "./personas";
import type { GeneratedResponse, ProgressResponse, TokenResponse } from "./protocol";
import { getReplayScript } from "./replay";
import { TurnQueue, type DebateTurn } from "./turn-queue";
import type { DebateLine, SpeakerId, TranscriptSpeaker } from "./types";
import { OrbVisualizer } from "./visualizer";
import { InferenceWorkerClient, isCancelledError } from "./worker-client";

type AppState =
  | "boot"
  | "idle"
  | "loading"
  | "ready"
  | "running"
  | "paused"
  | "replay"
  | "finished";
type AppMode = "idle" | "live" | "replay";
type ToastTone = "ok" | "warn" | "error";
type ComposingPhase = "thinking" | "writing" | "voicing";

interface Interjection {
  id: number;
  text: string;
}

interface Ui {
  capability: HTMLDivElement;
  capabilityText: HTMLSpanElement;
  replayBtn: HTMLButtonElement;
  fallbackReplayBtn: HTMLButtonElement;
  loadBtn: HTMLButtonElement;
  loadBtnLabel: HTMLSpanElement;
  topic: HTMLInputElement;
  presetRow: HTMLDivElement;
  loadProgress: HTMLDivElement;
  loadStage: HTMLElement;
  loadPct: HTMLElement;
  loadBar: HTMLElement;
  loadProgressbar: HTMLDivElement;
  loadDetail: HTMLElement;
  fallbackBanner: HTMLDivElement;
  initError: HTMLDivElement;
  initErrorText: HTMLSpanElement;
  fighters: Record<SpeakerId, HTMLElement>;
  status: Record<SpeakerId, HTMLElement>;
  caption: Record<SpeakerId, HTMLElement>;
  composing: Record<SpeakerId, HTMLDivElement>;
  composingText: Record<SpeakerId, HTMLElement>;
  orbs: Record<SpeakerId, HTMLCanvasElement>;
  transcript: HTMLDivElement;
  transcriptEmpty: HTMLParagraphElement;
  turnBadge: HTMLSpanElement;
  startBtn: HTMLButtonElement;
  pauseBtn: HTMLButtonElement;
  pauseLabel: HTMLElement;
  stopBtn: HTMLButtonElement;
  interjectForm: HTMLFormElement;
  interjectInput: HTMLInputElement;
  interjectBtn: HTMLButtonElement;
  telemetryEngine: HTMLElement;
  telemetryModel: HTMLElement;
  telemetryVoice: HTMLElement;
  telemetryTurn: HTMLElement;
  telemetryQueue: HTMLElement;
  telemetrySpeed: HTMLElement;
  toast: HTMLDivElement;
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing required element #${id}`);
  }
  return element as T;
}

function collectUi(): Ui {
  return {
    capability: byId<HTMLDivElement>("capability"),
    capabilityText: byId("capability-text"),
    replayBtn: byId<HTMLButtonElement>("replay-btn"),
    fallbackReplayBtn: byId<HTMLButtonElement>("fallback-replay-btn"),
    loadBtn: byId<HTMLButtonElement>("load-btn"),
    loadBtnLabel: byId("load-btn-label"),
    topic: byId<HTMLInputElement>("topic"),
    presetRow: byId<HTMLDivElement>("preset-row"),
    loadProgress: byId<HTMLDivElement>("load-progress"),
    loadStage: byId("load-stage"),
    loadPct: byId("load-pct"),
    loadBar: byId("load-bar"),
    loadProgressbar: byId<HTMLDivElement>("load-progressbar"),
    loadDetail: byId("load-detail"),
    fallbackBanner: byId<HTMLDivElement>("fallback-banner"),
    initError: byId<HTMLDivElement>("init-error"),
    initErrorText: byId("init-error-text"),
    fighters: {
      pro: byId<HTMLElement>("fighter-pro"),
      con: byId<HTMLElement>("fighter-con"),
    },
    status: {
      pro: byId("status-pro"),
      con: byId("status-con"),
    },
    caption: {
      pro: byId("caption-pro"),
      con: byId("caption-con"),
    },
    composing: {
      pro: byId<HTMLDivElement>("composing-pro"),
      con: byId<HTMLDivElement>("composing-con"),
    },
    composingText: {
      pro: byId("composing-text-pro"),
      con: byId("composing-text-con"),
    },
    orbs: {
      pro: byId<HTMLCanvasElement>("orb-pro"),
      con: byId<HTMLCanvasElement>("orb-con"),
    },
    transcript: byId<HTMLDivElement>("transcript"),
    transcriptEmpty: byId<HTMLParagraphElement>("transcript-empty"),
    turnBadge: byId("turn-badge"),
    startBtn: byId<HTMLButtonElement>("start-btn"),
    pauseBtn: byId<HTMLButtonElement>("pause-btn"),
    pauseLabel: byId("pause-label"),
    stopBtn: byId<HTMLButtonElement>("stop-btn"),
    interjectForm: byId<HTMLFormElement>("interject-form"),
    interjectInput: byId<HTMLInputElement>("interject-input"),
    interjectBtn: byId<HTMLButtonElement>("interject-btn"),
    telemetryEngine: byId("telemetry-engine"),
    telemetryModel: byId("telemetry-model"),
    telemetryVoice: byId("telemetry-voice"),
    telemetryTurn: byId("telemetry-turn"),
    telemetryQueue: byId("telemetry-queue"),
    telemetrySpeed: byId("telemetry-speed"),
    toast: byId<HTMLDivElement>("toast"),
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message.length > 0 ? error.message : error.name;
  }
  if (typeof error === "string" && error.length > 0) {
    return error;
  }
  return "Unknown error";
}

function isBusy(state: AppState): boolean {
  return state === "loading" || state === "running" || state === "paused" || state === "replay";
}

class VoxDuelApp {
  private readonly ui: Ui;
  private readonly audio = new AudioEngine();
  private readonly queue = new TurnQueue();
  private readonly visuals: Record<SpeakerId, OrbVisualizer>;
  private readonly presetButtons: Array<{ element: HTMLButtonElement; preset: Preset }> = [];
  private client = new InferenceWorkerClient();

  private state: AppState = "boot";
  private mode: AppMode = "idle";
  private session = 0;
  private turnCounter = 0;
  private spokenTurns = 0;
  private replayTotal = 0;
  private replayTitle = "";
  private debateTopic = "";
  private history: PromptHistoryTurn[] = [];
  private pendingInterjections: Interjection[] = [];
  private nextInterjectionId = 1;
  private generating: Promise<void> | null = null;
  private consecutiveErrors = 0;
  private lastTokensPerSecond = 0;

  private modelsReady = false;
  private ttsModelReady = false;
  private ttsReady = false;
  private loading = false;
  private loadFailed = false;
  private loadPercent = 0;
  private capabilityChecked = false;
  private webGpuSupported = false;
  private webGpuDetail = "";

  private activeSpeaker: SpeakerId | null = null;
  private toastTimer = 0;

  constructor() {
    this.ui = collectUi();
    this.visuals = {
      pro: new OrbVisualizer(
        this.ui.orbs.pro,
        "pro",
        { primary: PERSONAS.pro.color, secondary: "#a78bfa" },
        this.audio,
      ),
      con: new OrbVisualizer(
        this.ui.orbs.con,
        "con",
        { primary: PERSONAS.con.color, secondary: "#fbbf24" },
        this.audio,
      ),
    };

    this.attachClient();
    this.renderPresets();
    this.bindEvents();
    this.resetFighterUi();
    this.updatePresetSelection();
    this.setState("idle");
    this.visuals.pro.start();
    this.visuals.con.start();
    void this.detectCapability();
  }

  private attachClient(): void {
    this.client.onStatus = (message) => {
      if (this.loading) {
        this.ui.loadDetail.textContent = message.message;
      }
    };
  }

  private bindEvents(): void {
    this.ui.loadBtn.addEventListener("click", () => {
      void this.loadModels();
    });
    this.ui.replayBtn.addEventListener("click", () => {
      this.startReplay();
    });
    this.ui.fallbackReplayBtn.addEventListener("click", () => {
      this.startReplay();
    });
    this.ui.startBtn.addEventListener("click", () => {
      void this.handleStart();
    });
    this.ui.pauseBtn.addEventListener("click", () => {
      this.togglePause();
    });
    this.ui.stopBtn.addEventListener("click", () => {
      this.stopDebate(true);
    });
    this.ui.interjectForm.addEventListener("submit", (event) => {
      this.handleInterject(event);
    });
    this.ui.topic.addEventListener("input", () => {
      this.updatePresetSelection();
    });
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) {
        this.dispose();
      }
    });
  }

  private renderPresets(): void {
    for (const preset of PRESETS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chip";
      button.textContent = preset.label;
      button.dataset["preset"] = preset.id;
      button.addEventListener("click", () => {
        this.selectPreset(preset);
      });
      this.ui.presetRow.append(button);
      this.presetButtons.push({ element: button, preset });
    }
  }

  private selectPreset(preset: Preset): void {
    if (isBusy(this.state)) {
      return;
    }
    this.ui.topic.value = preset.topic;
    this.updatePresetSelection();
  }

  private updatePresetSelection(): void {
    const current = this.ui.topic.value.trim().toLowerCase();
    for (const item of this.presetButtons) {
      item.element.classList.toggle(
        "is-active",
        item.preset.topic.trim().toLowerCase() === current,
      );
    }
  }

  private async detectCapability(): Promise<void> {
    const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
    if (!window.isSecureContext) {
      this.webGpuSupported = false;
      this.webGpuDetail = "WebGPU requires a secure context (HTTPS or localhost).";
    } else if (!gpu) {
      this.webGpuSupported = false;
      this.webGpuDetail =
        "navigator.gpu is unavailable. Use a recent Chrome, Edge, or another WebGPU-capable browser.";
    } else {
      try {
        let adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
        if (!adapter) {
          adapter = await gpu.requestAdapter();
        }
        this.webGpuSupported = adapter !== null;
        this.webGpuDetail = adapter
          ? "A WebGPU adapter is available. Models will be generated locally."
          : "The browser reported WebGPU but returned no compatible adapter.";
      } catch (error) {
        this.webGpuSupported = false;
        this.webGpuDetail = `WebGPU adapter request failed: ${errorMessage(error)}`;
      }
    }

    this.capabilityChecked = true;
    this.applyCapability();
    this.setState(this.state === "boot" ? "idle" : this.state);
  }

  private applyCapability(): void {
    const supported = this.webGpuSupported;
    this.ui.capability.dataset["tone"] = supported ? "ok" : "warn";
    this.ui.capabilityText.textContent = supported ? "WebGPU ready" : "WebGPU unavailable";
    this.ui.capability.title = this.webGpuDetail;
    this.ui.fallbackBanner.hidden = supported;
    this.renderControls();
  }

  private handleProgress(progress: ProgressResponse): void {
    if (!this.loading) {
      return;
    }
    const stageBase = progress.stage === "llm" ? 0 : 0.72;
    const stageWeight = progress.stage === "llm" ? 0.72 : 0.28;
    const percent = Math.round((stageBase + progress.progress * stageWeight) * 100);
    this.loadPercent = percent;

    this.ui.loadProgress.hidden = false;
    this.ui.loadStage.textContent = progress.label;
    this.ui.loadPct.textContent = `${percent}%`;
    this.ui.loadBar.style.width = `${percent}%`;
    this.ui.loadProgressbar.setAttribute("aria-valuenow", String(percent));
    this.ui.loadDetail.textContent =
      progress.stage === "llm"
        ? "Language model · weights are cached after the first run."
        : "Neural voice · weights are cached after the first run.";
    this.renderControls();
  }

  private async loadModels(): Promise<void> {
    if (this.loading || this.modelsReady) {
      return;
    }
    if (!this.webGpuSupported) {
      this.showToast("WebGPU is not available. Play the demo replay instead.", "warn");
      return;
    }

    // Loading weights is a hard transition: stop any replay or debate that is
    // currently using the audio graph before the state switches to "loading".
    if (this.state === "running" || this.state === "paused" || this.state === "replay") {
      this.cancelActiveRun();
    }

    this.loading = true;
    this.loadFailed = false;
    this.loadPercent = 0;
    this.modelsReady = false;
    this.ttsModelReady = false;
    this.ttsReady = false;
    this.mode = "idle";

    this.ui.initError.hidden = true;
    this.ui.loadProgress.hidden = false;
    this.ui.loadStage.textContent = "Starting the local inference worker…";
    this.ui.loadPct.textContent = "0%";
    this.ui.loadBar.style.width = "0%";
    this.ui.loadProgressbar.setAttribute("aria-valuenow", "0");
    this.ui.loadDetail.textContent =
      "The first run downloads weights; later runs use your browser cache.";
    this.setState("loading");

    this.client.terminate();
    this.client = new InferenceWorkerClient();
    this.attachClient();

    try {
      const ready = await this.client.init(LLM_MODEL_ID, (progress) =>
        this.handleProgress(progress),
      );
      this.modelsReady = true;
      this.ttsModelReady = ready.ttsReady;
      this.ttsReady = ready.ttsReady;
      this.loading = false;
      this.loadPercent = 100;
      this.ui.loadProgress.hidden = true;
      this.ui.loadBar.style.width = "100%";
      this.ui.loadPct.textContent = "100%";
      this.setState("ready");

      if (ready.ttsReady) {
        const deviceNote = ready.device === "wasm" ? " (WASM fallback)" : "";
        this.showToast(
          `Local engine ready · ${LLM_MODEL_LABEL} + ${TTS_MODEL_LABEL}${deviceNote}`,
          "ok",
        );
      } else {
        const reason = ready.ttsError ? ` ${ready.ttsError}` : "";
        this.showToast(
          `Neural voice unavailable.${reason} Falling back to system speech for playback.`,
          "warn",
        );
      }
    } catch (error) {
      this.loading = false;
      this.loadFailed = true;
      this.modelsReady = false;
      this.ttsModelReady = false;
      this.ttsReady = false;
      this.ui.loadProgress.hidden = true;
      const message = errorMessage(error);
      this.ui.initError.hidden = false;
      this.ui.initErrorText.textContent = `${message} You can retry, or play the demo replay instead.`;
      this.showToast("Local engine failed to start. The demo replay is still available.", "error");
      this.setState("idle");
      this.client.terminate();
      this.client = new InferenceWorkerClient();
      this.attachClient();
    }
  }

  private async handleStart(): Promise<void> {
    if (this.state === "paused") {
      this.togglePause();
      return;
    }
    if (this.state === "running" || this.state === "replay" || this.state === "loading") {
      return;
    }
    if (!this.modelsReady) {
      if (this.webGpuSupported) {
        await this.loadModels();
      } else {
        this.showToast("Load the models first, or play the demo replay.", "warn");
      }
      return;
    }
    await this.startLiveDebate();
  }

  private async startLiveDebate(): Promise<void> {
    const topic = this.ui.topic.value.trim() || PRESETS[0]?.topic || "Tabs are better than spaces.";
    if (topic.length < 8) {
      this.showToast("Give the debate a more specific motion first.", "warn");
      this.ui.topic.focus();
      return;
    }

    this.cancelActiveRun();
    const session = this.session;

    this.mode = "live";
    this.debateTopic = topic;
    this.replayTitle = "";
    this.replayTotal = 0;
    this.turnCounter = 0;
    this.spokenTurns = 0;
    this.history = [];
    this.pendingInterjections = [];
    this.consecutiveErrors = 0;
    this.lastTokensPerSecond = 0;
    this.ttsReady = this.ttsModelReady;

    this.clearTranscript();
    this.resetFighterUi();
    this.addTranscriptNotice(`Motion · “${topic}”`, "motion");
    this.setState("running");

    try {
      await this.audio.ensureContext();
    } catch {
      this.showToast(
        "Web Audio is unavailable — captions and visualizers will still advance.",
        "warn",
      );
    }

    if (!this.isSessionActive(session)) {
      return;
    }
    void this.runLive(session);
  }

  private async runLive(session: number): Promise<void> {
    try {
      while (this.isSessionActive(session)) {
        await this.waitWhilePaused(session);
        if (!this.isSessionActive(session)) {
          break;
        }

        let turn = this.queue.takeNext();
        if (!turn) {
          await this.ensureNextTurn(session);
          if (!this.isSessionActive(session)) {
            break;
          }
          turn = this.queue.takeNext();
        }
        if (!turn) {
          break;
        }

        await this.waitWhilePaused(session);
        if (!this.isSessionActive(session)) {
          break;
        }

        this.spokenTurns += 1;
        this.setSpeaking(turn);
        this.appendTranscriptTurn(turn);
        this.updateTelemetry();

        const playback = this.playTurn(turn);
        this.startLookahead(session);
        await playback;
        if (!this.isSessionActive(session)) {
          break;
        }

        this.queue.completeActive(turn.id);
        this.setSpeaking(null);
      }
    } catch (error) {
      if (isCancelledError(error) || !this.isSessionActive(session)) {
        return;
      }
      this.handleGenerationError(error);
      if (this.isSessionActive(session)) {
        this.stopDebate(false);
      }
    }
  }

  private async ensureNextTurn(session: number): Promise<void> {
    if (!this.isSessionActive(session)) {
      return;
    }
    if (this.queue.upcomingCount > 0) {
      return;
    }
    if (this.generating) {
      await this.generating;
      return;
    }
    await this.beginGeneration(session);
  }

  private startLookahead(session: number): void {
    if (
      !this.isSessionActive(session) ||
      this.mode !== "live" ||
      this.generating ||
      this.queue.upcomingCount >= 1
    ) {
      return;
    }

    void this.beginGeneration(session).catch((error: unknown) => {
      if (isCancelledError(error) || !this.isSessionActive(session)) {
        return;
      }
      this.handleGenerationError(error);
    });
  }

  private beginGeneration(session: number): Promise<void> {
    const task = this.generateAndQueue(session);
    let tracked: Promise<void>;
    tracked = task.then(
      () => {
        if (this.generating === tracked) {
          this.generating = null;
        }
      },
      (error: unknown) => {
        if (this.generating === tracked) {
          this.generating = null;
        }
        throw error;
      },
    );
    this.generating = tracked;
    return tracked;
  }

  private async generateAndQueue(session: number): Promise<void> {
    if (!this.isSessionActive(session)) {
      return;
    }

    const index = this.turnCounter;
    const turnId = index + 1;
    const speaker: SpeakerId = index % 2 === 0 ? "pro" : "con";
    const persona = PERSONAS[speaker];
    const interjectionSnapshot = this.pendingInterjections.slice();
    const messages = buildDebateMessages({
      topic: this.debateTopic,
      persona,
      history: this.history,
      interjections: interjectionSnapshot.map((item) => item.text),
      turnNumber: turnId,
    });

    this.setComposing(speaker, "", "thinking");
    let generated: GeneratedResponse;
    try {
      generated = await this.client.generate(
        {
          session,
          turnId,
          messages,
          maxTokens: MAX_TOKENS_PER_TURN,
          temperature: TURN_TEMPERATURE,
          topP: TURN_TOP_P,
        },
        (token: TokenResponse) => {
          if (this.isSessionActive(session)) {
            this.setComposing(speaker, token.text, "writing");
          }
        },
      );
    } catch (error) {
      this.setComposing(speaker, null, null);
      throw error;
    }

    if (!this.isSessionActive(session)) {
      this.setComposing(speaker, null, null);
      return;
    }

    const text = sanitizeTurnText(generated.text) || fallbackLine(speaker, turnId);
    this.lastTokensPerSecond = generated.tokensPerSecond;
    this.consecutiveErrors = 0;
    this.history.push({ speaker, text });
    if (this.history.length > 12) {
      this.history.splice(0, this.history.length - 12);
    }

    let samples: Float32Array | null = null;
    let sampleRate = 0;
    let duration = estimateSpeechMs(text) / 1000;

    if (this.ttsReady) {
      this.setComposing(speaker, text, "voicing");
      try {
        const clip = await this.client.synthesize({
          session,
          turnId,
          text,
          voice: persona.voice.id,
          speed: persona.voice.speed,
        });
        if (!this.isSessionActive(session)) {
          this.setComposing(speaker, null, null);
          return;
        }
        samples = clip.samples;
        sampleRate = clip.sampleRate;
        duration = clip.duration;
      } catch (error) {
        if (isCancelledError(error)) {
          throw error;
        }
        this.ttsReady = false;
        this.showToast(
          "Neural voice failed — using system speech for the rest of this debate.",
          "warn",
        );
        this.updateTelemetry();
      }
    }

    if (!this.isSessionActive(session)) {
      this.setComposing(speaker, null, null);
      return;
    }

    this.queue.enqueue({
      speaker,
      voice: persona.voice.id,
      text,
      audioSamples: samples,
      sampleRate,
      duration,
      source: "live",
    });
    this.turnCounter = turnId;
    this.consumeInterjections(interjectionSnapshot.map((item) => item.id));
    this.setComposing(speaker, null, null);
    this.updateTelemetry();
  }

  private async playTurn(turn: DebateTurn): Promise<void> {
    if (turn.audioSamples && turn.audioSamples.length > 0 && turn.sampleRate > 0) {
      try {
        await this.audio.playPcm(turn.speaker, turn.audioSamples, turn.sampleRate);
        return;
      } catch (error) {
        this.showToast(`Audio playback failed: ${errorMessage(error)}`, "warn");
      }
    }

    try {
      await this.audio.speak(turn.speaker, turn.text, PERSONAS[turn.speaker].voice);
    } catch (error) {
      this.showToast(`Voice playback failed: ${errorMessage(error)}`, "warn");
    }
  }

  private handleGenerationError(error: unknown): void {
    if (isCancelledError(error)) {
      return;
    }
    if (this.state !== "running" && this.state !== "paused") {
      return;
    }

    this.consecutiveErrors += 1;
    this.showToast(`Local generation failed: ${errorMessage(error).slice(0, 170)}`, "error");

    if (this.consecutiveErrors >= 2) {
      this.addTranscriptNotice(
        "Local generation stopped after repeated errors. Retry the debate, or switch to the demo replay.",
        "error",
      );
      this.stopDebate(false);
    }
  }

  private consumeInterjections(ids: number[]): void {
    if (ids.length === 0) {
      return;
    }
    const consumed = new Set(ids);
    this.pendingInterjections = this.pendingInterjections.filter((item) => !consumed.has(item.id));
  }

  private startReplay(): void {
    if (this.loading) {
      this.showToast("The models are still loading. Try the replay in a moment.", "warn");
      return;
    }

    const topic = this.ui.topic.value.trim() || PRESETS[0]?.topic || "The case for local AI";
    const { script, matched } = getReplayScript(topic);

    this.cancelActiveRun();
    const session = this.session;

    this.mode = "replay";
    this.debateTopic = topic;
    this.replayTitle = script.title;
    this.replayTotal = script.lines.length;
    this.turnCounter = 0;
    this.spokenTurns = 0;
    this.history = [];
    this.pendingInterjections = [];
    this.consecutiveErrors = 0;
    this.lastTokensPerSecond = 0;

    this.clearTranscript();
    this.resetFighterUi();
    this.addTranscriptNotice(`Demo replay · ${script.title}`, "motion");
    if (!matched) {
      this.addTranscriptNotice(
        "Custom motion is not scripted, so the bundled local-AI debate is playing instead.",
        "notice",
      );
    }
    this.addTranscriptNotice(
      this.audio.speechSupported
        ? "Voice · on-device browser speech when available, otherwise timed captions. No model download required."
        : "Browser voices unavailable — timed captions and visualizers will play instead.",
      "notice",
    );
    this.setState("replay");
    // Create/resume the audio graph inside the click gesture so synthetic
    // visualizer energy and PCM playback have the best chance of starting.
    void this.audio.ensureContext().catch(() => undefined);
    void this.runReplay(script.lines, session);
  }

  private async runReplay(lines: readonly DebateLine[], session: number): Promise<void> {
    try {
      for (let index = 0; index < lines.length; index += 1) {
        await this.waitWhilePaused(session);
        if (!this.isSessionActive(session)) {
          return;
        }
        const line = lines[index];
        if (!line) {
          continue;
        }

        this.spokenTurns = index + 1;
        const turn: DebateTurn = {
          id: index + 1,
          speaker: line.speaker,
          voice: PERSONAS[line.speaker].voice.id,
          text: line.text,
          audioSamples: null,
          sampleRate: 0,
          duration: estimateSpeechMs(line.text) / 1000,
          source: "replay",
        };

        this.setSpeaking(turn);
        this.appendTranscriptTurn(turn);
        this.updateTelemetry();
        await this.playTurn(turn);
        if (!this.isSessionActive(session)) {
          return;
        }
        this.setSpeaking(null);
        await this.delay(260);
      }

      if (this.isSessionActive(session)) {
        this.finishDebate("replay");
      }
    } catch (error) {
      if (isCancelledError(error) || !this.isSessionActive(session)) {
        return;
      }
      this.showToast(`Replay failed: ${errorMessage(error)}`, "error");
      this.stopDebate(false);
    }
  }

  private finishDebate(mode: "live" | "replay"): void {
    this.setSpeaking(null);
    this.pendingInterjections = [];
    this.mode = mode;
    this.addTranscriptNotice(
      mode === "live"
        ? `Debate complete · ${this.spokenTurns} turns. Rematch, or change the motion above.`
        : "Demo replay complete. Play it again, or load the models for a live debate.",
      "notice",
    );
    this.setState("finished");
  }

  private togglePause(): void {
    if (this.state === "running" || this.state === "replay") {
      this.audio.pause();
      this.setState("paused");
      return;
    }
    if (this.state === "paused") {
      this.audio.resume();
      this.setState(this.mode === "replay" ? "replay" : "running");
    }
  }

  private stopDebate(notify: boolean): void {
    const wasActive =
      this.state === "running" || this.state === "paused" || this.state === "replay";
    const previousMode = this.mode;

    this.cancelActiveRun();
    this.mode = "idle";
    this.setState(this.modelsReady ? "ready" : "idle");

    if (notify && wasActive) {
      this.addTranscriptNotice(
        previousMode === "replay" ? "Replay stopped." : "Debate stopped.",
        "notice",
      );
    }
  }

  private cancelActiveRun(): void {
    const oldSession = this.session;
    this.session += 1;
    this.client.cancelSession(oldSession);
    this.audio.stop();
    this.queue.clear();
    this.pendingInterjections = [];
    this.generating = null;
    this.setSpeaking(null);
  }

  private handleInterject(event: Event): void {
    event.preventDefault();
    const text = this.ui.interjectInput.value.trim();
    if (text.length === 0) {
      return;
    }
    if (!(this.state === "running" || this.state === "paused") || this.mode !== "live") {
      this.showToast("Curveballs are available during a live debate.", "warn");
      return;
    }

    this.pendingInterjections.push({ id: this.nextInterjectionId, text });
    this.nextInterjectionId += 1;
    this.appendTranscriptEntry("you", text, "queued for the next generated turn");
    this.ui.interjectInput.value = "";
    this.showToast("Curveball queued — it will hit the next turn that starts generating.", "ok");
    if (this.state === "running") {
      this.startLookahead(this.session);
    }
    this.updateTelemetry();
  }

  private setState(next: AppState): void {
    this.state = next;
    document.body.dataset["state"] = next;
    this.renderControls();
    this.updateTelemetry();

    if (this.activeSpeaker) {
      if (next === "paused") {
        this.ui.status[this.activeSpeaker].textContent = "Paused";
      } else if (next === "running" || next === "replay") {
        this.ui.status[this.activeSpeaker].textContent = "Speaking";
      }
    }
  }

  private renderControls(): void {
    const busy = isBusy(this.state);
    this.ui.topic.disabled = busy;

    for (const item of this.presetButtons) {
      item.element.disabled = busy;
    }

    const loadDisabled =
      this.loading || this.modelsReady || !this.capabilityChecked || !this.webGpuSupported;
    this.ui.loadBtn.disabled = loadDisabled;

    let loadLabel = "Load Models (WebGPU)";
    if (this.modelsReady) {
      loadLabel = "Models ready ✓";
    } else if (this.loading) {
      loadLabel = `Loading ${this.loadPercent}%`;
    } else if (!this.capabilityChecked) {
      loadLabel = "Checking WebGPU…";
    } else if (!this.webGpuSupported) {
      loadLabel = "WebGPU unavailable";
    } else if (this.loadFailed) {
      loadLabel = "Retry loading models";
    }
    this.ui.loadBtnLabel.textContent = loadLabel;
    this.ui.loadBtn.title = this.modelsReady
      ? "Models are loaded and cached by this browser."
      : !this.capabilityChecked
        ? "Checking WebGPU support…"
        : !this.webGpuSupported
          ? "WebGPU is required for local generation."
          : this.loading
            ? "Downloading and compiling local weights…"
            : "Download once, then everything runs on this device.";

    this.ui.replayBtn.disabled = this.loading;
    this.ui.fallbackReplayBtn.disabled = this.loading;

    const canResume = this.state === "paused";
    const canStart =
      this.modelsReady &&
      (this.state === "idle" || this.state === "ready" || this.state === "finished");
    this.ui.startBtn.disabled = !(canStart || canResume);

    let startLabel = "Start debate";
    if (this.state === "paused") {
      startLabel = "Resume";
    } else if (this.state === "loading") {
      startLabel = "Loading…";
    } else if (this.state === "running") {
      startLabel = "Debating…";
    } else if (this.state === "replay") {
      startLabel = "Replaying…";
    } else if (this.state === "finished") {
      startLabel = this.mode === "live" ? "Rematch" : "Start debate";
    }
    this.ui.startBtn.textContent = startLabel;
    this.ui.startBtn.title = canStart || canResume ? "" : "Load the local models first.";

    const canPause = this.state === "running" || this.state === "paused" || this.state === "replay";
    this.ui.pauseBtn.disabled = !canPause;
    this.ui.pauseLabel.textContent = this.state === "paused" ? "Resume" : "Pause";

    this.ui.stopBtn.disabled = !(
      this.state === "running" ||
      this.state === "paused" ||
      this.state === "replay"
    );

    const canInterject =
      (this.state === "running" || this.state === "paused") &&
      this.mode === "live" &&
      this.modelsReady;
    this.ui.interjectInput.disabled = !canInterject;
    this.ui.interjectBtn.disabled = !canInterject;

    if (canInterject) {
      this.ui.interjectInput.placeholder = "Throw in a curveball… e.g. “But what about latency?”";
    } else if (this.loading) {
      this.ui.interjectInput.placeholder = "Models are loading…";
    } else if (this.mode === "replay") {
      this.ui.interjectInput.placeholder = "Interjections are available in live WebGPU debates.";
    } else if (this.state === "finished" || this.state === "ready") {
      this.ui.interjectInput.placeholder = "Start a live debate to throw curveballs.";
    } else {
      this.ui.interjectInput.placeholder = "Load the local models to interject.";
    }
  }

  private updateTelemetry(): void {
    const replaying = this.mode === "replay";
    const engine = replaying
      ? "Replay"
      : this.loading
        ? "WebGPU loading"
        : this.modelsReady
          ? "Local WebGPU"
          : this.webGpuSupported
            ? "WebGPU idle"
            : "Replay only";
    this.ui.telemetryEngine.textContent = engine;

    this.ui.telemetryModel.textContent = replaying
      ? this.replayTitle || "Bundled script"
      : this.modelsReady
        ? LLM_MODEL_LABEL
        : this.loading
          ? "Loading…"
          : "Not loaded";

    this.ui.telemetryVoice.textContent = replaying
      ? this.audio.speechSupported
        ? "Speech / captions"
        : "Captions only"
      : this.modelsReady
        ? this.ttsReady
          ? TTS_MODEL_LABEL
          : this.audio.speechSupported
            ? "Speech / captions"
            : "Captions only"
        : this.loading
          ? "Loading…"
          : "Not loaded";

    this.ui.telemetryTurn.textContent =
      this.mode === "replay"
        ? this.spokenTurns > 0
          ? `${this.spokenTurns} / ${this.replayTotal}`
          : "—"
        : this.mode === "live" && this.spokenTurns > 0
          ? `${this.spokenTurns}`
          : "—";

    let queueText: string;
    if (replaying) {
      queueText = "Bundled script";
    } else if (this.state === "paused") {
      queueText = "Paused";
    } else if (this.generating) {
      queueText = "Composing next";
    } else if (this.queue.upcomingCount > 0) {
      queueText = `${this.queue.upcomingCount} ready`;
    } else if (this.state === "running") {
      queueText = "Filling…";
    } else {
      queueText = "Empty";
    }
    if (this.pendingInterjections.length > 0) {
      queueText = `${queueText} · ${this.pendingInterjections.length} curve`;
    }
    this.ui.telemetryQueue.textContent = queueText;

    this.ui.telemetrySpeed.textContent =
      this.mode === "live" && this.lastTokensPerSecond > 0
        ? `${this.lastTokensPerSecond.toFixed(1)} tok/s`
        : "—";

    this.ui.turnBadge.textContent =
      this.spokenTurns > 0 ? `#${String(this.spokenTurns).padStart(2, "0")}` : "—";
  }

  private setComposing(
    speaker: SpeakerId,
    text: string | null,
    phase: ComposingPhase | null,
  ): void {
    const box = this.ui.composing[speaker];
    const label = this.ui.composingText[speaker];

    if (text === null || phase === null) {
      box.hidden = true;
      label.textContent = "";
      if (this.activeSpeaker !== speaker) {
        this.ui.status[speaker].textContent = "Standby";
      }
      return;
    }

    box.hidden = false;
    if (phase === "thinking") {
      label.textContent = "Thinking…";
    } else if (phase === "voicing") {
      label.textContent = `Voicing · ${text}`;
    } else {
      label.textContent = text.length > 0 ? text : "Composing…";
    }

    if (this.activeSpeaker === speaker) {
      this.ui.status[speaker].textContent = "Speaking";
    } else {
      this.ui.status[speaker].textContent = phase === "voicing" ? "Voicing" : "Composing";
    }
  }

  private setSpeaking(turn: DebateTurn | null): void {
    for (const id of ["pro", "con"] as const) {
      this.ui.fighters[id].classList.remove("is-speaking", "is-listening");
    }

    if (!turn) {
      this.activeSpeaker = null;
      for (const id of ["pro", "con"] as const) {
        this.ui.status[id].textContent = "Standby";
      }
      return;
    }

    const speaker = turn.speaker;
    const other: SpeakerId = speaker === "pro" ? "con" : "pro";
    this.activeSpeaker = speaker;
    this.ui.fighters[speaker].classList.add("is-speaking");
    this.ui.fighters[other].classList.add("is-listening");
    this.ui.status[speaker].textContent = "Speaking";
    this.ui.status[other].textContent = "Listening";
    this.ui.composing[speaker].hidden = true;

    const caption = this.ui.caption[speaker];
    caption.textContent = turn.text;
    caption.classList.add("has-line");
  }

  private appendTranscriptTurn(turn: DebateTurn): void {
    this.appendTranscriptEntry(
      turn.speaker,
      turn.text,
      turn.source === "replay" ? "demo replay" : null,
    );
  }

  private appendTranscriptEntry(
    speaker: TranscriptSpeaker,
    text: string,
    note: string | null = null,
  ): void {
    const stick = this.shouldStickTranscript();
    const article = document.createElement("article");
    article.className = `entry entry--${speaker}`;

    const header = document.createElement("div");
    header.className = "entry-head";

    const tag = document.createElement("span");
    tag.className = "entry-tag";
    if (speaker === "you") {
      tag.textContent = "You · curveball";
    } else {
      const persona = PERSONAS[speaker];
      tag.textContent = `${persona.name} · ${persona.side}`;
    }
    header.append(tag);

    if (note) {
      const noteElement = document.createElement("span");
      noteElement.className = "entry-note";
      noteElement.textContent = note;
      header.append(noteElement);
    }

    const body = document.createElement("p");
    body.className = "entry-text";
    body.textContent = text;

    article.append(header, body);
    this.ui.transcript.append(article);
    this.ui.transcriptEmpty.hidden = true;
    this.scrollTranscript(stick);
  }

  private addTranscriptNotice(text: string, tone: "motion" | "notice" | "error"): void {
    const stick = this.shouldStickTranscript();
    const article = document.createElement("article");
    article.className = `entry entry--notice entry--${tone}`;
    const body = document.createElement("p");
    body.className = "entry-text";
    body.textContent = text;
    article.append(body);
    this.ui.transcript.append(article);
    this.ui.transcriptEmpty.hidden = true;
    this.scrollTranscript(stick);
  }

  private shouldStickTranscript(): boolean {
    const element = this.ui.transcript;
    return element.scrollHeight - element.scrollTop - element.clientHeight < 150;
  }

  private scrollTranscript(stick: boolean): void {
    if (stick) {
      this.ui.transcript.scrollTop = this.ui.transcript.scrollHeight;
    }
  }

  private clearTranscript(): void {
    for (const child of Array.from(this.ui.transcript.children)) {
      if (child !== this.ui.transcriptEmpty) {
        child.remove();
      }
    }
    this.ui.transcriptEmpty.hidden = false;
  }

  private resetFighterUi(): void {
    this.activeSpeaker = null;
    for (const id of ["pro", "con"] as const) {
      this.ui.fighters[id].classList.remove("is-speaking", "is-listening");
      this.ui.status[id].textContent = "Standby";
      this.ui.composing[id].hidden = true;
      this.ui.composingText[id].textContent = "";
      this.setCaptionPlaceholder(
        id,
        id === "pro" ? "Waiting for the opening argument…" : "Preparing the counterargument…",
      );
    }
    this.ui.turnBadge.textContent = "—";
  }

  private setCaptionPlaceholder(speaker: SpeakerId, text: string): void {
    const placeholder = document.createElement("span");
    placeholder.className = "caption-placeholder";
    placeholder.textContent = text;
    const caption = this.ui.caption[speaker];
    caption.replaceChildren(placeholder);
    caption.classList.remove("has-line");
  }

  private isSessionActive(session: number): boolean {
    if (this.session !== session) {
      return false;
    }
    return this.state === "running" || this.state === "paused" || this.state === "replay";
  }

  private async waitWhilePaused(session: number): Promise<void> {
    while (this.isSessionActive(session) && this.state === "paused") {
      await this.delay(120);
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      window.setTimeout(resolve, ms);
    });
  }

  private showToast(message: string, tone: ToastTone): void {
    window.clearTimeout(this.toastTimer);
    this.ui.toast.hidden = false;
    this.ui.toast.dataset["tone"] = tone;
    this.ui.toast.textContent = message;
    this.toastTimer = window.setTimeout(
      () => {
        this.ui.toast.hidden = true;
      },
      tone === "error" ? 7_000 : 5_000,
    );
  }

  private dispose(): void {
    this.cancelActiveRun();
    this.client.terminate();
    this.audio.dispose();
    this.visuals.pro.dispose();
    this.visuals.con.dispose();
  }
}

const app = new VoxDuelApp();
void app;
