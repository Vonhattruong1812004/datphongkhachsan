import { Router } from "express";
import fs from "node:fs";
import multer from "multer";
import path from "node:path";
import { requireRole } from "../../../shared/auth/guards";
import { ROLE } from "../../../shared/constants/roles";
import { asyncHandler } from "../../../shared/http/async-handler";
import { validateCsrfToken } from "../../../shared/http/csrf";
import {
  customerDetailApi,
  customersApi,
  deleteCustomerAction,
  deleteCustomerApi,
  deletePromotionAction,
  deletePromotionApi,
  deleteRoomAction,
  deleteRoomApi,
  exportCustomersCsv,
  exportCustomersExcel,
  exportCustomersReport,
  exportRoomsCsv,
  exportRoomsExcel,
  exportRoomsReport,
  promotionsApi,
  renderCustomerDetail,
  renderCustomerEdit,
  renderCustomerNew,
  renderCustomers,
  renderManagerHome,
  renderPromotions,
  renderRefundApprovals,
  renderRoomEdit,
  renderRoomNew,
  renderRooms,
  refundApprovalsApi,
  reviewRefundAction,
  reviewRefundApi,
  roomsApi,
  saveCustomerAction,
  saveCustomerApi,
  savePromotionAction,
  savePromotionApi,
  saveRoomAction,
  saveRoomApi
} from "../controllers/manager.controller";

export const managerRouter = Router();
export const managerApiRouter = Router();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = path.resolve(process.cwd(), "uploads/phong");
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase() || ".jpg";
    cb(null, `phong_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
  }
});

const allowedRoomImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const upload = multer({
  storage,
  limits: {
    fileSize: 3 * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const allowedExt = [".jpg", ".jpeg", ".png", ".webp"].includes(ext);
    cb(null, allowedExt && allowedRoomImageTypes.has(file.mimetype));
  }
});

managerRouter.get("/", requireRole([ROLE.QUAN_LY]), asyncHandler(renderManagerHome));
managerRouter.get("/customers", requireRole([ROLE.QUAN_LY]), asyncHandler(renderCustomers));
managerRouter.get("/rooms", requireRole([ROLE.QUAN_LY]), asyncHandler(renderRooms));
managerRouter.get("/rooms/new", requireRole([ROLE.QUAN_LY]), asyncHandler(renderRoomNew));
managerRouter.get("/rooms/export", requireRole([ROLE.QUAN_LY]), asyncHandler(exportRoomsReport));
managerRouter.get("/rooms/export.csv", requireRole([ROLE.QUAN_LY]), asyncHandler(exportRoomsCsv));
managerRouter.get("/rooms/export.xls", requireRole([ROLE.QUAN_LY]), asyncHandler(exportRoomsExcel));
managerRouter.get("/rooms/:id/edit", requireRole([ROLE.QUAN_LY]), asyncHandler(renderRoomEdit));
managerRouter.get("/refunds", requireRole([ROLE.QUAN_LY]), asyncHandler(renderRefundApprovals));
managerRouter.get("/promotions", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(renderPromotions));
managerRouter.get("/customers/new", requireRole([ROLE.QUAN_LY]), asyncHandler(renderCustomerNew));
managerRouter.get("/customers/export", requireRole([ROLE.QUAN_LY]), asyncHandler(exportCustomersReport));
managerRouter.get("/customers/export.csv", requireRole([ROLE.QUAN_LY]), asyncHandler(exportCustomersCsv));
managerRouter.get("/customers/export.xls", requireRole([ROLE.QUAN_LY]), asyncHandler(exportCustomersExcel));
managerRouter.get("/customers/:id/edit", requireRole([ROLE.QUAN_LY]), asyncHandler(renderCustomerEdit));
managerRouter.get("/customers/:id", requireRole([ROLE.QUAN_LY]), asyncHandler(renderCustomerDetail));
managerRouter.post("/customers", requireRole([ROLE.QUAN_LY]), asyncHandler(saveCustomerAction));
managerRouter.post("/customers/:id/delete", requireRole([ROLE.QUAN_LY]), asyncHandler(deleteCustomerAction));
managerRouter.post("/promotions", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(savePromotionAction));
managerRouter.post("/promotions/:id/delete", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(deletePromotionAction));
managerRouter.post("/refunds/review", requireRole([ROLE.QUAN_LY]), asyncHandler(reviewRefundAction));
managerRouter.post("/rooms", requireRole([ROLE.QUAN_LY]), upload.single("hinh_anh_file"), validateCsrfToken, asyncHandler(saveRoomAction));
managerRouter.post("/rooms/:id/delete", requireRole([ROLE.QUAN_LY]), validateCsrfToken, asyncHandler(deleteRoomAction));

managerApiRouter.get("/customers", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(customersApi));
managerApiRouter.get("/customers/:id", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(customerDetailApi));
managerApiRouter.post("/customers", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(saveCustomerApi));
managerApiRouter.post("/customers/:id/delete", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(deleteCustomerApi));
managerApiRouter.get("/promotions", requireRole([ROLE.QUAN_LY, ROLE.CSKH, ROLE.ADMIN]), asyncHandler(promotionsApi));
managerApiRouter.post("/promotions", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(savePromotionApi));
managerApiRouter.post("/promotions/:id/delete", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(deletePromotionApi));
managerApiRouter.get("/refunds", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(refundApprovalsApi));
managerApiRouter.post("/refunds/review", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(reviewRefundApi));
managerApiRouter.get("/rooms", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), asyncHandler(roomsApi));
managerApiRouter.post("/rooms", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), upload.single("hinh_anh_file"), validateCsrfToken, asyncHandler(saveRoomApi));
managerApiRouter.post("/rooms/:id/delete", requireRole([ROLE.QUAN_LY, ROLE.ADMIN]), validateCsrfToken, asyncHandler(deleteRoomApi));
