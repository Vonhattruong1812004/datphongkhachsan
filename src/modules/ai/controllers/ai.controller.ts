import type { Request, Response } from "express";
import { ROLE_REDIRECTS } from "../../../shared/constants/roles";
import { AIService } from "../services/ai.service";
import { aiChatHistoryService } from "../services/ai-chat-history.service";
import { neuralVietnameseSttService } from "../services/neural-stt.service";
import { neuralVietnameseTtsService } from "../services/neural-tts.service";

const aiService = new AIService();
neuralVietnameseTtsService.prewarmCommonPhrases();
neuralVietnameseSttService.prewarm();

export async function renderConciergePage(_req: Request, res: Response) {
  return res.render("ai/concierge", {
    title: "AI hỗ trợ đặt phòng"
  });
}

export async function renderAnalyticsPage(req: Request, res: Response) {
  const payload = await aiService.analytics();
  const backHref = ROLE_REDIRECTS[req.session.user?.maVaiTro ?? 0] ?? "/dashboard/admin";
  return res.render("ai/analytics", {
    title: "Theo dõi AI hỗ trợ đặt phòng",
    payload,
    backHref
  });
}

export async function conciergeApi(req: Request, res: Response) {
  const payload = await aiService.buildConciergeResponse(req.body, req.session.user ?? null);
  return res.json({
    ok: true,
    message: "AI ho tro dat phong da phan tich xong.",
    data: payload
  });
}

export async function listAiHistoryApi(req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  const accountId = Number(req.session.user?.maTaiKhoan ?? 0);
  if (!(accountId > 0)) {
    return res.json({
      ok: true,
      authenticated: false,
      sessions: []
    });
  }
  const sessions = await aiChatHistoryService.listSessions(accountId);
  return res.json({
    ok: true,
    authenticated: true,
    sessions
  });
}

export async function saveAiHistoryApi(req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  const accountId = Number(req.session.user?.maTaiKhoan ?? 0);
  if (!(accountId > 0)) {
    return res.status(401).json({
      ok: false,
      message: "Cần đăng nhập để lưu lịch sử trò chuyện."
    });
  }
  const saved = await aiChatHistoryService.upsertSession(accountId, req.body ?? {});
  return res.json({
    ok: true,
    session: saved
  });
}

export async function deleteAiHistorySessionApi(req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  const accountId = Number(req.session.user?.maTaiKhoan ?? 0);
  if (!(accountId > 0)) {
    return res.status(401).json({
      ok: false,
      message: "Cần đăng nhập để xóa lịch sử trò chuyện."
    });
  }
  const sessionId = String(req.params.sessionId || "").trim();
  const deleted = await aiChatHistoryService.deleteSession(accountId, sessionId);
  return res.json({
    ok: true,
    deleted
  });
}

export async function clearAiHistoryApi(req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  const accountId = Number(req.session.user?.maTaiKhoan ?? 0);
  if (!(accountId > 0)) {
    return res.status(401).json({
      ok: false,
      message: "Cần đăng nhập để xóa lịch sử trò chuyện."
    });
  }
  await aiChatHistoryService.clearAllSessions(accountId);
  return res.json({
    ok: true
  });
}

export async function synthesizeVietnameseTtsApi(req: Request, res: Response) {
  const rawText = String(req.query.q ?? "").trim().slice(0, 600);
  if (!rawText) {
    return res.status(400).json({ ok: false, message: "Thiếu nội dung giọng đọc." });
  }
  try {
    const mp3Buffer = await neuralVietnameseTtsService.synthesizeSegment(rawText);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Length", String(mp3Buffer.length));
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.send(mp3Buffer);
  } catch {
    return res.status(502).json({ ok: false, message: "Chưa tải được luồng âm thanh neural." });
  }
}

export async function transcribeVietnameseSttApi(req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  const bodyBuf = Buffer.isBuffer(req.body) ? req.body : null;
  if (!bodyBuf || bodyBuf.length < 256) {
    return res.json({ ok: true, text: "", durationMs: 0, engine: "empty" });
  }
  try {
    const isInterim = req.query.interim === "1";
    const result = await neuralVietnameseSttService.transcribeAudioBuffer(bodyBuf, { interim: isInterim });
    if (result.retryable) {
      // Local Whisper is still loading / busy / timed out: answer fast so the voice HUD can react
      // (retry, switch engine, tell the user) instead of leaving the mic deaf while the request hangs.
      return res.status(503).json({
        ok: false,
        text: "",
        engine: result.engine,
        retryable: true,
        durationMs: result.durationMs,
        message: "Bộ nhận giọng cục bộ đang bận hoặc đang khởi động."
      });
    }
    return res.json({
      ok: true,
      text: result.text,
      durationMs: result.durationMs,
      engine: result.engine
    });
  } catch {
    return res.status(502).json({
      ok: false,
      text: "",
      message: "Chưa nhận diện được luồng âm thanh."
    });
  }
}

export async function sttHealthApi(_req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  return res.json({ ok: true, ...neuralVietnameseSttService.getHealth() });
}

const VOICE_DIAG_RING_MAX = 300;
const voiceDiagRing: Array<{ at: string; e: string; s: string; d: string }> = [];

export async function voiceClientDiagApi(req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  // Dev-only observability: keep the last client voice events in memory so "the mic didn't hear me"
  // reports can be traced (hw_stt_submit / hw_stt_result / hw_stt_timeout / ...). Never persisted.
  if (process.env.NODE_ENV === "production") return res.status(204).end();
  if (req.query.dump === "1") {
    return res.json({ ok: true, events: voiceDiagRing.slice(-VOICE_DIAG_RING_MAX) });
  }
  const e = String(req.query.e ?? "").slice(0, 60);
  if (e) {
    voiceDiagRing.push({
      at: new Date().toISOString(),
      e,
      s: String(req.query.s ?? "").slice(0, 20),
      d: String(req.query.d ?? "").slice(0, 120)
    });
    if (voiceDiagRing.length > VOICE_DIAG_RING_MAX) voiceDiagRing.splice(0, voiceDiagRing.length - VOICE_DIAG_RING_MAX);
  }
  return res.status(204).end();
}

export async function analyticsApi(_req: Request, res: Response) {
  const payload = await aiService.analytics();
  return res.json({
    ok: true,
    message: "Tai AI analytics thanh cong.",
    data: payload
  });
}
