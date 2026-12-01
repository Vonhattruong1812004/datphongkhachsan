import test from "node:test";
import assert from "node:assert/strict";
import { parseAppEnv } from "./env";

test("parseAppEnv parses traditional PG variables with local defaults", () => {
  const parsed = parseAppEnv({
    NODE_ENV: "development",
    SESSION_SECRET: "local_dev_secret_123",
    PGHOST: "127.0.0.1",
    PGPORT: "5432",
    PGUSER: "postgres",
    PGPASSWORD: "secret",
    PGDATABASE: "abc_resort1"
  });

  assert.equal(parsed.HOST, "127.0.0.1");
  assert.equal(parsed.PGSSL, false);
  assert.equal(parsed.TRUST_PROXY, false);
  assert.equal(parsed.COOKIE_SECURE, false);
  assert.equal(parsed.PGSCHEMA, "abc_resort1");
});

test("parseAppEnv parses Supabase DATABASE_URL and production defaults", () => {
  const parsed = parseAppEnv({
    NODE_ENV: "production",
    PORT: "10000",
    SESSION_SECRET: "prod_session_secret_123",
    DATABASE_URL: "postgresql://postgres.projref:p%40ss%231@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres"
  });

  assert.equal(parsed.PORT, 10000);
  assert.equal(parsed.HOST, "0.0.0.0");
  assert.equal(parsed.PGHOST, "aws-0-ap-southeast-1.pooler.supabase.com");
  assert.equal(parsed.PGPORT, 5432);
  assert.equal(parsed.PGUSER, "postgres.projref");
  assert.equal(parsed.PGPASSWORD, "p@ss#1");
  assert.equal(parsed.PGDATABASE, "postgres");
  assert.equal(parsed.PGSSL, true);
  assert.equal(parsed.TRUST_PROXY, true);
  assert.equal(parsed.COOKIE_SECURE, true);
});

test("parseAppEnv prefers DATABASE_URL over leftover local PG* variables", () => {
  const parsed = parseAppEnv({
    NODE_ENV: "production",
    SESSION_SECRET: "prod_session_secret_123",
    PGHOST: "127.0.0.1",
    PGUSER: "postgres",
    PGPASSWORD: "old_local_password",
    PGDATABASE: "abc_resort1",
    DATABASE_URL: "postgresql://postgres.projref:cloud_pass@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres"
  });

  assert.equal(parsed.PGHOST, "aws-0-ap-southeast-1.pooler.supabase.com");
  assert.equal(parsed.PGUSER, "postgres.projref");
  assert.equal(parsed.PGPASSWORD, "cloud_pass");
  assert.equal(parsed.PGDATABASE, "postgres");
  assert.equal(parsed.PGSSL, true);
});
