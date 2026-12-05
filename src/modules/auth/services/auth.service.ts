import bcrypt from "bcryptjs";
import { query, withTransaction } from "../../../config/database";
import type { SessionUser } from "../../../shared/auth/session-user";
import { HttpError } from "../../../shared/http/http-error";
import { formatDate } from "../../../shared/utils/format";

const PASSWORD_HASH_ROUNDS = 12;

interface AccountRow {
  maTaiKhoan: number;
  username: string;
  passwordHash: string;
  status: string;
  maVaiTro: number;
  tenVaiTro: string | null;
  maKhachHang: number | null;
  maNhanVien: number | null;
  tenKhach: string | null;
  tenNhanVien: string | null;
  emailKhach: string | null;
  emailNhanVien: string | null;
  phoneKhach: string | null;
  phoneNhanVien: string | null;
  cccdKhach: string | null;
}

export class AuthService {
  async login(username: string, password: string): Promise<SessionUser> {
    const account = await this.findByUsername(username);

    if (!account) {
      throw new HttpError(401, "Sai ten dang nhap hoac mat khau.");
    }

    const matched = await this.verifyPassword(password, account.passwordHash);
    if (!matched) {
      throw new HttpError(401, "Sai ten dang nhap hoac mat khau.");
    }

    if (account.status !== "HoatDong") {
      throw new HttpError(403, "Tai khoan da bi khoa hoac ngung hoat dong.");
    }

    if (account.passwordHash === password) {
      const nextHash = await bcrypt.hash(password, PASSWORD_HASH_ROUNDS);
      await query("UPDATE taikhoan SET password = $1 WHERE matk = $2", [nextHash, account.maTaiKhoan]);
    }

    return {
      maTaiKhoan: account.maTaiKhoan,
      username: account.username,
      maVaiTro: account.maVaiTro,
      tenVaiTro: account.tenVaiTro ?? "",
      maKhachHang: account.maKhachHang,
      maNhanVien: account.maNhanVien,
      displayName: account.tenKhach ?? account.tenNhanVien ?? account.username,
      email: account.emailKhach ?? account.emailNhanVien,
      phone: account.phoneKhach ?? account.phoneNhanVien,
      cccd: account.cccdKhach
    };
  }

