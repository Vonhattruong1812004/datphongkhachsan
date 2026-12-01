import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "db"]);

function parseBooleanFlag(value: string | undefined): boolean | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return undefined;
}

export function resolveEnvInput(raw: NodeJS.ProcessEnv) {
  const resolved: Record<string, string | undefined> = { ...raw };
  let urlRequiresSsl: boolean | undefined;

  if (raw.DATABASE_URL) {
    const parsedUrl = new URL(raw.DATABASE_URL);
    resolved.PGHOST = resolved.PGHOST || parsedUrl.hostname;
    resolved.PGPORT = resolved.PGPORT || parsedUrl.port || "5432";
    resolved.PGUSER = resolved.PGUSER || decodeURIComponent(parsedUrl.username);
    resolved.PGPASSWORD = resolved.PGPASSWORD || decodeURIComponent(parsedUrl.password);
    const dbName = parsedUrl.pathname.replace(/^\/+/, "");
    if (dbName) {
      resolved.PGDATABASE = resolved.PGDATABASE || dbName;
    }

    const sslMode = parsedUrl.searchParams.get("sslmode")?.toLowerCase();
    if (sslMode === "disable") {
      urlRequiresSsl = false;
    } else if (sslMode && ["require", "verify-ca", "verify-full", "no-verify"].includes(sslMode)) {
      urlRequiresSsl = true;
    }
  }

  return { resolved, urlRequiresSsl };
}

const rawSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3010),
  HOST: z.string().optional(),
  APP_NAME: z.string().default("Bento Booking"),
  SESSION_SECRET: z.string().min(8),
  DATABASE_URL: z.string().optional(),
  PGHOST: z.string(),
  PGPORT: z.coerce.number().default(5432),
  PGUSER: z.string(),
  PGPASSWORD: z.string(),
  PGDATABASE: z.string(),
  PGSCHEMA: z.string().default("abc_resort1"),
  PGSSL: z.string().optional(),
  TRUST_PROXY: z.string().optional(),
  COOKIE_SECURE: z.string().optional()
});

export function parseAppEnv(raw: NodeJS.ProcessEnv) {
  const { resolved, urlRequiresSsl } = resolveEnvInput(raw);
  const parsed = rawSchema.parse(resolved);
  const isProduction = parsed.NODE_ENV === "production";

  const explicitSsl = parseBooleanFlag(parsed.PGSSL);
  const ssl = explicitSsl ?? urlRequiresSsl ?? !LOCAL_HOSTS.has(parsed.PGHOST.toLowerCase());
  const host = parsed.HOST?.trim() || (isProduction ? "0.0.0.0" : "127.0.0.1");
  const trustProxy = parseBooleanFlag(parsed.TRUST_PROXY) ?? isProduction;
  const cookieSecure = parseBooleanFlag(parsed.COOKIE_SECURE) ?? isProduction;

  return {
    ...parsed,
    HOST: host,
    PGSSL: ssl,
    TRUST_PROXY: trustProxy,
    COOKIE_SECURE: cookieSecure
  };
}

export const env = parseAppEnv(process.env);
