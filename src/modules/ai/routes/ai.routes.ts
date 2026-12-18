import express, { Router } from "express";
import { requireRole } from "../../../shared/auth/guards";
import { asyncHandler } from "../../../shared/http/async-handler";
import { ROLE } from "../../../shared/constants/roles";
import {
  analyticsApi,
  clearAiHistoryApi,
  conciergeApi,
  deleteAiHistorySessionApi,
  listAiHistoryApi,
  renderAnalyticsPage,
  renderConciergePage,
  saveAiHistoryApi,
  sttHealthApi,
  synthesizeVietnameseTtsApi,
  transcribeVietnameseSttApi,
  voiceClientDiagApi
} from "../controllers/ai.controller";

export const aiRouter = Router();
export const aiApiRouter = Router();

aiRouter.get("/concierge", asyncHandler(renderConciergePage));
aiRouter.get("/analytics", requireRole([ROLE.ADMIN, ROLE.QUAN_LY]), asyncHandler(renderAnalyticsPage));

aiApiRouter.post("/concierge", asyncHandler(conciergeApi));
aiApiRouter.get("/tts", asyncHandler(synthesizeVietnameseTtsApi));
aiApiRouter.post(
  "/stt",
  express.raw({ type: ["audio/*", "application/octet-stream"], limit: "12mb" }),
  asyncHandler(transcribeVietnameseSttApi)
);
aiApiRouter.get("/stt/health", asyncHandler(sttHealthApi));
aiApiRouter.get("/voice-diag", asyncHandler(voiceClientDiagApi));
aiApiRouter.get("/history", asyncHandler(listAiHistoryApi));
aiApiRouter.post("/history", asyncHandler(saveAiHistoryApi));
aiApiRouter.delete("/history/:sessionId", asyncHandler(deleteAiHistorySessionApi));
aiApiRouter.delete("/history", asyncHandler(clearAiHistoryApi));
aiApiRouter.get("/analytics", requireRole([ROLE.ADMIN, ROLE.QUAN_LY]), asyncHandler(analyticsApi));
