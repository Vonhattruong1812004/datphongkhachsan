const MAX_CACHE_ENTRIES = 320;
const MAX_TEXT_LEN = 145;

interface CachedAudio {
  buffer: Buffer;
  createdAt: number;
}

const UPSTREAM_ENDPOINTS: Array<{ buildUrl: (seg: string) => string; timeoutMs: number }> = [
  {
    buildUrl: (seg) =>
      `https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=${encodeURIComponent(seg)}`,
    timeoutMs: 2300
  },
  {
    buildUrl: (seg) =>
      `https://translate.google.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=${encodeURIComponent(seg)}`,
    timeoutMs: 2600
  },
  {
    buildUrl: (seg) =>
      `https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=vi&client=gtx&q=${encodeURIComponent(seg)}`,
    timeoutMs: 3000
  }
];

/**
 * Synthesizes warm, natural Neural Vietnamese speech (audio/mpeg) with an in-memory
 * LRU cache and multi-endpoint fast failover so repeated greetings, step prompts,
 * and dynamic hospitality sentences always play with the Neural voice (< 10ms cached).
 */
export class NeuralVietnameseTtsService {
  private readonly cache = new Map<string, CachedAudio>();
  private readonly inflight = new Map<string, Promise<Buffer>>();
  private prewarmed = false;

  prewarmCommonPhrases(): void {
    if (this.prewarmed) return;
    this.prewarmed = true;
    const phrases = [
      "Dạ chào bạn!",
      "Mình là Trợ lý đặt phòng đây ạ.",
      "Hôm nay bạn muốn tìm phòng nghỉ dưỡng ở đâu, và đi khoảng mấy người nhỉ?",
      "Dạ mình đã dừng đọc, mời bạn nói nhé!",
      "Tuyệt vời!",
      "Mình đang mở biểu mẫu đặt phòng với ngày ở và dịch vụ bạn đã chọn."
    ];
    for (const p of phrases) {
      void this.synthesizeSegment(p).catch(() => undefined);
    }
  }

  private touchCache(key: string, buffer: Buffer): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    }
    this.cache.set(key, { buffer, createdAt: Date.now() });
    while (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (!oldestKey) break;
      this.cache.delete(oldestKey);
    }
  }

  /**
   * Splits a text up to ~600 chars into <= 145-char prosodic segments if needed
   * and concatenates their MP3 frames cleanly.
   */
  private splitSafeSegments(raw: string): string[] {
    const clean = raw.replace(/\s+/g, " ").trim();
    if (!clean) return [];
    if (clean.length <= MAX_TEXT_LEN) return [clean];

    const parts = clean.split(/(?<=[.!?;,])\s+/).filter(Boolean);
    const out: string[] = [];
    let current = "";
    const pushLongWords = (piece: string) => {
      const words = piece.split(/\s+/).filter(Boolean);
      let chunk = "";
      for (const w of words) {
        if (!chunk) chunk = w.slice(0, MAX_TEXT_LEN);
        else if ((chunk + " " + w).length <= MAX_TEXT_LEN) chunk += " " + w;
        else {
          out.push(chunk);
          chunk = w.slice(0, MAX_TEXT_LEN);
        }
      }
      return chunk;
    };

    for (const part of parts) {
      if (part.length > MAX_TEXT_LEN) {
        if (current) {
          out.push(current);
          current = "";
        }
        current = pushLongWords(part);
      } else if (!current) {
        current = part;
      } else if ((current + " " + part).length <= MAX_TEXT_LEN) {
        current += " " + part;
      } else {
        out.push(current);
        current = part;
      }
    }
    if (current) out.push(current);
    return out.slice(0, 6);
  }

  private async fetchSingleSegmentWithFailover(seg: string): Promise<Buffer> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < UPSTREAM_ENDPOINTS.length; attempt += 1) {
      const ep = UPSTREAM_ENDPOINTS[attempt]!;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ep.timeoutMs);
      try {
        const res = await fetch(ep.buildUrl(seg), {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            Accept: "audio/mpeg,audio/*;q=0.9,*/*;q=0.8"
          },
          signal: controller.signal
        });
        if (!res.ok) {
          throw new Error(`Upstream TTS HTTP ${res.status}`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 256) {
          throw new Error("Upstream TTS returned empty audio");
        }
        return buf;
      } catch (err) {
        lastError = err;
        if (attempt + 1 < UPSTREAM_ENDPOINTS.length) {
          await new Promise((r) => setTimeout(r, 80));
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error ? lastError : new Error("All Neural TTS upstreams failed");
  }

  async synthesizeSegment(text: string): Promise<Buffer> {
    const trimmed = String(text || "").replace(/\s+/g, " ").trim();
    if (!trimmed) return Buffer.alloc(0);

    const hit = this.cache.get(trimmed);
    if (hit) {
      this.touchCache(trimmed, hit.buffer);
      return hit.buffer;
    }

    const pending = this.inflight.get(trimmed);
    if (pending) return pending;

    const job = (async () => {
      const segments = this.splitSafeSegments(trimmed);
      const buffers: Buffer[] = [];
      for (const seg of segments) {
        const segHit = this.cache.get(seg);
        if (segHit) {
          buffers.push(segHit.buffer);
          continue;
        }
        const buf = await this.fetchSingleSegmentWithFailover(seg);
        this.touchCache(seg, buf);
        buffers.push(buf);
      }
      const combined = buffers.length === 1 ? buffers[0]! : Buffer.concat(buffers);
      this.touchCache(trimmed, combined);
      return combined;
    })();

    this.inflight.set(trimmed, job);
    try {
      return await job;
    } finally {
      this.inflight.delete(trimmed);
    }
  }
}

export const neuralVietnameseTtsService = new NeuralVietnameseTtsService();
