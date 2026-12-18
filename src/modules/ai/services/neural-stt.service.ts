import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const ONNX_WHISPER_MODEL_ID =
  process.env.BENTO_STT_MODEL ||
  (process.env.NODE_ENV === "production" ? "Xenova/whisper-tiny" : "Xenova/whisper-base");

const WHISPER_HALLUCINATION_PATTERNS: RegExp[] = [
  /ghiền\s*mì\s*gõ/iu,
  /subscribe\s+cho\s+kênh/iu,
  /đăng\s*ký\s*kênh/iu,
  /cảm\s*ơn\s*(?:các\s*bạn|quý\s*vị)\s*đã\s*(?:xem|theo\s*dõi|lắng\s*nghe)/iu,
  /hẹn\s*gặp\s*lại\s*các\s*bạn\s*trong\s*(?:những\s*)?video/iu,
  /thank\s*you\s*for\s*watching/iu,
  /subtitles?\s+by/iu,
  /amara\.org/iu,
  /la\s*la\s*school/iu,
  /(?:đang|đăng)\s+mở\s+(?:biểu|bìu)\s+mẫu/iu,
  /đang\s+chuyển\s+sang\s+kiểm\s+tra/iu,
  /đang\s+(?:quay|lùi)\s+về\s+bước/iu,
  /mã\s+q\s*r\s+(?:cọc|vẫn\s+còn|đã\s+hết)/iu,
  /(\b\S+(?:\s+\S+){1,4})[,.\s]+\1[,.\s]+\1/iu,
  /^[\s.,!?;:…\-♪♫()[\]]+$/u
];

function decodeRiffWavToFloat32Mono16k(buf: Buffer): Float32Array | null {
  if (buf.length < 44) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }
  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 16000;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataLen = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const chunkBody = offset + 8;
    if (chunkId === "fmt " && chunkBody + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(chunkBody);
      numChannels = Math.max(1, buf.readUInt16LE(chunkBody + 2));
      sampleRate = Math.max(8000, buf.readUInt32LE(chunkBody + 4));
      bitsPerSample = buf.readUInt16LE(chunkBody + 14);
    } else if (chunkId === "data") {
      dataStart = chunkBody;
      dataLen = Math.min(chunkSize, buf.length - chunkBody);
      break;
    }
    offset = chunkBody + chunkSize + (chunkSize % 2);
  }

  if (dataStart < 0 || dataLen <= 0) return null;

  let mono: Float32Array;
  if (audioFormat === 3 && bitsPerSample === 32) {
    const frameCount = Math.floor(dataLen / (4 * numChannels));
    mono = new Float32Array(frameCount);
    for (let i = 0; i < frameCount; i += 1) {
      let sum = 0;
      for (let ch = 0; ch < numChannels; ch += 1) {
        sum += buf.readFloatLE(dataStart + (i * numChannels + ch) * 4);
      }
      mono[i] = sum / numChannels;
    }
  } else if (audioFormat === 1 && bitsPerSample === 16) {
    const frameCount = Math.floor(dataLen / (2 * numChannels));
    mono = new Float32Array(frameCount);
    for (let i = 0; i < frameCount; i += 1) {
      let sum = 0;
      for (let ch = 0; ch < numChannels; ch += 1) {
        sum += buf.readInt16LE(dataStart + (i * numChannels + ch) * 2) / 32768;
      }
      mono[i] = sum / numChannels;
    }
  } else {
    return null;
  }

  if (sampleRate === 16000) return mono;

  const ratio = sampleRate / 16000;
  const outLen = Math.max(1, Math.floor(mono.length / ratio));
  const resampled = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(mono.length - 1, idx0 + 1);
    const frac = srcPos - idx0;
    resampled[i] = mono[idx0] * (1 - frac) + mono[idx1] * frac;
  }
  return resampled;
}