  async registerCustomer(input: {
    fullname: string;
    username: string;
    password: string;
    email: string;
    sdt: string;
    cccd: string;
  }) {
    const existingUsername = await query("SELECT 1 FROM taikhoan WHERE lower(username) = lower($1) LIMIT 1", [input.username]);
    if (existingUsername.rowCount) {
      throw new HttpError(409, "Ten dang nhap da ton tai.");
    }

    const existingIdentity = await query<{
      emailUsed: boolean;
      phoneUsed: boolean;
      cccdUsed: boolean;
    }>(
      `
        SELECT
          EXISTS (SELECT 1 FROM khachhang WHERE lower(email) = lower($1)) AS "emailUsed",
          EXISTS (
            SELECT 1
            FROM khachhang
            WHERE
              CASE
                WHEN replace(replace(replace(sdt, ' ', ''), '.', ''), '-', '') LIKE '+84%'
                  THEN '0' || substring(replace(replace(replace(sdt, ' ', ''), '.', ''), '-', '') from 4)
                WHEN replace(replace(replace(sdt, ' ', ''), '.', ''), '-', '') LIKE '84%'
                  THEN '0' || substring(replace(replace(replace(sdt, ' ', ''), '.', ''), '-', '') from 3)
                ELSE replace(replace(replace(sdt, ' ', ''), '.', ''), '-', '')
              END = $2
          ) AS "phoneUsed",
          EXISTS (
            SELECT 1
            FROM khachhang
            WHERE replace(replace(replace(cccd, ' ', ''), '.', ''), '-', '') = $3
          ) AS "cccdUsed"
      `,
      [input.email, input.sdt, input.cccd]
    );
    const identity = existingIdentity.rows[0];
    if (identity?.emailUsed) {
      throw new HttpError(409, "Email da duoc su dung.");
    }
    if (identity?.phoneUsed) {
      throw new HttpError(409, "So dien thoai da duoc su dung.");
    }
    if (identity?.cccdUsed) {
      throw new HttpError(409, "CCCD/CMND da duoc su dung.");
    }

    try {
      return await withTransaction(async (client) => {
        const maKhachHang = await this.insertCustomer(client, input);
        const hashedPassword = await bcrypt.hash(input.password, PASSWORD_HASH_ROUNDS);
        const maTaiKhoan = await this.insertAccount(client, input.username, hashedPassword, maKhachHang);

        await client.query(
          "UPDATE khachhang SET matk = $1 WHERE makhachhang = $2",
          [maTaiKhoan, maKhachHang]
        );

        return { maKhachHang, maTaiKhoan };
      });
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new HttpError(409, "Thong tin dang ky da ton tai trong he thong.");
      }
      throw error;
    }
  }

  private async findByUsername(username: string) {
    const result = await query<AccountRow>(
      `
        SELECT
          tk.matk AS "maTaiKhoan",
          tk.username,
          tk.password AS "passwordHash",
          tk.trangthai AS status,
          tk.mavaitro AS "maVaiTro",
          vr.tenvaitro AS "tenVaiTro",
          kh.makhachhang AS "maKhachHang",
          nv.manhanvien AS "maNhanVien",
          kh.tenkh AS "tenKhach",
          nv.tennv AS "tenNhanVien",
          kh.email AS "emailKhach",
          nv.email AS "emailNhanVien",
          kh.sdt AS "phoneKhach",
          nv.sdt AS "phoneNhanVien",
          kh.cccd AS "cccdKhach"
        FROM taikhoan tk
        LEFT JOIN vaitro vr ON vr.mavaitro = tk.mavaitro
        LEFT JOIN khachhang kh ON kh.makhachhang = tk.makhachhang
        LEFT JOIN nhanvien nv ON nv.manhanvien = tk.manhanvien
        WHERE lower(tk.username) = lower($1)
        LIMIT 1
      `,
      [username]
    );

    return result.rows[0] ?? null;
  }

  private async verifyPassword(rawPassword: string, passwordHash: string) {
    // Legacy plaintext can be migrated, but a stored bcrypt hash is never a password.
    if (!passwordHash.startsWith("$2") && rawPassword === passwordHash) {
      return true;
    }

    try {
      return await bcrypt.compare(rawPassword, passwordHash);
    } catch {
      return false;
    }
  }

  private async insertCustomer(client: any, input: {
    fullname: string;
    email: string;
    sdt: string;
    cccd: string;
  }) {
    const result = await client.query(
      `
        INSERT INTO khachhang (tenkh, email, sdt, cccd, loaikhach, trangthaiekyc)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING makhachhang
      `,
      [input.fullname, input.email, input.sdt, input.cccd, "CaNhan", "ChuaXacThuc"]
    ) as { rows: Array<{ makhachhang: number }> };

    return result.rows[0].makhachhang;
  }

  private async insertAccount(client: any, username: string, passwordHash: string, maKhachHang: number) {
    const result = await client.query(
      `
        INSERT INTO taikhoan (username, password, mavaitro, makhachhang, trangthai, motaquyen)
        VALUES ($1, $2, 7, $3, 'HoatDong', 'Khach hang tu dang ky tren he thong Node')
        RETURNING matk
      `,
      [username, passwordHash, maKhachHang]
    ) as { rows: Array<{ matk: number }> };

    return result.rows[0].matk;
  }

  private isUniqueViolation(error: unknown) {
    return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
  }

  async getStaffProfile(accountId: number) {
    const result = await query<{
      maTaiKhoan: number;
      username: string;
      ngayTao: string | null;
      status: string;
      maVaiTro: number;
      tenVaiTro: string | null;
      moTaQuyen: string | null;
      maNhanVien: number | null;
      tenNhanVien: string | null;
      sdt: string | null;
      email: string | null;
      chucVu: string | null;
    }>(
      `
        SELECT
          tk.matk AS "maTaiKhoan",
          tk.username,
          tk.ngaytao AS "ngayTao",
          tk.trangthai::text AS status,
          tk.mavaitro AS "maVaiTro",
          vr.tenvaitro AS "tenVaiTro",
          tk.motaquyen AS "moTaQuyen",
          nv.manhanvien AS "maNhanVien",
          nv.tennv AS "tenNhanVien",
          nv.sdt AS sdt,
          nv.email AS email,
          nv.chucvu AS "chucVu"
        FROM taikhoan tk
        LEFT JOIN vaitro vr ON vr.mavaitro = tk.mavaitro
        LEFT JOIN nhanvien nv ON nv.manhanvien = tk.manhanvien
        WHERE tk.matk = $1
        LIMIT 1
      `,
      [accountId]
    );

    const row = result.rows[0];
    if (!row) {
      throw new HttpError(404, "Không tìm thấy thông tin tài khoản.");
    }

    return {
      accountId: row.maTaiKhoan,
      username: row.username,
      createdAtLabel: row.ngayTao ? formatDate(row.ngayTao, "DD/MM/YYYY HH:mm") : "—",
      status: row.status,
      roleId: Number(row.maVaiTro),
      roleName: row.tenVaiTro || "",
      moTaQuyen: row.moTaQuyen || "",
      employeeId: row.maNhanVien,
      hoTen: row.tenNhanVien || row.username,
      sdt: row.sdt || "",
      email: row.email || "",
      chucVu: row.chucVu || ""
    };
  }

  async updateStaffProfile(accountId: number, input: {
    hoTen: string;
    sdt?: string;
    email?: string;
    chucVu?: string;
  }) {
    const hoTen = String(input.hoTen || "").trim();
    const sdt = String(input.sdt || "").replace(/[\s.-]+/g, "").trim();
    const email = String(input.email || "").trim();
    const chucVu = String(input.chucVu || "").trim();

    if (hoTen.length < 2 || hoTen.length > 100) {
      throw new HttpError(422, "Họ và tên phải từ 2 đến 100 ký tự.");
    }
    if (sdt && !/^0\d{9,10}$/.test(sdt)) {
      throw new HttpError(422, "Số điện thoại chưa đúng định dạng (10–11 chữ số bắt đầu bằng 0).");
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpError(422, "Địa chỉ email chưa đúng định dạng.");
    }
    if (chucVu.length > 100) {
      throw new HttpError(422, "Chức danh / ca làm việc tối đa 100 ký tự.");
    }

    await withTransaction(async (client) => {
      const tkRes = (await client.query(
        "SELECT manhanvien, mavaitro FROM taikhoan WHERE matk = $1 LIMIT 1",
        [accountId]
      )) as { rows: Array<{ manhanvien: number | null; mavaitro: number }> };
      const tk = tkRes.rows[0];
      if (!tk) {
        throw new HttpError(404, "Không tìm thấy tài khoản.");
      }

      if (tk.manhanvien) {
        await client.query(
          `
            UPDATE nhanvien
            SET tennv = $1,
                sdt = NULLIF($2, ''),
                email = NULLIF($3, ''),
                chucvu = NULLIF($4, '')
            WHERE manhanvien = $5
          `,
          [hoTen, sdt, email, chucVu, tk.manhanvien]
        );
      } else {
        const inserted = (await client.query(
          `
            INSERT INTO nhanvien (tennv, sdt, email, chucvu, mavaitro)
            VALUES ($1, NULLIF($2, ''), NULLIF($3, ''), NULLIF($4, ''), $5)
            RETURNING manhanvien
          `,
          [hoTen, sdt, email, chucVu, tk.mavaitro]
        )) as { rows: Array<{ manhanvien: number }> };
        await client.query(
          "UPDATE taikhoan SET manhanvien = $1 WHERE matk = $2",
          [inserted.rows[0].manhanvien, accountId]
        );
      }
    });

    return this.getStaffProfile(accountId);
  }

  async changeAccountPassword(accountId: number, input: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) {
    const currentPassword = String(input.currentPassword || "");
    const newPassword = String(input.newPassword || "");
    const confirmPassword = String(input.confirmPassword || "");

    if (!currentPassword) {
      throw new HttpError(422, "Vui lòng nhập mật khẩu hiện tại.");
    }
    if (newPassword.length < 6 || newPassword.length > 72) {
      throw new HttpError(422, "Mật khẩu mới phải từ 6 đến 72 ký tự.");
    }
    if (newPassword !== confirmPassword) {
      throw new HttpError(422, "Mật khẩu nhập lại không khớp với mật khẩu mới.");
    }

    const res = await query<{ passwordHash: string }>(
      'SELECT password AS "passwordHash" FROM taikhoan WHERE matk = $1 LIMIT 1',
      [accountId]
    );
    const row = res.rows[0];
    if (!row) {
      throw new HttpError(404, "Không tìm thấy tài khoản.");
    }

    const valid = await this.verifyPassword(currentPassword, row.passwordHash);
    if (!valid) {
      throw new HttpError(422, "Mật khẩu hiện tại chưa chính xác.");
    }

    const hashed = await bcrypt.hash(newPassword, PASSWORD_HASH_ROUNDS);
    await query("UPDATE taikhoan SET password = $1 WHERE matk = $2", [hashed, accountId]);
  }
}
