import { query } from "../../config/database";
import { logger } from "../../config/logger";
import type { DirectBookingHold } from "./direct-booking-hold-store";
import type { CustomerBookingHold } from "./customer-booking-hold-store";
import { SEPAY_ACCOUNT_NO, parseSepayCheckoutContent, parseSepayOrderId } from "./sepay";

let schemaEnsured: Promise<boolean> | null = null;
const lastSepayPollByHold = new Map<number, number>();
const lastSepayCheckoutPollByKey = new Map<string, number>();

function isTestEnv() {
  return process.env.NODE_ENV === "test"
    || Boolean(process.env.NODE_TEST_CONTEXT)
    || process.execArgv.some((arg) => arg === "--test" || arg.startsWith("--test="))
    || process.argv.some((arg) => arg === "--test" || arg.endsWith(".test.ts"));
}

async function ensureHoldTable(): Promise<boolean> {
  if (isTestEnv()) return false;
  if (!schemaEnsured) {
    schemaEnsured = query(
      `
        CREATE TABLE IF NOT EXISTS sepay_payment_holds (
          id BIGINT PRIMARY KEY,
          hold_type VARCHAR(24) NOT NULL,
          content VARCHAR(120) NOT NULL,
          status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
          expires_at TIMESTAMPTZ NOT NULL,
          payload JSONB NOT NULL,
          transaction_id INTEGER,
          booking_code VARCHAR(80),
          settled_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `
    )
      .then(() => true)
      .catch((error) => {
        schemaEnsured = null;
        logger.warn({ err: error }, "Could not ensure sepay_payment_holds table");
        return false;
      });
  }
  return schemaEnsured;
}

export class SepayHoldRepository {
  async saveDirectHold(hold: DirectBookingHold): Promise<void> {
    if (!(await ensureHoldTable())) return;
    try {
      await query(
        `
          INSERT INTO sepay_payment_holds (id, hold_type, content, status, expires_at, payload, transaction_id, booking_code, settled_at, updated_at)
          VALUES ($1, 'direct', $2, $3, $4::timestamptz, $5::jsonb, $6, $7, $8::timestamptz, NOW())
          ON CONFLICT (id) DO UPDATE
            SET status = EXCLUDED.status,
                payload = EXCLUDED.payload,
                transaction_id = EXCLUDED.transaction_id,
                booking_code = EXCLUDED.booking_code,
                settled_at = EXCLUDED.settled_at,
                updated_at = NOW()
        `,
        [
          hold.id,
          hold.content,
          hold.status,
          hold.expiresAt,
          JSON.stringify(hold),
          hold.transactionId ?? null,
          hold.bookingCode ?? null,
          hold.settledAt ?? null
        ]
      );
    } catch (error) {
      logger.warn({ err: error, holdId: hold.id }, "Failed to persist direct booking hold");
    }
  }

  async saveCustomerHold(hold: CustomerBookingHold): Promise<void> {
    if (!(await ensureHoldTable())) return;
    try {
      await query(
        `
          INSERT INTO sepay_payment_holds (id, hold_type, content, status, expires_at, payload, transaction_id, booking_code, settled_at, updated_at)
          VALUES ($1, 'customer', $2, $3, $4::timestamptz, $5::jsonb, $6, $7, $8::timestamptz, NOW())
          ON CONFLICT (id) DO UPDATE
            SET status = EXCLUDED.status,
                payload = EXCLUDED.payload,
                transaction_id = EXCLUDED.transaction_id,
                booking_code = EXCLUDED.booking_code,
                settled_at = EXCLUDED.settled_at,
                updated_at = NOW()
        `,
        [
          hold.id,
          hold.content,
          hold.status,
          hold.expiresAt,
          JSON.stringify(hold),
          hold.transactionId ?? null,
          hold.bookingCode ?? null,
          hold.settledAt ?? null
        ]
      );
    } catch (error) {
      logger.warn({ err: error, holdId: hold.id }, "Failed to persist customer booking hold");
    }
  }

  async loadDirectHold(id: number): Promise<DirectBookingHold | null> {
    if (!Number.isSafeInteger(id) || id <= 0 || !(await ensureHoldTable())) return null;
    try {
      const result = await query<{ payload: DirectBookingHold; status: string; transaction_id: number | null; booking_code: string | null }>(
        `
          SELECT payload, status, transaction_id, booking_code
          FROM sepay_payment_holds
          WHERE id = $1 AND hold_type = 'direct'
          LIMIT 1
        `,
        [id]
      );
      const row = result.rows[0];
      if (!row?.payload) return null;
      return {
        ...row.payload,
        id: Number(row.payload.id || id),
        status: (row.status as DirectBookingHold["status"]) || row.payload.status,
        transactionId: row.transaction_id ?? row.payload.transactionId,
        bookingCode: row.booking_code ?? row.payload.bookingCode
      };
    } catch (error) {
      logger.warn({ err: error, holdId: id }, "Failed to load direct booking hold from DB");
      return null;
    }
  }

