# Vox Duel

Two AI personas debate a motion head-to-head — generated and voiced entirely inside your browser.

- **Local LLM** via [`@mlc-ai/web-llm`](https://github.com/mlc-ai/web-llm) + WebGPU
- **Neural TTS** via [`kokoro-js`](https://github.com/hexgrad/kokoro) (WebGPU, with a WASM fallback)
- **Zero backend, zero API keys** — prompts and audio never leave the device
- **Demo replay** works without WebGPU, using on-device browser speech or timed captions

## Quick start

```bash
npm install
npm run dev
```

Open the local URL in a WebGPU-capable Chromium browser, then click **Load Models (WebGPU)**. The first run downloads the model weights; later runs use the browser cache. **Start** opens an open-ended debate that keeps alternating turns until you press **Stop**.

| Command           | What it does                              |
| ----------------- | ----------------------------------------- |
| `npm run dev`     | Vite dev server                           |
| `npm run build`   | Type-check with `tsc --noEmit`, then build |
| `npm run preview` | Serve the production build locally        |
| `npm test`        | Run the Vitest suite                      |
| `npm run lint`    | Run oxlint (warnings are errors)          |
| `npm run format`  | Format `src` and `test` with oxfmt        |
| `npm run check`   | Lint, build, and test in one pass         |

## How it works

- `src/main.ts` owns the app state machine, the 1-turn lookahead queue, playback, captions, and telemetry.
- `src/worker.ts` runs WebLLM generation and Kokoro synthesis off the main thread.
- `src/audio.ts` plays PCM through Web Audio, with per-speaker analysers plus system-speech and silent fallbacks.
- `src/visualizer.ts` renders the two reactive orb canvases from live analyser/synthetic energy.
- `src/replay.ts` bundles a complete debate for every preset motion plus a generic custom-topic replay.

The worker is created lazily on **Load Models**, so the initial page never downloads the multi-megabyte inference bundles.

## GitHub Pages

The Vite config uses `base: './'`, so the production build is portable to any subpath, including a project Pages site. The included workflow at `.github/workflows/deploy.yml` builds the app and publishes `dist` whenever `main` is updated.

In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**.

## Browser support

- **Live debate:** Chrome/Edge 113+ (or another browser with a usable WebGPU adapter).
- **Replay fallback:** any modern browser. With no speech voices it plays timed captions and synthetic visualizer energy.

No prompts, transcript text, or generated audio are sent to an external API. Model weights are fetched once from Hugging Face and cached by the browser.
