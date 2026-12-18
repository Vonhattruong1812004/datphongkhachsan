import assert from "node:assert/strict";
import test from "node:test";
import { NeuralVietnameseSttService } from "./neural-stt.service";

/** 16 kHz mono 16-bit WAV carrying a loud 220 Hz tone + harmonics, so it passes the speech gate. */
function makeSpeechLikeWav(seconds = 1.2): Buffer {
  const sampleRate = 16000;
  const n = Math.floor(sampleRate * seconds);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) {
    const t = i / sampleRate;
    const v = 0.35 * Math.sin(2 * Math.PI * 220 * t) + 0.18 * Math.sin(2 * Math.PI * 440 * t) + 0.08 * Math.sin(2 * Math.PI * 880 * t);
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buf;
}

function makeSilentWav(seconds = 1): Buffer {
  const wav = makeSpeechLikeWav(seconds);
  wav.fill(0, 44);
  return wav;
}

/** A service whose "Metal worker" can never start (nonexistent interpreter) but is still the intended engine. */
function makeBrokenMlxService() {
  const svc = new NeuralVietnameseSttService() as any;
  svc.resolveMlxPythonAndScript = () => ({ pythonBin: "/nonexistent/python", workerScript: "/nonexistent/stt_worker.py" });
  let onnxCalls = 0;
  svc.getOnnxPipeline = async () => {
    onnxCalls += 1;
    return async () => ({ text: "tôi muốn đặt phòng ở vũng tàu" });
  };
  return { svc: svc as NeuralVietnameseSttService, raw: svc, onnxCalls: () => onnxCalls };
}

test("silent audio is rejected by the speech gate without touching any engine", async () => {
  const { svc, onnxCalls } = makeBrokenMlxService();
  const out = await svc.transcribeAudioBuffer(makeSilentWav());
  assert.equal(out.engine, "vad-silent");
  assert.equal(out.text, "");
  assert.equal(onnxCalls(), 0);
});

test("when the Metal worker is the intended engine but not ready, answer fast + retryable instead of falling back to CPU Whisper", async () => {
  const { svc, onnxCalls } = makeBrokenMlxService();
  const startedAt = Date.now();
  const out = await svc.transcribeAudioBuffer(makeSpeechLikeWav());
  assert.equal(out.retryable, true);
  assert.match(out.engine, /^mlx-/);
  assert.equal(out.text, "");
  assert.equal(onnxCalls(), 0, "in-process ONNX Whisper must not be loaded on a Metal host (it caused 1-5 minute hangs)");
  assert.ok(Date.now() - startedAt < 4000, "must not hang while the worker is unavailable");
});

test("interim previews never wait for or fall back to a cold worker", async () => {
  const { svc, onnxCalls } = makeBrokenMlxService();
  const startedAt = Date.now();
  const out = await svc.transcribeAudioBuffer(makeSpeechLikeWav(), { interim: true });
  assert.equal(out.text, "");
  assert.equal(onnxCalls(), 0);
  assert.ok(Date.now() - startedAt < 1500);
});

test("health snapshot reports a loading/down Metal worker as not ready", async () => {
  const { svc } = makeBrokenMlxService();
  await svc.transcribeAudioBuffer(makeSpeechLikeWav());
  const health = svc.getHealth();
  assert.equal(health.engine, "mlx");
  assert.equal(health.ready, false);
  assert.ok(["loading", "down"].includes(health.state));
  assert.ok(health.restartAttempts >= 1);
});

test("after repeated worker start failures the service stops pretending and the ONNX engine takes over", async () => {
  const { svc, raw, onnxCalls } = makeBrokenMlxService();
  raw.restartAttempts = 4; // one more failed start reaches the cap
  raw.nextRestartAllowedAt = 0;
  const first = await svc.transcribeAudioBuffer(makeSpeechLikeWav());
  assert.equal(first.retryable, undefined, "capped worker => ONNX path, not a retryable mlx answer");
  assert.match(first.text, /vũng tàu/i);
  assert.equal(onnxCalls(), 1);
  const health = svc.getHealth();
  assert.equal(health.engine, "onnx");
  assert.equal(health.ready, true);
});

test("on hosts without a Metal worker (e.g. Render) the ONNX engine stays the primary engine", async () => {
  const svc = new NeuralVietnameseSttService() as any;
  svc.resolveMlxPythonAndScript = () => null;
  svc.getOnnxPipeline = async () => async () => ({ text: "xin chào" });
  const out = await (svc as NeuralVietnameseSttService).transcribeAudioBuffer(makeSpeechLikeWav());
  assert.equal(out.text.toLowerCase(), "xin chào");
  assert.equal(out.retryable, undefined);
  const health = (svc as NeuralVietnameseSttService).getHealth();
  assert.equal(health.engine, "onnx");
  assert.equal(health.state, "unavailable");
});
