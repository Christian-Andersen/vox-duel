/** Model + runtime configuration shared by the UI and the worker. */

export const LLM_MODEL_ID = "Qwen3.5-0.8B-q4f16_1-MLC";
export const LLM_MODEL_LABEL = "Qwen3.5 0.8B · q4f16";
export const TTS_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const TTS_MODEL_LABEL = "Kokoro 82M";

export const MAX_TOKENS_PER_TURN = 120;
export const TURN_TEMPERATURE = 0.82;
export const TURN_TOP_P = 0.93;

export const KOKORO_SAMPLE_RATE = 24_000;
