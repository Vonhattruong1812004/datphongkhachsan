import assert from "node:assert/strict";
import dayjs from "dayjs";
import { createApp } from "../app";
import { pool, query } from "../config/database";

class TestClient {
  private readonly cookies = new Map<string, string>();
  constructor(private readonly baseUrl: string) {}

  private cookieHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  private absorbCookies(res: Response) {
    const raw =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : res.headers.get("set-cookie")
          ? [res.headers.get("set-cookie") as string]
          : [];
    for (const entry of raw) {
      const pair = String(entry || "").split(";")[0]?.trim();
      const eq = pair.indexOf("=");
      if (eq > 0) {
        this.cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    }
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers || {});
    const cookie = this.cookieHeader();
    if (cookie) headers.set("cookie", cookie);
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      redirect: init.redirect ?? "manual"
    });
    this.absorbCookies(res);
    return res;
  }

  async getCsrfToken(): Promise<string> {
    const res = await this.request("/api/csrf-token");
    const json = (await res.json()) as { csrfToken?: string };
    return String(json.csrfToken || "");
  }

  async login(username: string, password: string): Promise<number> {
    const pageRes = await this.request("/auth/login");
    const html = await pageRes.text();
    const csrfToken =
      html.match(/name="_csrf"\s+value="([^"]+)"/)?.[1] ||
      html.match(/<meta\s+name="csrf-token"\s+content="([^"]*)"/i)?.[1] ||
      "";
    const body = new URLSearchParams({
      ...(csrfToken ? { _csrf: csrfToken } : {}),
      username,
      password
    });
    const res = await this.request("/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        ...(csrfToken ? { "x-csrf-token": csrfToken } : {})
      },
      body: body.toString()
    });
    return res.status;
  }
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function cleanupQaRecords(emails: string[], phones: string[]) {
  for (const em of emails) {
    await query("DELETE FROM sepay_payment_holds WHERE payload::text LIKE $1", [`%${em}%`]).catch(() => {});
  }
  const kh = await query<{ makhachhang: number }>(
    "SELECT makhachhang FROM khachhang WHERE email = ANY($1::text[]) OR sdt = ANY($2::text[])",
    [emails, phones]
  );
  const khIds = kh.rows.map((r) => r.makhachhang);
  if (khIds.length) {
    const txs = await query<{ magiaodich: number }>(
      "SELECT magiaodich FROM giaodich WHERE makhachhang = ANY($1::int[])",
      [khIds]
    );
    const txIds = txs.rows.map((r) => r.magiaodich);
    if (txIds.length) {
      const roomRes = await query<{ maphong: number }>(
        "SELECT DISTINCT maphong FROM chitietgiaodich WHERE magiaodich = ANY($1::int[])",
        [txIds]
      );
      const roomIds = roomRes.rows.map((r) => r.maphong);
      await query("DELETE FROM hoadon WHERE magiaodich = ANY($1::int[])", [txIds]).catch(() => {});
      await query("DELETE FROM chitietdichvu WHERE magiaodich = ANY($1::int[])", [txIds]);
      await query("DELETE FROM booking_history WHERE magiaodich = ANY($1::int[])", [txIds]);
      await query("DELETE FROM room_status_log WHERE magiaodich = ANY($1::int[])", [txIds]);
      await query("DELETE FROM chitietgiaodich WHERE magiaodich = ANY($1::int[])", [txIds]);
      await query("DELETE FROM giaodich WHERE magiaodich = ANY($1::int[])", [txIds]);
      if (roomIds.length) {
        await query(
          `UPDATE phong p
           SET trangthai = CASE
             WHEN EXISTS (
               SELECT 1 FROM chitietgiaodich ct
               JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
               WHERE ct.maphong = p.maphong AND gd.trangthai::text IN ('Booked', 'CheckedIn', 'Stayed')
             ) THEN p.trangthai
             ELSE 'Trong'
           END
           WHERE p.maphong = ANY($1::int[])`,
          [roomIds]
        );
      }
    }
    await query("DELETE FROM taikhoan WHERE makhachhang = ANY($1::int[])", [khIds]).catch(() => {});
    await query("DELETE FROM khachhang WHERE makhachhang = ANY($1::int[])", [khIds]);
  }
  for (const ph of phones) {
    await query("DELETE FROM taikhoan WHERE username = $1", [ph]).catch(() => {});
  }
}

