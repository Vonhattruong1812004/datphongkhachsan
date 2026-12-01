import { Pool } from "pg";
import { env } from "./env";

interface AppQueryResult<T> {
  rows: T[];
  rowCount: number | null;
}

export const pool = new Pool({
  host: env.PGHOST,
  port: env.PGPORT,
  user: env.PGUSER,
  password: env.PGPASSWORD,
  database: env.PGDATABASE,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  // Supabase Transaction Pooler (port 6543) rejects startup `options` parameter; Session mode (5432) & Direct PG accept it.
  ...(env.PGPORT !== 6543 ? { options: `-c search_path=${env.PGSCHEMA},public` } : {}),
  ...(env.PGSSL ? { ssl: { rejectUnauthorized: false } } : {})
});

if (env.PGPORT === 6543) {
  pool.on("connect", (client: { query: (sql: string) => Promise<unknown> }) => {
    void client.query(`SET search_path TO ${env.PGSCHEMA},public`).catch(() => undefined);
  });
}

export async function query<T = any>(
  text: string,
  params: unknown[] = []
): Promise<AppQueryResult<T>> {
  const result = await pool.query(text, params);
  return result as AppQueryResult<T>;
}

export async function withTransaction<T>(handler: (client: any) => Promise<T>) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL search_path TO ${env.PGSCHEMA},public`);
    const result = await handler(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
