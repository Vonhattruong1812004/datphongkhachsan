import { Router } from "express";
import { asyncHandler } from "../../../shared/http/async-handler";
import {
  logout,
  renderLogin,
  renderProfilePage,
  renderRegister,
  submitLogin,
  submitPasswordUpdate,
  submitProfileUpdate,
  submitRegister
} from "../controllers/auth.controller";

export const authRouter = Router();

authRouter.get("/login", asyncHandler(renderLogin));
authRouter.post("/login", asyncHandler(submitLogin));
authRouter.get("/register", asyncHandler(renderRegister));
authRouter.post("/register", asyncHandler(submitRegister));
authRouter.get("/profile", asyncHandler(renderProfilePage));
authRouter.post("/profile", asyncHandler(submitProfileUpdate));
authRouter.post("/profile/password", asyncHandler(submitPasswordUpdate));
authRouter.post("/logout", asyncHandler(logout));