function decodeCompressedViaFfmpeg(buf: Buffer): Float32Array | null {
  const tmpIn = path.join(os.tmpdir(), `bento_stt_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.bin`);
  try {
    fs.writeFileSync(tmpIn, buf);
    const pcmBuf = execFileSync(
      "ffmpeg",
      ["-y", "-i", tmpIn, "-ar", "16000", "-ac", "1", "-f", "f32le", "pipe:1"],
      { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 24 * 1024 * 1024 }
    );
    const aligned = Buffer.from(pcmBuf);
    return new Float32Array(aligned.buffer, aligned.byteOffset, Math.floor(aligned.byteLength / 4));
  } catch {
    return null;
  } finally {
    try {
      fs.unlinkSync(tmpIn);
    } catch {}
  }
}

function conditionSpeechWaveform(samples: Float32Array): { conditioned: Float32Array; hasSpeech: boolean } {
  if (!samples || samples.length < 1800) {
    return { conditioned: samples, hasSpeech: false };
  }
  let mean = 0;
  for (let i = 0; i < samples.length; i += 1) mean += samples[i];
  mean /= samples.length;

  let peak = 0;
  let sumSq = 0;
  let activeSamples = 0;
  const centered = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i] - mean;
    centered[i] = v;
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
    sumSq += v * v;
    if (abs > 0.011) activeSamples += 1;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (peak < 0.012 || rms < 0.0032 || activeSamples < 1050) {
    return { conditioned: centered, hasSpeech: false };
  }

  let firstActive = 0;
  let lastActive = centered.length - 1;
  const edgeThresh = Math.max(0.011, peak * 0.06);
  while (firstActive < centered.length && Math.abs(centered[firstActive]) < edgeThresh) {
    firstActive += 1;
  }
  while (lastActive > firstActive && Math.abs(centered[lastActive]) < edgeThresh) {
    lastActive -= 1;
  }
  const margin = 3520; // 220ms breathing margin at 16kHz
  const trimStart = Math.max(0, firstActive - margin);
  const trimEnd = Math.min(centered.length, lastActive + margin + 1);
  const trimmed = trimEnd - trimStart >= 2400 ? centered.subarray(trimStart, trimEnd) : centered;

  if (peak > 0.012 && peak < 0.65) {
    const gain = Math.min(5.2, 0.78 / peak);
    for (let i = 0; i < trimmed.length; i += 1) {
      trimmed[i] = Math.max(-0.98, Math.min(0.98, trimmed[i] * gain));
    }
  }
  return { conditioned: trimmed, hasSpeech: true };
}

