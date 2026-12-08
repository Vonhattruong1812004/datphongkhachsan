import type { Request, Response } from "express";
import { ROLE_REDIRECTS } from "../../../shared/constants/roles";
import { AIService } from "../services/ai.service";
import { aiChatHistoryService } from "../services/ai-chat-history.service";

const aiService = new AIService();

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

export async function analyticsApi(_req: Request, res: Response) {
  const payload = await aiService.analytics();
  return res.json({
    ok: true,
    message: "Tai AI analytics thanh cong.",
    data: payload
  });
}
