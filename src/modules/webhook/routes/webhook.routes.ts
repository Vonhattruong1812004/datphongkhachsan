import { Router } from "express";
import { asyncHandler } from "../../../shared/http/async-handler";
import { sepayDevConfirm, sepayWebhook } from "../controllers/sepay-webhook.controller";

export const webhookRouter = Router();

webhookRouter.post("/sepay", asyncHandler(sepayWebhook));
webhookRouter.post("/sepay-dev-confirm", asyncHandler(sepayDevConfirm));