async function main() {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 3099;
  const baseUrl = `http://127.0.0.1:${port}`;

  const sfx1 = String(Math.floor(1000 + (Date.now() % 8999)));
  const sfx2 = String(Math.floor(1000 + ((Date.now() + 3333) % 8999)));
  const emailA = `qa.race.a.${sfx1}@bento.test`;
  const emailB = `qa.race.b.${sfx2}@bento.test`;
  const phoneA = `096111${sfx1}`;
  const phoneB = `096222${sfx2}`;

  try {
    await cleanupQaRecords([emailA, emailB], [phoneA, phoneB]);

    // ── 1. API INTEGRATION & CONTRACT TESTS (TC-API-01..05) ──────────────────
    const anon = new TestClient(baseUrl);
    const healthRes = await anon.request("/api/system/health");
    const readyRes = await anon.request("/api/system/ready");
    assert.equal(healthRes.status, 200, "TC-API-01 health=200");
    assert.equal(readyRes.status, 200, "TC-API-01 ready=200");

    const posSearch = await (await anon.request("/api/booking/search?hotel_city=Da+Nang&so_khach=2")).json();
    assert.equal(posSearch.ok, true, "TC-API-02 positive search ok");
    assert.ok(Array.isArray(posSearch.data.items) && posSearch.data.items.length > 0, "TC-API-02 items > 0");

    const impossibleSearch = await (await anon.request("/api/booking/search?hotel_city=Da+Nang&gia_den=50")).json();
    assert.equal(impossibleSearch.data.items.length, 0, "TC-API-02 impossible budget returns 0 items");

    const recRes = await (await anon.request("/api/booking/recommendations?hotel_city=Da+Nang&so_khach=2")).json();
    assert.equal(recRes.ok, true, "TC-API-03 recommendations ok");
    assert.ok(recRes.data.top_pick?.id > 0, "TC-API-03 top_pick exists");

    const anonCsrf = await anon.getCsrfToken();
    const aiGroupRes = await (
      await anon.request("/api/ai/concierge", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": anonCsrf },
        body: JSON.stringify({ message: "Đặt 3 phòng rì sọt ở Đà Nẵng cho đoàn 8 người dưới 2tr5 kèm 2 suất búp phê sáng" })
      })
    ).json();
    assert.equal(aiGroupRes.ok, true, "TC-API-04 concierge ok");
    assert.equal(aiGroupRes.data.extracted_filters.loai_luu_tru, "RESORT");
    assert.equal(aiGroupRes.data.extracted_filters.gia_den, 2_500_000);
    assert.equal(aiGroupRes.data.group_booking?.requested_rooms, 3, "TC-API-04 group_booking detected");
    assert.ok(aiGroupRes.data.service_requests?.length >= 1, "TC-API-04 STT buffet service matched");

    // ── 2. SECURITY, RBAC, CSRF, IDOR, PATH TRAVERSAL & XSS/SQLi (TC-SEC-01..07) ─
    for (const protectedPath of ["/dashboard/admin", "/frontdesk", "/accounting", "/service/room-inspection", "/manager/rooms", "/customer/bookings"]) {
      const r = await anon.request(protectedPath);
      assert.ok([302, 401, 403].includes(r.status), `TC-SEC-01 anonymous blocked on ${protectedPath}`);
    }

    const letan = new TestClient(baseUrl);
    assert.equal(await letan.login("letan1", "123456"), 302, "letan1 login");
    for (const forbidden of ["/admin/users", "/accounting/refunds", "/manager/promotions"]) {
      assert.equal((await letan.request(forbidden)).status, 403, `TC-SEC-02 letan forbidden ${forbidden}`);
    }

    const ketoan = new TestClient(baseUrl);
    assert.equal(await ketoan.login("ketoan1", "123456"), 302, "ketoan1 login");
    for (const forbidden of ["/frontdesk/checkin", "/admin/backups", "/manager/rooms"]) {
      assert.equal((await ketoan.request(forbidden)).status, 403, `TC-SEC-02 ketoan forbidden ${forbidden}`);
    }

    const quanly = new TestClient(baseUrl);
    assert.equal(await quanly.login("quanly1", "123456"), 302, "quanly1 login");
    for (const forbidden of ["/admin/users", "/admin/backups"]) {
      assert.equal((await quanly.request(forbidden)).status, 403, `TC-SEC-02 quanly forbidden ${forbidden}`);
    }

    // TC-SEC-03: Missing CSRF token rejected with 403
    const admin = new TestClient(baseUrl);
    assert.equal(await admin.login("admin", "123456"), 302, "admin login");
    const noCsrfBackup = await admin.request("/api/admin/backups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "forged_no_csrf" })
    });
    assert.equal(noCsrfBackup.status, 403, "TC-SEC-03 missing CSRF rejected with 403");

    // TC-SEC-06: Path traversal & encoded traversal rejected
    for (const trav of ["/%2e%2e/%2e%2e/package.json", "/uploads/ekyc/%2e%2e/%2e%2e/package.json"]) {
      const trRes = await anon.request(trav);
      assert.notEqual(trRes.status, 200, `TC-SEC-06 path traversal blocked: ${trav}`);
    }

    // TC-SEC-07: XSS & SQLi reflected search sanitization
    const xssPayload = `<script>window.__xss=1</script>' OR 1=1--`;
    const xssRes = await anon.request(`/booking/search?dia_diem=${encodeURIComponent(xssPayload)}`);
    assert.equal(xssRes.status, 200, "TC-SEC-07 search handles XSS/SQLi safely without 500");
    const xssHtml = await xssRes.text();
    assert.equal(xssHtml.includes("<script>window.__xss=1</script>"), false, "TC-SEC-07 raw script tag never unescaped");

    // ── 3. CONCURRENCY RACE CONDITIONS & IDOR & WEBHOOK TAMPERING (TC-CONC-01..02, TC-SEC-04..05) ─
    const freeRoomRes = await query<{ maphong: number }>(
      `SELECT p.maphong
       FROM phong p
       WHERE p.trangthai = 'Trong' AND COALESCE(p.tinhtrangphong, 'Tot') = 'Tot' AND p.sokhachtoida >= 2
       ORDER BY p.maphong DESC
       LIMIT 1`
    );
    const targetRoomId = Number(freeRoomRes.rows[0]?.maphong || 0);
    assert.ok(targetRoomId > 0, "Found free room for concurrency race test");

    const raceOffset = 180 + Math.floor(Math.random() * 60);
    const raceIn = dayjs().add(raceOffset, "day").format("YYYY-MM-DD");
    const raceOut = dayjs().add(raceOffset + 2, "day").format("YYYY-MM-DD");

    const clientA = new TestClient(baseUrl);
    const clientB = new TestClient(baseUrl);

    const prepSessionCsrf = async (c: TestClient) => {
      const formRes = await c.request(`/booking/rooms/${targetRoomId}?ngay_nhan=${raceIn}&ngay_tra=${raceOut}`);
      const html = await formRes.text();
      return (
        html.match(/name="_csrf"\s+value="([^"]+)"/)?.[1] ||
        html.match(/<meta\s+name="csrf-token"\s+content="([^"]*)"/i)?.[1] ||
        ""
      );
    };
    const [csrfA, csrfB] = await Promise.all([prepSessionCsrf(clientA), prepSessionCsrf(clientB)]);

    const buildConfirmForm = (csrf: string, name: string, phone: string, cccd: string, email: string) =>
      new URLSearchParams({
        _csrf: csrf,
        ten_khach: name,
        sdt: phone,
        cccd,
        email,
        so_nguoi: "2",
        ngay_nhan: raceIn,
        ngay_tra: raceOut,
        ma_km: "",
        services_json: "[]",
        btn_action: "confirm"
      }).toString();

    // TC-CONC-01: Fire two simultaneous confirm requests from two distinct sessions for the exact same room & dates!
    const [raceResA, raceResB] = await Promise.all([
      clientA.request(`/booking/rooms/${targetRoomId}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: buildConfirmForm(csrfA, "Khách Đua Luồng A", phoneA, `07920100${sfx1}`, emailA)
      }),
      clientB.request(`/booking/rooms/${targetRoomId}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: buildConfirmForm(csrfB, "Khách Đua Luồng B", phoneB, `07920200${sfx2}`, emailB)
      })
    ]);
    const [htmlA, htmlB] = await Promise.all([raceResA.text(), raceResB.text()]);
    const holdMatchA = htmlA.match(/data-hold-id="(\d+)"/);
    const holdMatchB = htmlB.match(/data-hold-id="(\d+)"/);
    const winners = [
      holdMatchA ? { winner: clientA, loser: clientB, holdId: Number(holdMatchA[1]), email: emailA } : null,
      holdMatchB ? { winner: clientB, loser: clientA, holdId: Number(holdMatchB[1]), email: emailB } : null
    ].filter((x): x is NonNullable<typeof x> => Boolean(x));

    assert.equal(winners.length, 1, "TC-CONC-01: Exactly ONE session must win the competing RoomHold!");
    const { winner, loser, holdId: winningHoldId } = winners[0];

    // TC-SEC-04: IDOR check — Loser session polling Winner's holdId must be rejected (403/404)!
    const idorPoll = await loser.request(`/api/booking/holds/${winningHoldId}`);
    assert.ok([403, 404].includes(idorPoll.status), `TC-SEC-04 IDOR hold poll blocked (${idorPoll.status})`);

    const ownerPollBefore = await (await winner.request(`/api/booking/holds/${winningHoldId}`)).json();
    const requiredDeposit = Number(ownerPollBefore.data.depositAmount);
    assert.ok(requiredDeposit > 0);

    // TC-SEC-05: Webhook tampering — bad API key, outgoing transfer, and underpayment must all be rejected!
    const sepayKey = String(process.env.SEPAY_API_KEY || "my-secret-key-123").trim();
    const badKeyRes = await anon.request("/api/webhook/sepay", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Apikey wrong-forged-key" },
      body: JSON.stringify({ content: `SEVQR ROOM${winningHoldId}`, transferAmount: requiredDeposit, transferType: "in", accountNumber: "108875396650" })
    });
    assert.ok([401, 403].includes(badKeyRes.status), "TC-SEC-05 bad SePay key rejected");

    await anon.request("/api/webhook/sepay", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Apikey ${sepayKey}` },
      body: JSON.stringify({ content: `SEVQR ROOM${winningHoldId}`, transferAmount: Math.max(1, requiredDeposit - 1000), transferType: "in", accountNumber: "108875396650" })
    });
    const stillPending = await (await winner.request(`/api/booking/holds/${winningHoldId}`)).json();
    assert.equal(stillPending.data.status, "PENDING", "TC-SEC-05 underpayment never confirms hold");

    // TC-CONC-02: Fire 3 simultaneous valid webhooks + 2 simultaneous owner status polls!
    const validWebhookPayload = JSON.stringify({
      content: `MBVCB.777888.SEVQR ROOM${winningHoldId}`,
      transferAmount: requiredDeposit,
      transferType: "in",
      accountNumber: "108875396650"
    });
    await Promise.all([
      anon.request("/api/webhook/sepay", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Apikey ${sepayKey}` }, body: validWebhookPayload }),
      anon.request("/api/webhook/sepay", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Apikey ${sepayKey}` }, body: validWebhookPayload }),
      anon.request("/api/webhook/sepay", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Apikey ${sepayKey}` }, body: validWebhookPayload }),
      winner.request(`/api/booking/holds/${winningHoldId}`),
      winner.request(`/api/booking/holds/${winningHoldId}`)
    ]);

    const finalPoll = await (await winner.request(`/api/booking/holds/${winningHoldId}`)).json();
    assert.equal(finalPoll.data.status, "PAID", "TC-CONC-02 hold transitioned to PAID");
    const txId = Number(finalPoll.data.transactionId);
    assert.ok(txId > 0);

    const txCountRes = await query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM giaodich gd
       JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
       WHERE kh.email = $1`,
      [winners[0].email]
    );
    assert.equal(txCountRes.rows[0]?.cnt, 1, "TC-CONC-02: Coalesced lock created EXACTLY 1 booking transaction!");

    // TC-SEC-04b: IDOR on Invoice — Loser session cannot view Winner's invoice!
    const idorInvoice = await loser.request(`/booking/invoice/${txId}`);
    assert.ok([302, 401, 403, 404].includes(idorInvoice.status), "TC-SEC-04b IDOR invoice blocked");

    // ── 4. CONCURRENT BURST LOAD & LATENCY TEST (TC-LOAD-01: 35 parallel requests) ─
    const loadPaths = [
      "/",
      "/booking/search?hotel_city=Da+Nang",
      "/promotions",
      "/tours",
      "/news",
      "/api/system/health",
      "/api/booking/recommendations?hotel_city=Da+Nang&so_khach=2"
    ];
    const burstPromises: Array<Promise<{ status: number; ms: number }>> = [];
    for (let i = 0; i < 35; i++) {
      const targetPath = loadPaths[i % loadPaths.length];
      burstPromises.push(
        (async () => {
          const t0 = performance.now();
          const r = await anon.request(targetPath);
          await r.arrayBuffer();
          return { status: r.status, ms: Math.round(performance.now() - t0) };
        })()
      );
    }
    const burstResults = await Promise.all(burstPromises);
    const errors5xx = burstResults.filter((r) => r.status >= 500);
    assert.equal(errors5xx.length, 0, "TC-LOAD-01: Zero 5xx errors under 35-request concurrent burst");
    const sortedMs = burstResults.map((r) => r.ms).sort((a, b) => a - b);

    console.log("QA_SUITE_PASSED=1");
    console.log(
      JSON.stringify({
        api_contract: "ok",
        security_rbac_csrf_idor_xss_webhook: "ok",
        concurrency_hold_race_winners: winners.length,
        concurrency_webhook_race_tx_count: txCountRes.rows[0]?.cnt,
        load_burst_requests: burstResults.length,
        load_burst_5xx: errors5xx.length,
        latency_min_ms: sortedMs[0],
        latency_p50_ms: percentile(sortedMs, 50),
        latency_p95_ms: percentile(sortedMs, 95),
        latency_max_ms: sortedMs[sortedMs.length - 1]
      })
    );
  } finally {
    await cleanupQaRecords([emailA, emailB], [phoneA, phoneB]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
}

main().catch((err) => {
  console.error("QA_SUITE_FAILED:", err);
  process.exit(1);
});
