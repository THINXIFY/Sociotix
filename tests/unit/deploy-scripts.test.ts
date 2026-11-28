import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/*
 * DEP-01: the server commands in deploy/bin. They need systemd, nginx and PostgreSQL, so the full flow runs only on
 * the VPS; here every script is syntax-checked, the order of the deploy steps is pinned, and the config and env-file
 * parsers run for real under bash. CI also runs shellcheck on these files.
 */

const BIN = "deploy/bin";
const scripts = readdirSync(BIN);
const read = (f: string) => readFileSync(join(BIN, f), "utf8");

const bash = (() => {
  for (const cmd of ["bash", "C:\\Program Files\\Git\\bin\\bash.exe"]) {
    const r = spawnSync(cmd, ["-c", "echo ok"], { encoding: "utf8" });
    if (r.stdout?.trim() === "ok") return cmd;
  }
  return null;
})();
const run = (script: string, env: Record<string, string> = {}) => spawnSync(bash!, ["-c", script], { encoding: "utf8", env: { ...process.env, ...env } });
const tmp = mkdtempSync(join(tmpdir(), "sv-deploy-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const posix = (p: string) => p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);

describe("deploy/bin scripts", () => {
  it("ships the expected commands, all LF, strict mode, no secrets echoed", () => {
    expect(scripts.sort()).toEqual(["deploy-sociotix", "install-sociotix", "rollback-sociotix", "sociotix-backup", "sociotix-ci-deploy", "sociotix-lib.sh", "sociotix-run"]);
    for (const f of scripts) {
      const s = read(f);
      expect(s, f).not.toContain("\r");
      if (f !== "sociotix-lib.sh") {
        expect(s.startsWith("#!/usr/bin/env bash\n"), f).toBe(true);
        expect(s, f).toMatch(/^set -Eeuo pipefail$/m);
      }
      // Never source the env file (values with spaces or <> would run as shell) and never print secret values.
      expect(s, f).not.toMatch(/(^|\s)(\.|source)\s+\S*sociotix\.env/m);
      expect(s, f).not.toMatch(/echo[^\n]*\$\{?(AUTH_SECRET|DATA_ENCRYPTION_KEY|EMAIL_API_KEY|DATABASE_URL|PGPASSWORD)/);
    }
    expect(readFileSync(".gitattributes", "utf8")).toMatch(/^deploy\/bin\/\*\s+text eol=lf$/m);
  });

  it.skipIf(!bash)("every script passes bash -n", () => {
    for (const f of scripts) {
      const r = spawnSync(bash!, ["-n", posix(join(process.cwd(), BIN, f))], { encoding: "utf8" });
      expect(r.status, `${f}: ${r.stderr}`).toBe(0);
    }
  });

  it("deploy-sociotix runs the release steps in a safe order", () => {
    const s = read("deploy-sociotix");
    const at = (needle: string) => {
      const i = s.indexOf(needle);
      expect(i, needle).toBeGreaterThan(-1);
      return i;
    };
    const order = [
      'merge-base --is-ancestor "$sha"',
      "git archive",
      "npm ci --no-audit",
      "ops:preflight -- --db",
      "npm run -s build",
      'backup_database "predeploy-',
      "db:migrate",
      "db:seed -- --deployed",
      'switch_release "$release"',
      "restart_services",
      'wait_web_healthy "$HEALTH_TIMEOUT"',
      'switch_release "$previous"',
      "record ok",
      // SEO-02: IndexNow runs only after a healthy, recorded release, and can never fail the deploy.
      "ops:indexnow",
    ].map(at);
    expect(s).toContain('ops:indexnow -- --state "$BASE_DIR/indexnow-state.json" || warn ');
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(s).toContain("acquire_lock");
    expect(s).toMatch(/COMMERCE_LOCK == true \]\] && lock=\(--commerce-lock\)/);
    // Dependencies install with dev dependencies (the worker runs through tsx).
    expect(s).not.toMatch(/--omit=dev|--production/);
  });

  it("rollback-sociotix switches code only, confirms first, and restores the live release if the target is unhealthy", () => {
    const s = read("rollback-sociotix");
    expect(s).toContain("--yes");
    expect(s).toMatch(/\[\[ -t 0 \]\] \|\| die/);
    expect(s).not.toMatch(/pg_restore|db:migrate|psql/);
    expect(s.indexOf('switch_release "$cur"')).toBeGreaterThan(s.indexOf('switch_release "$dir"'));
  });

  it("install-sociotix writes only Sociotix files and checks nginx before reloading", () => {
    const s = read("install-sociotix");
    const targets = [...s.matchAll(/\bput (?:-|"[^"]+") "?([^"\s]+)"?/g)].map((m) => m[1]!);
    expect(targets.length).toBeGreaterThan(5);
    for (const t of targets) expect(t, t).toMatch(/sociotix|\$c"?$|\$u"?$/);
    expect(s.indexOf("nginx -t")).toBeLessThan(s.indexOf("systemctl reload nginx"));
    expect(s).toMatch(/Another nginx config already serves/);
    expect(s).toMatch(/Something else already listens on port/);
    expect(s).toMatch(/sha256sum -c/);
  });
});

describe("GitHub Actions deploy workflow", () => {
  const wf = readFileSync(".github/workflows/deploy.yml", "utf8");

  it("is off until enabled, waits for approval in the production environment, and deploys only passed CI", () => {
    expect(wf).toMatch(/vars\.DEPLOY_ENABLED == 'true'/);
    expect(wf).toMatch(/environment:\n\s+name: production/);
    expect(wf).toMatch(/workflow_run\.conclusion == 'success'/);
    expect(wf).toMatch(/workflows\/ci\.yml\/runs\?head_sha=\$sha&status=success/);
    expect(wf).toMatch(/\^\[0-9a-f\]\{40\}\$/);
    expect(wf).toMatch(/cancel-in-progress: false/);
    expect(wf).toMatch(/^permissions:\n\s+contents: read\n\s+actions: read$/m);
  });

  it("never puts untrusted input or secrets straight into a shell command, and pins the host key", () => {
    const runBlocks = [...wf.matchAll(/run: \|\n((?:\s{10}.*\n?)+)/g)].map((m) => m[1]!);
    expect(runBlocks.length).toBe(2);
    for (const b of runBlocks) expect(b).not.toMatch(/\$\{\{/);
    expect(wf).toMatch(/StrictHostKeyChecking=yes/);
    expect(wf).toMatch(/"deploy \$SHA"/);
    expect(wf).not.toMatch(/uses: (?!actions\/)/);
  });
});

describe.skipIf(!bash)("parsers under bash", () => {
  const lib = posix(join(process.cwd(), BIN, "sociotix-lib.sh"));
  const conf = join(tmp, "deploy.conf");
  const envFile = join(tmp, "sociotix.env");

  it("load_conf reads the example config and rejects unknown or malformed settings", () => {
    writeFileSync(conf, readFileSync("deploy/sociotix-deploy.conf.example", "utf8"));
    const ok = run(`source "${lib}"; load_conf; echo "$STAGE|$DOMAIN|$APP_PORT|$BRANCH|$COMMERCE_LOCK|$BASE_DIR|$ENV_FILE"`, { SOCIOTIX_CONF: posix(conf) });
    expect(ok.stderr).toBe("");
    expect(ok.stdout.trim()).toBe("production|sociotix.com|3100|main|true|/srv/sociotix|/etc/sociotix/sociotix.env");
    for (const [why, extra] of [
      ["unknown key", "BASE_DIR=/tmp/evil"],
      ["not key=value", "this is not valid"],
      ["bad port", "APP_PORT=80; rm -rf /"],
      ["bad lock", "COMMERCE_LOCK=maybe"],
    ] as const) {
      writeFileSync(conf, `${readFileSync("deploy/sociotix-deploy.conf.example", "utf8")}\n${extra}\n`);
      const r = run(`source "${lib}"; load_conf; echo loaded`, { SOCIOTIX_CONF: posix(conf) });
      expect(r.status, why).not.toBe(0);
      expect(r.stdout, why).not.toContain("loaded");
    }
  });

  it("parse_env_file takes values literally (spaces, <>, quotes, $) and never runs them", () => {
    writeFileSync(
      envFile,
      ["# comment", "", "APP_URL=https://sociotix.com", "EMAIL_FROM=Sociotix <no-reply@sociotix.com>", 'QUOTED="two words"', "SINGLE='x y'", "LITERAL=$(touch pwned) `id` $HOME", "WINDOWS=crlf\r", "EMPTY="].join("\n"),
    );
    const r = run(`source "${lib}"; parse_env_file "${posix(envFile)}"; printf '%s\\n' "\${ENV_VARS[@]}"`, { HOME: "/home/x" });
    expect(r.stderr).toBe("");
    expect(r.stdout.split("\n").filter(Boolean)).toEqual([
      "APP_URL=https://sociotix.com",
      "EMAIL_FROM=Sociotix <no-reply@sociotix.com>",
      "QUOTED=two words",
      "SINGLE=x y",
      "LITERAL=$(touch pwned) `id` $HOME",
      "WINDOWS=crlf",
      "EMPTY=",
    ]);
    expect(readdirSync(process.cwd())).not.toContain("pwned");
  });

  it("parse_env_file refuses leftover placeholders and malformed lines without printing their values", () => {
    writeFileSync(envFile, "APP_URL=https://sociotix.com\nAUTH_SECRET=<generated>\n");
    const p = run(`source "${lib}"; parse_env_file "${posix(envFile)}"; echo parsed`);
    expect(p.status).not.toBe(0);
    expect(p.stderr).toMatch(/line 2 \(AUTH_SECRET\) still has a <placeholder>/);
    expect(p.stdout).not.toContain("parsed");
    writeFileSync(envFile, "GOOD=1\nsuper-secret-value-without-key\n");
    const m = run(`source "${lib}"; parse_env_file "${posix(envFile)}"`);
    expect(m.status).not.toBe(0);
    expect(m.stderr).toMatch(/line 2 is not KEY=VALUE/);
    expect(m.stderr).not.toContain("super-secret");
  });

  it("sociotix-ci-deploy accepts only `deploy <full sha>` or `status`", () => {
    const ci = posix(join(process.cwd(), BIN, "sociotix-ci-deploy"));
    for (const cmd of ["", "deploy", "deploy main", "deploy abc123", `deploy ${"a".repeat(40)}; rm -rf /`, `deploy ${"A".repeat(40)}`, "bash", "status && id"]) {
      const r = spawnSync(bash!, [ci], { encoding: "utf8", env: { ...process.env, SSH_ORIGINAL_COMMAND: cmd } });
      expect(r.status, JSON.stringify(cmd)).toBe(64);
      expect(r.stderr).toMatch(/Refused/);
    }
  });
});
