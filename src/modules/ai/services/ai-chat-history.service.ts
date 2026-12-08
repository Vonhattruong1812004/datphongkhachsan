import { query } from "../../../config/database";

export interface StoredAiChatMessage {
  role: "user" | "assistant";
  text?: string;
  payload?: unknown;
  retry_message?: string;
  loading?: boolean;
}

export interface StoredAiChatSession {
  sessionId: string;
  title: string;
  messages: StoredAiChatMessage[];
  updatedAt: string;
}

const SESSION_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;
const MAX_MESSAGES_PER_SESSION = 24;
const MAX_SESSIONS_PER_USER = 20;

export class AiChatHistoryService {
  private ensurePromise: Promise<void> | null = null;

  private async ensureTable(): Promise<void> {
    if (!this.ensurePromise) {
      this.ensurePromise = (async () => {
        await query(`
          CREATE TABLE IF NOT EXISTS ai_chat_sessions (
            session_id VARCHAR(64) NOT NULL,
            account_id INT NOT NULL REFERENCES taikhoan(matk) ON DELETE CASCADE,
            title VARCHAR(180) NOT NULL DEFAULT 'Đoạn chat mới',
            messages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (account_id, session_id)
          )
        `);
        await query(`
          CREATE INDEX IF NOT EXISTS idx_ai_chat_sessions_account_updated
          ON ai_chat_sessions(account_id, updated_at DESC)
        `);
      })().catch((err) => {
        this.ensurePromise = null;
        throw err;
      });
    }
    return this.ensurePromise;
  }

  static sanitizeMessages(rawMessages: unknown): StoredAiChatMessage[] {
    if (!Array.isArray(rawMessages)) return [];
    const cleaned: StoredAiChatMessage[] = [];
    for (const item of rawMessages) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      if (rec.loading) continue;
      const role = rec.role === "user" ? "user" : rec.role === "assistant" ? "assistant" : null;
      if (!role) continue;
      const entry: StoredAiChatMessage = { role };
      if (typeof rec.text === "string" && rec.text.trim()) {
        entry.text = rec.text.trim().slice(0, 2000);
      }
      if (rec.payload && typeof rec.payload === "object") {
        entry.payload = rec.payload;
      }
      if (typeof rec.retry_message === "string" && rec.retry_message.trim()) {
        entry.retry_message = rec.retry_message.trim().slice(0, 500);
      }
      if (entry.text || entry.payload) {
        cleaned.push(entry);
      }
    }
    return cleaned.slice(-MAX_MESSAGES_PER_SESSION);
  }

  static deriveTitle(messages: StoredAiChatMessage[], explicitTitle?: unknown): string {
    if (typeof explicitTitle === "string" && explicitTitle.trim() && explicitTitle.trim() !== "Đoạn chat mới") {
      return explicitTitle.trim().replace(/\s+/g, " ").slice(0, 90);
    }
    const firstUser = messages.find((m) => m.role === "user" && typeof m.text === "string" && m.text.trim());
    if (firstUser?.text) {
      const raw = firstUser.text.trim().replace(/\s+/g, " ");
      return raw.length > 64 ? `${raw.slice(0, 61)}…` : raw;
    }
    return "Cuộc trò chuyện đặt phòng";
  }

  async listSessions(accountId: number): Promise<StoredAiChatSession[]> {
    const uid = Number(accountId);
    if (!Number.isInteger(uid) || uid <= 0) return [];
    await this.ensureTable();
    const res = await query<{
      session_id: string;
      title: string;
      messages_json: unknown;
      updated_at: string | Date;
    }>(
      `
        SELECT session_id, title, messages_json, updated_at
        FROM ai_chat_sessions
        WHERE account_id = $1
        ORDER BY updated_at DESC
        LIMIT $2
      `,
      [uid, MAX_SESSIONS_PER_USER]
    );
    return res.rows.map((row) => ({
      sessionId: row.session_id,
      title: row.title || "Cuộc trò chuyện đặt phòng",
      messages: AiChatHistoryService.sanitizeMessages(row.messages_json),
      updatedAt: new Date(row.updated_at).toISOString()
    }));
  }

  async upsertSession(
    accountId: number,
    input: { sessionId?: unknown; title?: unknown; messages?: unknown }
  ): Promise<StoredAiChatSession | null> {
    const uid = Number(accountId);
    if (!Number.isInteger(uid) || uid <= 0) return null;
    const sessionId = typeof input?.sessionId === "string" ? input.sessionId.trim() : "";
    if (!SESSION_ID_RE.test(sessionId)) return null;

    const messages = AiChatHistoryService.sanitizeMessages(input?.messages);
    await this.ensureTable();

    if (messages.length === 0) {
      await query("DELETE FROM ai_chat_sessions WHERE account_id = $1 AND session_id = $2", [uid, sessionId]);
      return null;
    }

    const title = AiChatHistoryService.deriveTitle(messages, input?.title);
    const res = await query<{ updated_at: string | Date }>(
      `
        INSERT INTO ai_chat_sessions (session_id, account_id, title, messages_json, updated_at)
        VALUES ($1, $2, $3, $4::jsonb, NOW())
        ON CONFLICT (account_id, session_id)
        DO UPDATE SET
          title = EXCLUDED.title,
          messages_json = EXCLUDED.messages_json,
          updated_at = NOW()
        RETURNING updated_at
      `,
      [sessionId, uid, title, JSON.stringify(messages)]
    );

    await query(
      `
        DELETE FROM ai_chat_sessions
        WHERE account_id = $1
          AND session_id NOT IN (
            SELECT session_id
            FROM ai_chat_sessions
            WHERE account_id = $1
            ORDER BY updated_at DESC
            LIMIT $2
          )
      `,
      [uid, MAX_SESSIONS_PER_USER]
    ).catch(() => undefined);

    return {
      sessionId,
      title,
      messages,
      updatedAt: new Date(res.rows[0]?.updated_at ?? Date.now()).toISOString()
    };
  }

  async deleteSession(accountId: number, sessionId: string): Promise<boolean> {
    const uid = Number(accountId);
    if (!Number.isInteger(uid) || uid <= 0 || !SESSION_ID_RE.test(sessionId)) return false;
    await this.ensureTable();
    const res = await query("DELETE FROM ai_chat_sessions WHERE account_id = $1 AND session_id = $2", [uid, sessionId]);
    return Number(res.rowCount || 0) > 0;
  }

  async clearAllSessions(accountId: number): Promise<void> {
    const uid = Number(accountId);
    if (!Number.isInteger(uid) || uid <= 0) return;
    await this.ensureTable();
    await query("DELETE FROM ai_chat_sessions WHERE account_id = $1", [uid]);
  }
}

export const aiChatHistoryService = new AiChatHistoryService();
