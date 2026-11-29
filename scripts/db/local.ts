import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { Client } from "pg";
import { describeTarget, fail, loadEnvFiles, requireSafeTarget } from "./shared";

/**
 * Runs a real PostgreSQL server for local development without Docker or a
 * system install (binaries from the `embedded-postgres` dev dependency).
 * Credentials, port and database name come from DATABASE_URL in .env.local —
 * nothing is hard-coded. Data persists OUTSIDE the project folder (see DATA_DIR).
 * Press Ctrl+C to stop. If the terminal was closed instead, run
 * `npm run db:local -- --stop` to shut the server down cleanly.
 */

/**
 * Where the data lives. Deliberately outside the project: the dev server watches the project folder, and
 * PostgreSQL writes its files on every query, so a data folder inside it made each page load trigger a refresh,
 * which ran more queries — an endless reload loop. Override with SOCIOTIX_LOCAL_PG_DIR.
 */
const DATA_DIR = resolve(
  process.env.SOCIOTIX_LOCAL_PG_DIR ||
    (process.platform === "win32" ? join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "sociotix", "postgres") : join(homedir(), ".local", "share", "sociotix", "postgres")),
);
/** The old location (inside the project). Moved once to DATA_DIR, then kept, renamed, as a backup. */
const LEGACY_DIR = resolve(".local/postgres");

/** One-time move from the old in-project folder. Runs only while the server is stopped. */
function moveLegacyData() {
  if (!existsSync(LEGACY_DIR) || existsSync(join(DATA_DIR, "PG_VERSION"))) return;
  if (existsSync(join(LEGACY_DIR, "postmaster.pid"))) throw new Error(`A server is still running from ${LEGACY_DIR}. Stop it first (Ctrl+C in its terminal).`);
  console.log(`Moving local database files out of the project folder to ${DATA_DIR} …`);
  mkdirSync(DATA_DIR, { recursive: true });
  cpSync(LEGACY_DIR, DATA_DIR, { recursive: true });
  const backup = `${LEGACY_DIR}-moved-${new Date().toISOString().slice(0, 10)}`;
  renameSync(LEGACY_DIR, backup);
  console.log(`✔ Moved. The old copy is kept at ${backup}; delete it once everything works.`);
}

/** Stops a server left running in DATA_DIR, using the bundled pg_ctl. */
async function stopOrphan() {
  const running = [DATA_DIR, LEGACY_DIR].filter((d) => existsSync(join(d, "postmaster.pid")));
  if (!running.length) return console.log("Nothing to stop.");
  const os = process.platform === "win32" ? "windows" : process.platform;
  const { pg_ctl } = (await import(`@embedded-postgres/${os}-${process.arch}`)) as { pg_ctl: string };
  for (const d of running) execFileSync(pg_ctl, ["stop", "-D", d, "-m", "fast"], { stdio: "inherit" });
}

async function main() {
  if (process.argv.includes("--stop")) return stopOrphan();
  loadEnvFiles();
  const url = new URL(requireSafeTarget("db:local"));
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const database = url.pathname.replace(/^\//, "");
  if (!user || !password || !database) throw new Error("DATABASE_URL must include a user, password and database name for db:local.");

  moveLegacyData();
  const dir = DATA_DIR;
  mkdirSync(dir, { recursive: true });
  const pg = new EmbeddedPostgres({ databaseDir: dir, user, password, port: Number(url.port || 5432), persistent: true, onLog: () => {} });
  try {
    await pg.initialise();
  } catch {
    // Already initialised on an earlier run.
  }
  await pg.start();

  const admin = new Client({ host: url.hostname, port: Number(url.port || 5432), user, password, database: "postgres" });
  await admin.connect();
  const exists = await admin.query("select 1 from pg_database where datname = $1", [database]);
  if (!exists.rowCount) await admin.query(`create database "${database.replace(/"/g, "")}"`);
  await admin.end();

  console.log(`✔ PostgreSQL running at ${describeTarget(url.toString())}. Next: npm run db:migrate. Ctrl+C to stop.`);
  const stop = async () => {
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}

main().catch(fail);
