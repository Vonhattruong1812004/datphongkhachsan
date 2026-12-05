import type { Request, Response } from "express";
import { ROLE_REDIRECTS } from "../../../shared/constants/roles";
import { AuthService } from "../services/auth.service";
import { loginSchema, registerSchema } from "../validators/auth.validator";

const authService = new AuthService();

export async function renderLogin(req: Request, res: Response) {
  return res.render("auth/login", {
    title: "Dang nhap",
    nextUrl: sanitizeLoginNext(req.query.next)
  });
}

export async function submitLogin(req: Request, res: Response) {
  const payload = loginSchema.parse(req.body);
  const user = await authService.login(payload.username, payload.password);
  const requestedNext = sanitizeLoginNext(req.body.next || req.query.next);
  const redirectTo = requestedNext || ROLE_REDIRECTS[user.maVaiTro] || "/";

  await regenerateSession(req);
  req.session.user = user;
  await saveSession(req);

  return res.redirect(redirectTo);
}

function regenerateSession(req: Request) {
  return new Promise<void>((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function saveSession(req: Request) {
  return new Promise<void>((resolve, reject) => {
    req.session.save((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function sanitizeLoginNext(value: unknown) {
  const raw = Array.isArray(value) ? value[0] : value;
  const next = typeof raw === "string" ? raw.trim() : "";

  if (!next || !next.startsWith("/") || next.startsWith("//") || /[\\\u0000-\u0020]/.test(next) || next.startsWith("/api/")) {
    return "";
  }

  if (next.startsWith("/auth/login") || next.startsWith("/auth/logout")) {
    return "";
  }

  return next;
}

export async function renderRegister(_req: Request, res: Response) {
  return res.render("auth/register", {
    title: "Dang ky khach hang"
  });
}

export async function submitRegister(req: Request, res: Response) {
  const payload = registerSchema.parse(req.body);
  await authService.registerCustomer(payload);

  return res.redirect("/auth/login?success=registered");
}

export async function logout(req: Request, res: Response) {
  req.session.destroy(() => {
    res.redirect("/");
  });
}

export async function renderProfilePage(req: Request, res: Response) {
  const user = req.session.user;
  if (!user) {
    return res.redirect("/auth/login?next=/auth/profile");
  }
  if (Number(user.maVaiTro) === 7) {
    return res.redirect("/customer/profile");
  }

  const profile = await authService.getStaffProfile(user.maTaiKhoan);
  return res.render("auth/profile", {
    title: "Thông tin cá nhân",
    profile,
    notice: {
      success: typeof req.query.success === "string" ? req.query.success : "",
      error: typeof req.query.error === "string" ? req.query.error : ""
    }
  });
}

export async function submitProfileUpdate(req: Request, res: Response) {
  const user = req.session.user;
  if (!user) {
    return res.redirect("/auth/login?next=/auth/profile");
  }
  if (Number(user.maVaiTro) === 7) {
    return res.redirect("/customer/profile");
  }

  try {
    const updated = await authService.updateStaffProfile(user.maTaiKhoan, {
      hoTen: String(req.body?.ho_ten || ""),
      sdt: String(req.body?.sdt || ""),
      email: String(req.body?.email || ""),
      chucVu: String(req.body?.chuc_vu || "")
    });
    user.displayName = updated.hoTen;
    user.phone = updated.sdt || null;
    user.email = updated.email || null;
    user.maNhanVien = updated.employeeId;
    req.session.user = user;
    await saveSession(req);
    return res.redirect(`/auth/profile?success=${encodeURIComponent("Đã lưu cập nhật thông tin cá nhân thành công.")}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Không thể cập nhật thông tin cá nhân.";
    return res.redirect(`/auth/profile?error=${encodeURIComponent(message)}`);
  }
}

export async function submitPasswordUpdate(req: Request, res: Response) {
  const user = req.session.user;
  if (!user) {
    return res.redirect("/auth/login?next=/auth/profile");
  }
  if (Number(user.maVaiTro) === 7) {
    return res.redirect("/customer/profile");
  }

  try {
    await authService.changeAccountPassword(user.maTaiKhoan, {
      currentPassword: String(req.body?.current_password || ""),
      newPassword: String(req.body?.new_password || ""),
      confirmPassword: String(req.body?.confirm_password || "")
    });
    return res.redirect(`/auth/profile?success=${encodeURIComponent("Đã đổi mật khẩu đăng nhập thành công.")}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Không thể đổi mật khẩu.";
    return res.redirect(`/auth/profile?error=${encodeURIComponent(message)}`);
  }
}
