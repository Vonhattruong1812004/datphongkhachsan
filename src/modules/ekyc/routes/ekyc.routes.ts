import { Router } from "express";
import fs from "node:fs";
import multer from "multer";
import path from "node:path";
import { requireRole } from "../../../shared/auth/guards";
import { asyncHandler } from "../../../shared/http/async-handler";
import { validateCsrfToken } from "../../../shared/http/csrf";
import { ROLE } from "../../../shared/constants/roles";
import {
  ekycReviewAction,
  ekycReviewApi,
  ekycReviewDetailApi,
  ekycReviewQueueApi,
  ekycSubmitAction,
  ekycStatusApi,
  ekycSubmitApi,
  renderEkycPage,
  renderEkycReviewPage
} from "../controllers/ekyc.controller";

const uploadDir = path.resolve(process.cwd(), "uploads/ekyc");
fs.mkdirSync(uploadDir, { recursive: true });
const allowedMimeTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const mimeExtensions: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp"
};

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (_req, file, cb) => {
    const safeExt = mimeExtensions[file.mimetype] || ".jpg";
    cb(null, `ekyc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const extensionAllowed = [".jpg", ".jpeg", ".png", ".webp"].includes(ext);
    if (!allowedMimeTypes.has(file.mimetype) || !extensionAllowed) {
      cb(new Error("Ảnh eKYC phải là JPG, PNG hoặc WEBP."));
      return;
    }

    cb(null, true);
  }
});

const ekycUploadFields = upload.fields([
  { name: "front", maxCount: 1 },
  { name: "back", maxCount: 1 },
  { name: "selfie", maxCount: 1 }
]);

export const ekycRouter = Router();
export const ekycApiRouter = Router();
const ekycReviewRoles = [ROLE.ADMIN, ROLE.LE_TAN, ROLE.QUAN_LY];

ekycRouter.get("/", requireRole([ROLE.KHACH_HANG]), (_req, res) => res.redirect("/customer/profile"));
ekycRouter.post("/", requireRole([ROLE.KHACH_HANG]), ekycUploadFields, validateCsrfToken, asyncHandler(ekycSubmitAction));
ekycRouter.get("/review", requireRole(ekycReviewRoles), (req, res) => {
  const roleId = Number(req.session.user?.maVaiTro || 0);
  if (roleId === ROLE.QUAN_LY) {
    return res.redirect("/manager/customers");
  }
  if (roleId === ROLE.ADMIN) {
    return res.redirect("/dashboard/admin");
  }
  return res.redirect("/dashboard/letan");
});
ekycRouter.post("/review", requireRole(ekycReviewRoles), asyncHandler(ekycReviewAction));

ekycApiRouter.get("/status", requireRole([ROLE.KHACH_HANG]), asyncHandler(ekycStatusApi));
ekycApiRouter.get("/review-queue", requireRole(ekycReviewRoles), asyncHandler(ekycReviewQueueApi));
ekycApiRouter.get("/review/:id", requireRole(ekycReviewRoles), asyncHandler(ekycReviewDetailApi));
ekycApiRouter.post("/review/:id", requireRole(ekycReviewRoles), asyncHandler(ekycReviewApi));
ekycApiRouter.post(
  "/submit",
  requireRole([ROLE.KHACH_HANG]),
  ekycUploadFields,
  validateCsrfToken,
  asyncHandler(ekycSubmitApi)
);
