import { Router } from "express";
import { asyncHandler } from "../../../shared/http/async-handler";
import { renderAbout, renderAppDownload, renderAppDownloadQr, renderHome, renderPromotions } from "../controllers/home.controller";

export const homeRouter = Router();

homeRouter.get("/", asyncHandler(renderHome));
homeRouter.get("/about", asyncHandler(renderAbout));
homeRouter.get("/gioi-thieu", (_req, res) => res.redirect(302, "/about"));
homeRouter.get("/promotions", asyncHandler(renderPromotions));
homeRouter.get("/uu-dai", (_req, res) => res.redirect(302, "/promotions"));
homeRouter.get("/app-download", asyncHandler(renderAppDownload));
homeRouter.get("/app-download/qr.svg", asyncHandler(renderAppDownloadQr));
