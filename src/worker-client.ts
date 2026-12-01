import type {
  AudioResponse,
  GenerateRequest,
  GeneratedResponse,
  InitRequest,
  InterruptRequest,
  ProgressResponse,
  ReadyResponse,
  StatusResponse,
  SynthesizeRequest,
  TokenResponse,
  WorkerRequest,
  WorkerResponse,
} from "./protocol";

export class CancelledError extends Error {
  constructor(message = "Request cancelled") {
    super(message);
    this.name = "CancelledError";
  }
}

export function isCancelledError(error: unknown): boolean {
  return error instanceof CancelledError;
}

interface PendingRequest {
  resolve: (response: WorkerResponse) => void;
  reject: (error: Error) => void;
  onProgress: ((progress: ProgressResponse) => void) | null;
  onToken: ((token: TokenResponse) => void) | null;
  session: number | null;
}

interface DispatchCallbacks {
  onProgress?: (progress: ProgressResponse) => void;
  onToken?: (token: TokenResponse) => void;
  session?: number;
}

/**
 * Small typed wrapper around the inference worker. The worker is only created
 * when the user asks to load models, so the initial page never downloads the
 * multi-megabyte inference bundles.
 */
export class InferenceWorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<number, PendingRequest>();
  private nextRequestId = 1;

  onStatus: ((message: StatusResponse) => void) | null = null;

  init(
    llmModel: string,
    onProgress?: (progress: ProgressResponse) => void,
  ): Promise<ReadyResponse> {
    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    const request: InitRequest = { type: "init", requestId, llmModel };
    const callbacks: DispatchCallbacks = onProgress ? { onProgress } : {};
    return this.dispatch<ReadyResponse>(request, callbacks);
  }

  generate(
    request: Omit<GenerateRequest, "type" | "requestId">,
    onToken?: (token: TokenResponse) => void,
  ): Promise<GeneratedResponse> {
    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    const message: GenerateRequest = { ...request, type: "generate", requestId };
    const callbacks: DispatchCallbacks = { session: request.session };
    if (onToken) {
      callbacks.onToken = onToken;
    }
    return this.dispatch<GeneratedResponse>(message, callbacks);
  }

  synthesize(request: Omit<SynthesizeRequest, "type" | "requestId">): Promise<AudioResponse> {
    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    const message: SynthesizeRequest = { ...request, type: "synthesize", requestId };
    return this.dispatch<AudioResponse>(message, { session: request.session });
  }

  cancelSession(session: number): void {
    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    const interrupt: InterruptRequest = { type: "interrupt", requestId, session };
    this.worker?.postMessage(interrupt);

    for (const [id, pending] of this.pending) {
      if (pending.session === session) {
        this.pending.delete(id);
        pending.reject(new CancelledError());
      }
    }
  }

  terminate(): void {
    const worker = this.worker;
    this.worker = null;
    worker?.terminate();
    this.rejectAll(new CancelledError("Inference worker terminated"));
  }

  private ensureWorker(): Worker {
    if (this.worker) {
      return this.worker;
    }

    const worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
      name: "vox-duel-inference",
    });
    worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
      this.handleMessage(event.data);
    });
    worker.addEventListener("error", (event: ErrorEvent) => {
      const message = event.message.length > 0 ? event.message : "Inference worker crashed";
      this.worker = null;
      worker.terminate();
      this.rejectAll(new Error(message));
    });
    worker.addEventListener("messageerror", () => {
      this.rejectAll(new Error("Could not deserialize an inference worker message"));
    });
    this.worker = worker;
    return worker;
  }

  private dispatch<T extends WorkerResponse>(
    request: WorkerRequest,
    callbacks: DispatchCallbacks,
  ): Promise<T> {
    const worker = this.ensureWorker();
    return new Promise<T>((resolve, reject) => {
      this.pending.set(request.requestId, {
        resolve: (response) => resolve(response as T),
        reject,
        onProgress: callbacks.onProgress ?? null,
        onToken: callbacks.onToken ?? null,
        session: callbacks.session ?? null,
      });
      try {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker messaging has no target origin.
        worker.postMessage(request);
      } catch (error) {
        this.pending.delete(request.requestId);
        reject(error instanceof Error ? error : new Error("Could not reach the inference worker"));
      }
    });
  }

  private handleMessage(response: WorkerResponse): void {
    if (response.type === "status") {
      this.onStatus?.(response);
      return;
    }

    if (response.type === "progress") {
      this.pending.get(response.requestId)?.onProgress?.(response);
      return;
    }

    if (response.type === "token") {
      this.pending.get(response.requestId)?.onToken?.(response);
      return;
    }

    if (response.type === "error") {
      if (response.requestId === null) {
        this.rejectAll(new Error(response.message));
        return;
      }
      const pending = this.pending.get(response.requestId);
      if (pending) {
        this.pending.delete(response.requestId);
        pending.reject(new Error(response.message));
      }
      return;
    }

    const pending = this.pending.get(response.requestId);
    if (!pending) {
      return;
    }
    this.pending.delete(response.requestId);

    if (response.type === "cancelled") {
      pending.reject(new CancelledError());
      return;
    }
    pending.resolve(response);
  }

  private rejectAll(error: Error): void {
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const request of pending) {
      request.reject(error);
    }
  }
}
