#!/usr/bin/env node
"use strict";

// Optional local demo accounts. Run after schema, roles, and migrations are ready.
// Dependencies are already in the application's production dependency set.
require("dotenv").config();

const ACTORS = [
  { username: "bento_admin", roleId: 1, role: "Admin" },
  { username: "bento_letan", roleId: 2, role: "LeTan" },
  { username: "bento_ketoan", roleId: 3, role: "KeToan" },
  { username: "bento_dichvu", roleId: 4, role: "DichVu" },
  { username: "bento_cskh", roleId: 5, role: "CSKH" },
  { username: "bento_quanly", roleId: 6, role: "QuanLy" },
  { username: "bento_khachhang", roleId: 7, role: "KhachHang" }
];

function booleanFlag(value, name) {
  if (!value) return undefined;
  if (/^(1|true|yes|on)$/i.test(value.trim())) return true;
  if (/^(0|false|no|off)$/i.test(value.trim())) return false;
  throw new Error(`${name} must be true or false.`);
}

function configuration() {
  const demoPassword = process.env.RELEASE_DEMO_PASSWORD;
  if (!demoPassword || demoPassword.length < 12 || Buffer.byteLength(demoPassword, "utf8") > 72) {
    throw new Error("RELEASE_DEMO_PASSWORD is required and must contain at least 12 characters and at most 72 UTF-8 bytes.");
  }

  const schema = process.env.PGSCHEMA || "abc_resort1";
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) {
    throw new Error("PGSCHEMA must be a valid PostgreSQL identifier of at most 63 characters.");
  }

  const config = {
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE,
    connectionTimeoutMillis: 10_000,
    max: 1
  };
  let urlSsl;
  if (process.env.DATABASE_URL) {
    const url = new URL(process.env.DATABASE_URL);
    if (!["postgres:", "postgresql:"].includes(url.protocol)) {
      throw new Error("DATABASE_URL must use the postgres or postgresql protocol.");
    }
    config.host = url.hostname;
    config.port = Number(url.port || 5432);
    config.user = decodeURIComponent(url.username);
    config.password = decodeURIComponent(url.password);
    config.database = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    const sslmode = url.searchParams.get("sslmode");
    if (sslmode === "disable") urlSsl = false;
    if (["require", "verify-ca", "verify-full", "no-verify"].includes(sslmode)) urlSsl = true;
  }
  for (const key of ["host", "user", "password", "database"]) {
    if (!config[key]) throw new Error(`Missing PostgreSQL ${key}; configure DATABASE_URL or the PG* environment variables.`);
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("PGPORT must be an integer between 1 and 65535.");
  }
  const localHosts = new Set(["127.0.0.1", "localhost", "::1", "db"]);
  const ssl = booleanFlag(process.env.PGSSL, "PGSSL") ?? urlSsl ?? !localHosts.has(config.host.toLowerCase());
  // Match src/config/database.ts; local Compose explicitly sets PGSSL=false.
  config.ssl = ssl ? { rejectUnauthorized: false } : false;
  return { config, schema, demoPassword };
}

async function main() {
  const { config, schema, demoPassword } = configuration();
  const { Pool } = require("pg");
  const bcrypt = require("bcryptjs");
  const pool = new Pool(config);
  let client;
  const accounts = [];

  try {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query(`SET LOCAL search_path TO "${schema}", public`);
    // Serialize repeated bootstrap runs before checking or inserting usernames.
    await client.query("SELECT pg_advisory_xact_lock(75261210)");
    const roles = await client.query("SELECT mavaitro FROM vaitro WHERE mavaitro = ANY($1::int[])", [ACTORS.map(actor => actor.roleId)]);
    if (roles.rowCount !== ACTORS.length) {
      throw new Error("Missing actor roles. Initialize src/db/seeds/001_seed_roles.sql before bootstrapping.");
    }

    for (const actor of ACTORS) {
      const existing = await client.query(
        "SELECT matk, mavaitro FROM taikhoan WHERE lower(username) = lower($1) LIMIT 1",
        [actor.username]
      );
      if (existing.rowCount) {
        if (existing.rows[0].mavaitro !== actor.roleId) {
          throw new Error(`Existing account ${actor.username} has a different role; no accounts were changed.`);
        }
        accounts.push({ username: actor.username, role: actor.role, action: "preserved" });
        continue;
      }

      const hash = await bcrypt.hash(demoPassword, 12);
      const email = `${actor.username}@example.test`;
      let employeeId = null;
      let customerId = null;
      if (actor.roleId === 7) {
        const customer = await client.query(
          `INSERT INTO khachhang (tenkh, sdt, email, cccd, diachi, loaikhach, trangthaiekyc)
           VALUES ($1, $2, $3, $4, $5, 'CaNhan', 'ChuaXacThuc') RETURNING makhachhang`,
          ["Bento Demo Customer", "0000000007", email, "000000000007", "Du lieu demo local - khong phai khach hang that"]
        );
        customerId = customer.rows[0].makhachhang;
      } else {
        const employee = await client.query(
          `INSERT INTO nhanvien (tennv, email, chucvu, mavaitro)
           VALUES ($1, $2, $3, $4) RETURNING manhanvien`,
          [`Bento Demo ${actor.role}`, email, actor.role, actor.roleId]
        );
        employeeId = employee.rows[0].manhanvien;
      }

      const account = await client.query(
        `INSERT INTO taikhoan (username, password, mavaitro, trangthai, motaquyen, manhanvien, makhachhang)
         VALUES ($1, $2, $3, 'HoatDong', $4, $5, $6) RETURNING matk`,
        [actor.username, hash, actor.roleId, "Tai khoan demo local duoc tao boi release-bootstrap", employeeId, customerId]
      );
      if (customerId !== null) {
        await client.query("UPDATE khachhang SET matk = $1 WHERE makhachhang = $2", [account.rows[0].matk, customerId]);
      }
      accounts.push({ username: actor.username, role: actor.role, action: "created" });
    }

    await client.query("COMMIT");
    console.log(JSON.stringify({
      message: "Release demo bootstrap completed. Existing accounts and passwords were preserved.",
      created: accounts.filter(account => account.action === "created").length,
      preserved: accounts.filter(account => account.action === "preserved").length,
      accounts
    }, null, 2));
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

main().catch(error => {
  // Never print the supplied password, connection URL, SQL parameters, or DB detail.
  console.error(`Release demo bootstrap failed: ${error.message}`);
  process.exitCode = 1;
});
