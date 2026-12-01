import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base keeps the production bundle portable (GitHub Pages included).
  base: './',
  build: {
    target: 'es2022',
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    // These ship their own workers/WASM and must not be pre-bundled.
    exclude: ['@huggingface/transformers', 'kokoro-js', 'onnxruntime-web'],
  },
});