  async loadCustomerHold(id: number): Promise<CustomerBookingHold | null> {
    if (!Number.isSafeInteger(id) || id <= 0 || !(await ensureHoldTable())) return null;
    try {
      const result = await query<{ payload: CustomerBookingHold; status: string; transaction_id: number | null; booking_code: string | null }>(
        `
          SELECT payload, status, transaction_id, booking_code
          FROM sepay_payment_holds
          WHERE id = $1 AND hold_type = 'customer'
          LIMIT 1
        `,
        [id]
      );
      const row = result.rows[0];
      if (!row?.payload) return null;
      return {
        ...row.payload,
        id: Number(row.payload.id || id),
        status: (row.status as CustomerBookingHold["status"]) || row.payload.status,
        transactionId: row.transaction_id ?? row.payload.transactionId,
        bookingCode: row.booking_code ?? row.payload.bookingCode
      };
    } catch (error) {
      logger.warn({ err: error, holdId: id }, "Failed to load customer booking hold from DB");
      return null;
    }
  }

  async findPendingHoldByPrefix(holdType: "customer" | "direct", orderIdPrefix: number): Promise<any | null> {
    const prefixStr = String(orderIdPrefix || "");
    if (prefixStr.length < 7 || !(await ensureHoldTable())) return null;
    try {
      const result = await query<{ id: string; payload: any; status: string }>(
        `
          SELECT id::text AS id, payload, status
          FROM sepay_payment_holds
          WHERE hold_type = $1
            AND status = 'PENDING'
            AND expires_at >= NOW()
            AND id::text LIKE $2 || '%'
          ORDER BY created_at DESC
          LIMIT 2
        `,
        [holdType, prefixStr]
      );
      if (result.rows.length !== 1) return null;
      const row = result.rows[0];
      return {
        ...row.payload,
        id: Number(row.id),
        status: (row.status as any) || row.payload.status
      };
    } catch {
      return null;
    }
  }

  async checkSepayUserApiTransfer(holdId: number, requiredAmount: number): Promise<number> {
    if (isTestEnv()) return 0;
    const apiToken = String(process.env.SEPAY_API_TOKEN || "").trim();
    if (!apiToken) return 0;

    const now = Date.now();
    const lastChecked = lastSepayPollByHold.get(holdId) || 0;
    if (now - lastChecked < 4000) return 0;
    lastSepayPollByHold.set(holdId, now);

    try {
      const holdStr = String(holdId);
      const url = `https://my.sepay.vn/userapi/transactions/list?account_number=${encodeURIComponent(SEPAY_ACCOUNT_NO)}&limit=20`;
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${apiToken}`,
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(4500)
      });
      if (!response.ok) return 0;
      const json = (await response.json()) as { transactions?: Array<Record<string, unknown>> };
      const transactions = Array.isArray(json?.transactions) ? json.transactions : [];
      for (const tx of transactions) {
        const txContent = String(tx.transaction_content || tx.content || "");
        const parsedOrderId = parseSepayOrderId(txContent);
        const parsedStr = parsedOrderId > 0 ? String(parsedOrderId) : "";
        const isOrderMatch =
          parsedOrderId === holdId ||
          (parsedStr.length >= 7 && holdStr.startsWith(parsedStr));
        const amountIn = Math.round(Number(tx.amount_in ?? tx.transferAmount ?? 0));
        if (isOrderMatch && amountIn >= Math.round(requiredAmount)) {
          return amountIn;
        }
      }
    } catch (error) {
      logger.debug({ err: error, holdId }, "SePay userapi poll skipped");
    }
    return 0;
  }

  async checkSepayUserApiCheckoutTransfer(transactionId: number, roomId: number, requiredAmount: number): Promise<number> {
    if (isTestEnv()) return 0;
    const apiToken = String(process.env.SEPAY_API_TOKEN || "").trim();
    if (!apiToken || requiredAmount <= 0) return 0;

    const pollKey = `${transactionId}:${roomId}`;
    const now = Date.now();
    const lastChecked = lastSepayCheckoutPollByKey.get(pollKey) || 0;
    if (now - lastChecked < 4000) return 0;
    lastSepayCheckoutPollByKey.set(pollKey, now);

    try {
      const url = `https://my.sepay.vn/userapi/transactions/list?account_number=${encodeURIComponent(SEPAY_ACCOUNT_NO)}&limit=20`;
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${apiToken}`,
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(4500)
      });
      if (!response.ok) return 0;
      const json = (await response.json()) as { transactions?: Array<Record<string, unknown>> };
      const transactions = Array.isArray(json?.transactions) ? json.transactions : [];
      for (const tx of transactions) {
        const txContent = String(tx.transaction_content || tx.content || "");
        const parsedCheckout = parseSepayCheckoutContent(txContent);
        const amountIn = Math.round(Number(tx.amount_in ?? tx.transferAmount ?? 0));
        if (
          parsedCheckout &&
          parsedCheckout.transactionId === transactionId &&
          parsedCheckout.roomId === roomId &&
          amountIn >= Math.round(requiredAmount)
        ) {
          return amountIn;
        }
      }
    } catch (error) {
      logger.debug({ err: error, transactionId, roomId }, "SePay userapi checkout poll skipped");
    }
    return 0;
  }
}

export const sepayHoldRepository = new SepayHoldRepository();
