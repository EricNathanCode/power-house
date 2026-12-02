/* npm run offline:setup   (add -- --yes to skip the RESTORE question)
   Offline Plan B: fills the LOCAL PostgreSQL on this laptop with the real store data.
   1. creates the tables (prisma migrate deploy), 2. loads the newest file in ../backups (or the one you name).
   Settings come from .env.offline (see README). It refuses to run against anything that is not localhost,
   so the online Neon database can never be touched by this script. */
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const host = (() => { try { return new URL(process.env.DATABASE_URL).hostname; } catch { return ""; } })();
if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
  console.error("Stopped: this only works on the local database. Run it with npm run offline:setup (it reads .env.offline).");
  process.exit(1);
}
process.env.DIRECT_URL = process.env.DIRECT_URL || process.env.DATABASE_URL;

const api = path.join(__dirname, "..");
const dir = path.join(api, "..", "backups");
const named = process.argv.slice(2).find((a) => a.endsWith(".json"));
const file = named ? path.resolve(named) : fs.existsSync(dir) && fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => path.join(dir, f)).pop();
if (!file) { console.error("No backup found. Make one while online first: npm run db:backup"); process.exit(1); }

const run = (cmd) => execSync(cmd, { cwd: api, stdio: "inherit", env: process.env });
console.log("1/2 Creating the tables in the local database...");
run("npx prisma migrate deploy");
console.log(`2/2 Loading ${path.basename(file)}...`);
run(`node scripts/db-restore.js "${file}"${process.argv.includes("--yes") ? " --yes" : ""}`);
console.log("Done. Start the offline store with: npm run start:offline");
