const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const destination = path.resolve(__dirname, "../.env");
if (fs.existsSync(destination)) {
  console.log("Existing .env preserved.");
  process.exit(0);
}

const secret = bytes => crypto.randomBytes(bytes).toString("hex");
const content = `# Private local release configuration. Do not commit.
NODE_ENV=production
PORT=3010
HOST=0.0.0.0
APP_NAME=Bento Booking
APP_PUBLIC_URL=http://localhost:3010
SESSION_SECRET=${secret(48)}
PGHOST=db
PGPORT=5432
PGUSER=bento_release
PGPASSWORD=${secret(24)}
PGDATABASE=abc_resort1
PGSCHEMA=abc_resort1
PGSSL=false
RELEASE_DB_PORT=5434
TRUST_PROXY=false
COOKIE_SECURE=false
AI_NEARBY_DISCOVERY=false
AI_INTENT_MODEL=shadow
AI_SEMANTIC_MODEL=off
AI_MODEL_CACHE=storage/ai-models
SEPAY_API_KEY=${secret(32)}
SEPAY_API_TOKEN=
SMTP_USER=
SMTP_PASS=
RELEASE_DEMO_PASSWORD=Bento@${secret(8)}
`;
fs.writeFileSync(destination, content, { flag: "wx", mode: 0o600 });
console.log("Created private .env with random credentials. Secrets are not printed.");