function sanitizeWhisperVietnameseOutput(rawText: string): string {
  let text = String(rawText || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  for (const re of WHISPER_HALLUCINATION_PATTERNS) {
    if (re.test(text)) return "";
  }
  text = text
    .replace(/\btơi\s+(?=muốn|cần|đặt|đi|ở|tìm|chọn|lấy\b)/giu, "Tôi ")
    .replace(/\b(?:thầy\s+đổi|hai\s+nổi(?=\s+(?:căn\s*cước|cccd|số\s*điện\s*thoại|họ\s*tên|tên|email|ngày)))\b/giu, "Thay đổi")
    .replace(/\bcan\s+cước\b|\bcăn\s+(?:cướp|cứu)\b/giu, "căn cước")
    .replace(/\bbìu\s+mẫu\b/giu, "biểu mẫu")
    .replace(/\bmã\s+(?:quy\s+rờ|cư\s+rờ)\b/giu, "mã QR")
    .replace(/\btiếp\s+(?:tập|tụp|tộc)\b/giu, "tiếp tục")
    .replace(/\b(?:sát|xát)\s+(?:nhật|nhận)\b/giu, "xác nhận")
    .replace(/\bđặt\s+(?:ngai|ngây)\b/giu, "đặt ngay")
    .replace(/\b(?:vũng\s+(?:tầu|tào|tạo)|vủng\s+(?:tàu|tào)|dũng\s+(?:tàu|tào))\b/giu, "Vũng Tàu")
    .replace(
      /^\s*(?:tào|tầu)(?=\s+(?:\d|một|hai|ba|bốn|năm|sáu|người|khách|phòng|từ|ngày|mùng|cuối|đêm|giá|dưới|tầm)\b)/iu,
      "Vũng Tàu"
    )
    .replace(/\bđà\s+(?:nẳng|nãng)\b/giu, "Đà Nẵng")
    .replace(/\bđà\s+lạc\b/giu, "Đà Lạt")
    .replace(/\bphú\s+(?:quóc|quất)\b/giu, "Phú Quốc")
    .replace(/\bnha\s+chan\b/giu, "Nha Trang")
    .replace(/\bhọi\s+an\b/giu, "Hội An");
  const deduped = text.replace(/\b(\S+)(?:\s+\1){4,}\b/giu, "$1");
  return deduped.trim();
}

interface PendingWorkerJob {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export type SttWorkerState = "idle" | "loading" | "ready" | "down" | "unavailable";

export interface SttHealthSnapshot {
  engine: "mlx" | "onnx";
  state: SttWorkerState;
  ready: boolean;
  model: string;
  /** Latency of the worker's last idle keep-warm decode (ms, 0 = none yet). Cheap proxy for GPU/RAM health. */
  probeMs: number;
  probeAgeMs: number | null;
  /** Smoothed latency of real recognition jobs (ms). */
  ewmaLatencyMs: number;
  lastLatencyMs: number;
  consecutiveFailures: number;
  jobsOk: number;
  jobsFailed: number;
  restartAttempts: number;
}

// How long a final (end-of-turn) request may wait for a still-loading Metal worker before we answer
// "warming" instead of hanging the caller for minutes.
const STT_READY_WAIT_MS = Number(process.env.BENTO_STT_READY_WAIT_MS || 5000);
const STT_FINAL_JOB_TIMEOUT_MS = Number(process.env.BENTO_STT_FINAL_TIMEOUT_MS || 40000);
const STT_INTERIM_JOB_TIMEOUT_MS = Number(process.env.BENTO_STT_INTERIM_TIMEOUT_MS || 7000);
const STT_MAX_PENDING_FINALS = 2;
const STT_MAX_WORKER_RESTARTS = 5;

export class NeuralVietnameseSttService {
  private workerProc: ChildProcessWithoutNullStreams | null = null;
  private workerReadyPromise: Promise<boolean> | null = null;
  private workerDisabled = false;
  private workerState: SttWorkerState = "idle";
  private workerModel = "";
  private restartAttempts = 0;
  private nextRestartAllowedAt = 0;
  private lastProbeMs = 0;
  private lastProbeAt = 0;
  private lastLatencyMs = 0;
  private ewmaLatencyMs = 0;
  private consecutiveFailures = 0;
  private jobsOk = 0;
  private jobsFailed = 0;
  private pendingFinalJobs = 0;
  private reqCounter = 0;
  private readonly pendingJobs = new Map<string, PendingWorkerJob>();

  private onnxAsrPromise: Promise<any> | null = null;
  private inferQueue: Promise<unknown> = Promise.resolve();
  private activeInferences = 0;

  private resolveMlxPythonAndScript(): { pythonBin: string; workerScript: string } | null {
    if (process.platform !== "darwin") return null;
    const appRoot = path.resolve(__dirname, "../../../..");
    const pythonBin = path.join(appRoot, ".venv-ai/bin/python");
    const workerScript = path.join(appRoot, "ml/stt_worker.py");
    if (fs.existsSync(pythonBin) && fs.existsSync(workerScript)) {
      return { pythonBin, workerScript };
    }
    return null;
  }

  /**
   * True when the local Apple-Metal Whisper worker is the engine this host is meant to use.
   * In that case the in-process ONNX CPU Whisper is NOT used as a silent fallback: on an 8GB Mac it
   * balloons the Node process to ~1.8GB, thrashes swap and made a single request take 1-5 minutes,
   * which left the voice assistant deaf. Callers get a fast retryable answer instead.
   */
  private isMlxIntended(): boolean {
    if (process.env.BENTO_STT_ONNX_FALLBACK === "on") return false;
    return !this.workerDisabled && this.resolveMlxPythonAndScript() !== null;
  }

  private ensureMlxWorker(): Promise<boolean> {
    if (this.workerDisabled) return Promise.resolve(false);
    if (this.workerReadyPromise) return this.workerReadyPromise;
    if (Date.now() < this.nextRestartAllowedAt) return Promise.resolve(false);

    const paths = this.resolveMlxPythonAndScript();
    if (!paths) {
      this.workerDisabled = true;
      this.workerState = "unavailable";
      return Promise.resolve(false);
    }

    this.workerState = "loading";
    this.workerReadyPromise = new Promise<boolean>((resolveReady) => {
      let settledReady = false;
      const proc = spawn(paths.pythonBin, ["-u", paths.workerScript], {
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, PYTHONUNBUFFERED: "1" }
      });
      proc.unref();
      this.workerProc = proc;

      const rl = readline.createInterface({ input: proc.stdout });
      rl.on("line", (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) return;
        try {
          const msg = JSON.parse(trimmed);
          if (msg.ready && !settledReady) {
            settledReady = true;
            this.workerState = "ready";
            this.workerModel = String(msg.model || "");
            this.restartAttempts = 0;
            const warmMs = Number(msg.warm_ms || 0);
            if (warmMs > 0) {
              this.lastProbeMs = warmMs;
              this.lastProbeAt = Date.now();
            }
            resolveReady(true);
            return;
          }
          if (msg.heartbeat) {
            this.lastProbeMs = Number(msg.ms || 0);
            this.lastProbeAt = Date.now();
            return;
          }
          const jobId = String(msg.id || "");
          if (jobId && this.pendingJobs.has(jobId)) {
            const job = this.pendingJobs.get(jobId)!;
            this.pendingJobs.delete(jobId);
            clearTimeout(job.timer);
            if (msg.ok) {
              job.resolve(String(msg.text || ""));
            } else {
              job.reject(new Error(String(msg.error || "MLX STT error")));
            }
          }
        } catch {}
      });

      const failAll = (reason: string) => {
        if (this.workerProc === proc) {
          this.workerProc = null;
          this.workerReadyPromise = null;
          this.workerState = "down";
        }
        if (!settledReady) {
          settledReady = true;
          // Never disable the Metal worker for good on a single slow/failed cold start (that used to silently
          // push every later request onto the 1-5 minute CPU fallback). Back off and retry a few times.
          this.restartAttempts += 1;
          this.nextRestartAllowedAt = Date.now() + Math.min(60000, 4000 * 2 ** (this.restartAttempts - 1));
          if (this.restartAttempts >= STT_MAX_WORKER_RESTARTS) {
            this.workerDisabled = true;
            this.workerState = "unavailable";
          }
          resolveReady(false);
        }
        for (const [id, job] of this.pendingJobs.entries()) {
          this.pendingJobs.delete(id);
          clearTimeout(job.timer);
          job.reject(new Error(reason));
        }
      };

      proc.on("error", (err) => failAll(err.message));
      proc.on("exit", (code) => failAll(`MLX worker exited (${code ?? "null"})`));
    });

    return this.workerReadyPromise;
  }

  private async awaitWorkerReady(maxWaitMs: number): Promise<boolean> {
    const readyPromise = this.ensureMlxWorker();
    if (this.workerState === "ready" && this.workerProc) return true;
    if (maxWaitMs <= 0) return false;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        readyPromise,
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), maxWaitMs);
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private recordJobOutcome(ok: boolean, ms: number): void {
    if (ok) {
      this.jobsOk += 1;
      this.consecutiveFailures = 0;
      this.lastLatencyMs = ms;
      this.ewmaLatencyMs = this.ewmaLatencyMs > 0 ? Math.round(this.ewmaLatencyMs * 0.6 + ms * 0.4) : ms;
    } else {
      this.jobsFailed += 1;
      this.consecutiveFailures += 1;
    }
  }

  getHealth(): SttHealthSnapshot {
    const mlxPaths = this.resolveMlxPythonAndScript();
    const usesMlx = Boolean(mlxPaths) && !this.workerDisabled;
    const state: SttWorkerState = usesMlx ? this.workerState : "unavailable";
    return {
      engine: usesMlx ? "mlx" : "onnx",
      state,
      ready: usesMlx ? this.workerState === "ready" && Boolean(this.workerProc) : true,
      model: usesMlx ? this.workerModel : ONNX_WHISPER_MODEL_ID,
      probeMs: this.lastProbeMs,
      probeAgeMs: this.lastProbeAt > 0 ? Date.now() - this.lastProbeAt : null,
      ewmaLatencyMs: this.ewmaLatencyMs,
      lastLatencyMs: this.lastLatencyMs,
      consecutiveFailures: this.consecutiveFailures,
      jobsOk: this.jobsOk,
      jobsFailed: this.jobsFailed,
      restartAttempts: this.restartAttempts
    };
  }

  private async transcribeViaMlxWorker(
    conditioned: Float32Array,
    interim = false,
    readyWaitMs = 0
  ): Promise<{ ok: true; text: string } | { ok: false; reason: "unavailable" | "warming" | "timeout" | "error" }> {
    const ready = await this.awaitWorkerReady(readyWaitMs);
    if (!ready || !this.workerProc) {
      return { ok: false, reason: this.workerDisabled || this.workerState === "unavailable" ? "unavailable" : "warming" };
    }

    const tmpRaw = path.join(
      os.tmpdir(),
      `bento_f32_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.raw`
    );
    const bufView = Buffer.from(conditioned.buffer, conditioned.byteOffset, conditioned.byteLength);
    fs.writeFileSync(tmpRaw, bufView);

    const id = `stt_${++this.reqCounter}`;
    const startedAt = Date.now();
    try {
      const rawText = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pendingJobs.delete(id);
          reject(new Error("MLX STT timeout"));
        }, interim ? STT_INTERIM_JOB_TIMEOUT_MS : STT_FINAL_JOB_TIMEOUT_MS);
        this.pendingJobs.set(id, { resolve, reject, timer });
        this.workerProc!.stdin.write(`${JSON.stringify({ id, f32_path: tmpRaw, interim })}\n`);
      });
      if (!interim) this.recordJobOutcome(true, Date.now() - startedAt);
      return { ok: true, text: rawText };
    } catch (err) {
      if (!interim) this.recordJobOutcome(false, Date.now() - startedAt);
      return { ok: false, reason: /timeout/i.test(String((err as Error)?.message || "")) ? "timeout" : "error" };
    } finally {
      try {
        fs.unlinkSync(tmpRaw);
      } catch {}
    }
  }

  private async getOnnxPipeline(): Promise<any> {
    if (!this.onnxAsrPromise) {
      this.onnxAsrPromise = (async () => {
        const { pipeline } = await import("@huggingface/transformers");
        return pipeline("automatic-speech-recognition", ONNX_WHISPER_MODEL_ID, {
          dtype: "fp32",
          device: "cpu",
          cache_dir: path.resolve(process.env.AI_MODEL_CACHE || "ml/cache/models"),
          session_options: {
            intraOpNumThreads: 4,
            interOpNumThreads: 1
          }
        });
      })().catch((err) => {
        this.onnxAsrPromise = null;
        throw err;
      });
    }
    return this.onnxAsrPromise;
  }

  prewarm(): void {
    if (
      process.env.NODE_ENV === "test" ||
      process.execArgv.some((a) => a.startsWith("--test")) ||
      process.argv.some((a) => a.startsWith("--test"))
    ) {
      return;
    }
    // Only prewarm at boot when local Apple Metal GPU worker (.venv-ai + ml/stt_worker.py) is present,
    // or when explicitly requested via AI_STT_PREWARM=on. Never preload ONNX weights at boot on Render Free (512MB RAM)!
    if (this.resolveMlxPythonAndScript()) {
      void this.ensureMlxWorker();
    } else if (process.env.AI_STT_PREWARM === "on") {
      void this.getOnnxPipeline().catch(() => undefined);
    }
  }

  async transcribeAudioBuffer(
    audioBuf: Buffer,
    opts: { interim?: boolean } = {}
  ): Promise<{ text: string; durationMs: number; engine: string; retryable?: boolean }> {
    const startedAt = Date.now();
    const isInterim = Boolean(opts.interim);
    if (!audioBuf || audioBuf.length < 512) {
      return { text: "", durationMs: 0, engine: "none" };
    }

    const pcm = decodeRiffWavToFloat32Mono16k(audioBuf) ?? decodeCompressedViaFfmpeg(audioBuf);
    if (!pcm || pcm.length < 1800) {
      return { text: "", durationMs: Date.now() - startedAt, engine: "none" };
    }

    const clipped = pcm.length > 448000 ? pcm.subarray(pcm.length - 448000) : pcm;
    const { conditioned, hasSpeech } = conditionSpeechWaveform(clipped);
    if (!hasSpeech) {
      return { text: "", durationMs: Date.now() - startedAt, engine: "vad-silent" };
    }

    // Never allow live ?interim=1 previews to queue up behind an active GPU job or delay final turn recognition!
    if (isInterim && this.activeInferences > 0) {
      return { text: "", durationMs: Date.now() - startedAt, engine: "interim-skipped-busy" };
    }
    // Never pile up more than a couple of end-of-turn jobs behind a slow GPU: answer fast so the client can react.
    if (!isInterim && this.isMlxIntended() && this.pendingFinalJobs >= STT_MAX_PENDING_FINALS) {
      return { text: "", durationMs: Date.now() - startedAt, engine: "mlx-busy", retryable: true };
    }

    const runJob = async () => {
      this.activeInferences += 1;
      try {
        const mlx = await this.transcribeViaMlxWorker(conditioned, isInterim, isInterim ? 0 : STT_READY_WAIT_MS);
        if (mlx.ok) {
          return {
            text: sanitizeWhisperVietnameseOutput(mlx.text),
            durationMs: Date.now() - startedAt,
            engine: isInterim ? "mlx-whisper-turbo-interim" : "mlx-whisper-turbo-mixed4_8bit"
          };
        }
        if (this.isMlxIntended()) {
          return { text: "", durationMs: Date.now() - startedAt, engine: `mlx-${mlx.reason}`, retryable: true };
        }
        if (isInterim) {
          return { text: "", durationMs: Date.now() - startedAt, engine: "interim-skipped-no-worker" };
        }

        const asr = await this.getOnnxPipeline();
        const result = await asr(conditioned, {
          language: "vietnamese",
          task: "transcribe",
          chunk_length_s: 28,
          stride_length_s: 4,
          return_timestamps: false
        });
        const rawOut = typeof result === "string" ? result : String(result?.text ?? "");
        return {
          text: sanitizeWhisperVietnameseOutput(rawOut),
          durationMs: Date.now() - startedAt,
          engine: ONNX_WHISPER_MODEL_ID
        };
      } finally {
        this.activeInferences = Math.max(0, this.activeInferences - 1);
      }
    };

    if (!isInterim) this.pendingFinalJobs += 1;
    const next = this.inferQueue.then(runJob, runJob);
    this.inferQueue = next.then(() => undefined, () => undefined);
    try {
      return await next;
    } finally {
      if (!isInterim) this.pendingFinalJobs = Math.max(0, this.pendingFinalJobs - 1);
    }
  }
}

export const neuralVietnameseSttService = new NeuralVietnameseSttService();
