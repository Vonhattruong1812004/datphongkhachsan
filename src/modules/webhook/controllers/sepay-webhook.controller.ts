import type { Request, Response } from "express";
import { logger } from "../../../config/logger";
import { sepayWebhookService } from "../services/sepay-webhook.service";
import { SEPAY_ACCOUNT_NO } from "../../payment/sepay";

export async function sepayWebhook(req: Request, res: Response) {
  const authorization = req.get("authorization");
  if (!sepayWebhookService.isAuthorized(authorization)) {
    logger.warn({ hasAuthHeader: Boolean(authorization) }, "SePay webhook rejected: API key mismatch");
    return res.status(403).json({ ok: false, message: "Invalid SePay API key." });
  }

  const result = await sepayWebhookService.handleWebhook(req.body);
  logger.info({ status: result.status, message: result.message, transactionId: result.transactionId }, "SePay webhook handled");
  return res.json({
    ok: true,
    message: result.message,
    status: result.status,
    transactionId: "transactionId" in result ? result.transactionId : undefined,
    bookingCode: "bookingCode" in result ? result.bookingCode : undefined
  });
}

export async function sepayDevConfirm(req: Request, res: Response) {
  const remoteIp = String(req.socket.remoteAddress || "");
  const isLoopback = remoteIp === "127.0.0.1" || remoteIp === "::1" || remoteIp === "::ffff:127.0.0.1";
  if (process.env.NODE_ENV === "production" || !isLoopback) {
    return res.status(404).json({ ok: false, message: "Not found." });
  }

  const content = String(req.body?.content || "").trim();
  const amount = Math.round(Number(req.body?.amount || 0));
  const result = await sepayWebhookService.handleWebhook({
    content,
    transferAmount: amount,
    transferType: "in",
    accountNumber: SEPAY_ACCOUNT_NO
  });

  return res.json({
    ok: true,
    message: result.message,
    status: result.status,
    transactionId: result.transactionId,
    bookingCode: result.bookingCode
  });
}
