import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/*
 * OPS-01C: static checks of the staging templates in deploy/. nginx and systemd are not available on every
 * development machine, so the security invariants are checked here; `nginx -t` and `systemd-analyze verify`
 * still run on the staging host (docs/deployment/STAGING_RUNBOOK.md).
 */

const nginx = readFileSync("deploy/nginx/sociotix.conf", "utf8");
const code = nginx.replace(/#.*$/gm, "");
const unit = (name: string) => readFileSync(`deploy/systemd/${name}`, "utf8");

describe("nginx template", () => {
  it("is structurally sound: balanced braces and every directive terminated", () => {
    let depth = 0;
    for (const ch of code) {
      if (ch === "{") depth++;
      if (ch === "}") depth--;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
    for (const raw of code.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line === "}" || line.endsWith("{")) continue;
      expect(line, line).toMatch(/[;}]$/);
    }
  });

  it("overwrites X-Forwarded-For and blanks every other client-IP header", () => {
    expect(code).toMatch(/proxy_set_header\s+X-Forwarded-For\s+\$remote_addr;/);
    expect(code).not.toMatch(/\$proxy_add_x_forwarded_for/);
    for (const h of ["X-Real-IP", "Forwarded", "True-Client-IP", "CF-Connecting-IP"]) expect(code).toMatch(new RegExp(`proxy_set_header\\s+${h}\\s+"";`));
    // proxy_set_header in a location would silently drop the server-level overwrites above (nginx inheritance rule).
    const locations = [...code.matchAll(/\blocation\b[^{]*{([^}]*)}/g)].map((m) => m[1]!);
    expect(locations.length).toBeGreaterThan(8);
    for (const loc of locations) expect(loc).not.toMatch(/proxy_set_header/);
  });

  it("proxies only to the loopback app, redirects HTTP to HTTPS and blocks /dev", () => {
    expect(code).toMatch(/upstream sociotix_web\s*{\s*server 127\.0\.0\.1:3000;/);
    expect([...code.matchAll(/proxy_pass\s+([^;]+);/g)].every((m) => m[1] === "http://sociotix_web")).toBe(true);
    expect(code).toMatch(/return 301 https:\/\/\$host\$request_uri;/);
    expect(code).toMatch(/ssl_protocols TLSv1\.2 TLSv1\.3;/);
    expect(code).toMatch(/location \^~ \/dev { return 404; }/);
    expect(code).toMatch(/server_tokens off;/);
  });

  it("allows large bodies only on the upload routes that exist, and above the app's own limits", () => {
    expect(code).toMatch(/^\s*client_max_body_size 1m;/m);
    const bigger = [...code.matchAll(/location (?:=|~) (\S+)\s*{ client_max_body_size (\d+)m;/g)];
    expect(bigger.map((m) => m[1])).toEqual(["/api/content/media", "/api/admin/blog/media", "^/api/admin/digital-products/[^/]+/files$"]);
    expect(existsSync("src/app/api/content/media/route.ts")).toBe(true);
    expect(existsSync("src/app/api/admin/blog/media/route.ts")).toBe(true);
    expect(existsSync("src/app/api/admin/digital-products/[id]/files/route.ts")).toBe(true);
    for (const m of bigger) expect(Number(m[2])).toBeLessThanOrEqual(9);
  });

  it("rate limits sign-in and APIs but never the health checks", () => {
    // Sign-in: only POSTs (form submissions) are limited; page views and prefetches aren't.
    expect(code).toMatch(/map \$request_method \$sv_auth_post_key {\s+POST\s+\$binary_remote_addr;\s+default "";\s+}/);
    expect(code).toMatch(/limit_req_zone \$sv_auth_post_key zone=sv_auth_post:10m rate=10r\/m;/);
    expect(code).toMatch(/limit_req zone=sv_auth_post burst=5 nodelay;/);
    expect(code).not.toMatch(/zone=sv_auth[:\s]/);
    expect(code).toMatch(/limit_req_status 429;/);
    for (const p of ["/api/health", "/api/health/worker"]) expect(code).toMatch(new RegExp(`location = ${p.replace(/\//g, "\\/")}\\s*{ proxy_pass http:\\/\\/sociotix_web; }`));
    // Every app auth page named in the sign-in rule exists.
    const auth = /\^\/\(([^)]+)\)\(\/\|\$\)/.exec(code)![1]!.split("|");
    const pages = (p: string) => readdirSync("src/app", { recursive: true, encoding: "utf8" }).some((f) => f.replace(/\\/g, "/").replace(/\([^)]+\)\//g, "") === `${p}/page.tsx`);
    for (const p of auth) expect(pages(p), p).toBe(true);
  });
});

describe("domains", () => {
  it("staging serves staging.sociotix.com and tells search engines not to index it", () => {
    const names = [...code.matchAll(/server_name\s+([^;]+);/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(new Set(["staging.sociotix.com"]));
    expect(code).toMatch(/ssl_certificate\s+\/etc\/letsencrypt\/live\/staging\.sociotix\.com\/fullchain\.pem;/);
    expect(code).toMatch(/^\s*add_header X-Robots-Tag "noindex, nofollow" always;/m);
  });

  it("production redirects www.sociotix.com permanently to https://sociotix.com, keeping the path", () => {
    const www = readFileSync("deploy/nginx/sociotix-www-redirect.conf", "utf8").replace(/#.*$/gm, "");
    expect([...www.matchAll(/server_name\s+([^;]+);/g)].map((m) => m[1])).toEqual(["www.sociotix.com", "www.sociotix.com"]);
    expect(www.match(/return 301 https:\/\/sociotix\.com\$request_uri;/g)).toHaveLength(2);
    expect(www).not.toMatch(/proxy_pass/);
  });
});

describe("systemd templates", () => {
  it("web binds loopback only and restarts automatically", () => {
    const web = unit("sociotix-web.service");
    expect(web).toMatch(/^ExecStart=\/opt\/sociotix\/node\/bin\/node \/srv\/sociotix\/current\/node_modules\/next\/dist\/bin\/next start --hostname 127\.0\.0\.1 --port 3000$/m);
    expect(web).toMatch(/^Restart=always$/m);
  });

  it("both units load secrets from the env file, run unprivileged and hardened", () => {
    for (const name of ["sociotix-web.service", "sociotix-worker.service"]) {
      const u = unit(name);
      for (const line of ["User=sociotix", "EnvironmentFile=/etc/sociotix/sociotix.env", "NoNewPrivileges=true", "ProtectSystem=strict", "ProtectHome=true", "PrivateTmp=true", "CapabilityBoundingSet=", "Restart=always", "WantedBy=multi-user.target"]) expect(u, `${name}: ${line}`).toContain(`\n${line}\n`);
      expect(u).not.toMatch(/^Environment=/m);
    }
  });

  it("worker runs the same command as `npm run worker`, on Sociotix's own Node.js", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    const cmd = /^ExecStart=\/opt\/sociotix\/node\/bin\/node \/srv\/sociotix\/current\/node_modules\/tsx\/dist\/cli\.mjs (.+)$/m.exec(unit("sociotix-worker.service"))![1];
    expect(`tsx ${cmd}`).toBe(pkg.scripts.worker);
    // The path the unit calls is tsx's real entry point.
    expect((JSON.parse(readFileSync("node_modules/tsx/package.json", "utf8")) as { bin: string }).bin).toBe("./dist/cli.mjs");
    expect((JSON.parse(readFileSync("node_modules/next/package.json", "utf8")) as { bin: Record<string, string> }).bin.next).toBe("./dist/bin/next");
  });

  it("backup and health-check timers run the installed commands", () => {
    expect(unit("sociotix-backup.service")).toMatch(/^ExecStart=\/usr\/local\/bin\/sociotix-backup$/m);
    expect(unit("sociotix-backup.timer")).toMatch(/^OnCalendar=\*-\*-\* 02:30:00$/m);
    expect(unit("sociotix-backup.timer")).toMatch(/^Persistent=true$/m);
    const hc = unit("sociotix-healthcheck.service");
    expect(hc).toMatch(/^ExecStart=\/usr\/local\/bin\/sociotix-run npm run -s ops:check$/m);
    expect(hc).toMatch(/^ExecStart=\/usr\/local\/bin\/sociotix-backup --check$/m);
    expect(unit("sociotix-healthcheck.timer")).toMatch(/^OnUnitActiveSec=5min$/m);
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["ops:check"]).toBeDefined();
  });
});

describe("production nginx (DEP-01)", () => {
  const prod = readFileSync("deploy/nginx/sociotix-production.conf", "utf8");
  const strip = (t: string) => t.replace(/#.*$/gm, "").replace(/\n\s*\n+/g, "\n").trim();

  it("is the staging config with only the documented production changes", () => {
    const expected = strip(nginx).replace(/staging\.sociotix\.com/g, "sociotix.com").replace(/^\s*add_header X-Robots-Tag "noindex, nofollow" always;\n/m, "");
    expect(strip(prod)).toBe(expected);
  });

  it("serves only sociotix.com, is indexable, and uses the shared certificate", () => {
    const c = strip(prod);
    expect(new Set([...c.matchAll(/server_name\s+([^;]+);/g)].map((m) => m[1]))).toEqual(new Set(["sociotix.com"]));
    expect(c).not.toMatch(/X-Robots-Tag/);
    expect(c).toMatch(/ssl_certificate\s+\/etc\/letsencrypt\/live\/sociotix\.com\/fullchain\.pem;/);
    // The www redirect uses the same certificate, so it must cover both names.
    expect(readFileSync("deploy/nginx/sociotix-www-redirect.conf", "utf8")).toMatch(/\/etc\/letsencrypt\/live\/sociotix\.com\/fullchain\.pem/);
  });

  it("first-certificate bootstrap answers ACME challenges on port 80 and proxies nothing", () => {
    const acme = strip(readFileSync("deploy/nginx/sociotix-acme.conf", "utf8"));
    expect(acme).toMatch(/server_name sociotix\.com www\.sociotix\.com;/);
    expect(acme).toMatch(/location \/\.well-known\/acme-challenge\/ { root \/var\/www\/certbot; }/);
    expect(acme).not.toMatch(/listen 443|ssl_certificate|proxy_pass|limit_req_zone|upstream/);
  });
});

describe("PostgreSQL for production (DEP-01)", () => {
  it("uses Sociotix's own cluster on port 5434, localhost only, with password auth for the app role only", () => {
    const conf = readFileSync("deploy/postgres/sociotix-cluster.conf", "utf8").replace(/#.*$/gm, "");
    expect(conf).toMatch(/^listen_addresses = 'localhost'$/m);
    expect(conf).toMatch(/^port = 5434$/m);
    expect(conf).toMatch(/^password_encryption = scram-sha-256$/m);
    const hba = readFileSync("deploy/postgres/pg_hba-sociotix.conf", "utf8").replace(/#.*$/gm, "").trim().split(/\r?\n/).map((l) => l.trim().split(/\s+/));
    expect(hba).toEqual([
      ["local", "all", "postgres", "peer"],
      ["host", "sociotix_production", "sociotix_app", "127.0.0.1/32", "scram-sha-256"],
      ["host", "sociotix_production", "sociotix_app", "::1/128", "scram-sha-256"],
    ]);
    const pgb = readFileSync("deploy/postgres/pgbackrest-production.conf", "utf8");
    expect(pgb).toMatch(/^pg1-path=\/var\/lib\/postgresql\/18\/sociotix$/m);
    expect(pgb).toMatch(/^pg1-port=5434$/m);
    expect(pgb).toMatch(/^repo1-cipher-type=aes-256-cbc$/m);
    for (const line of pgb.split(/\r?\n/).filter((l) => /^repo1-(s3-key|s3-key-secret|cipher-pass)=/.test(l))) expect(line).toMatch(/=<.+>$/);
  });
});

describe("nginx compatibility with the shared VPS (nginx 1.24)", () => {
  it("uses no directive newer than nginx 1.24 and never turns on HTTP/2 for the shared :443 socket", () => {
    for (const f of readdirSync("deploy/nginx").filter((n) => n.endsWith(".conf"))) {
      const body = readFileSync(`deploy/nginx/${f}`, "utf8").replace(/#.*$/gm, "");
      expect(body, f).not.toMatch(/^\s*http2\s+on\s*;/m);
      expect(body, f).not.toMatch(/^\s*listen[^;]*\bhttp2\b/m);
    }
  });
});

describe("page shown while the app is down (DEP-02)", () => {
  const page = readFileSync("deploy/nginx/sociotix-unavailable.html", "utf8");
  const installer = readFileSync("deploy/bin/install-sociotix", "utf8");

  it("replaces only nginx's own 502/504 with a 503 page, in staging and production alike", () => {
    for (const f of ["deploy/nginx/sociotix.conf", "deploy/nginx/sociotix-production.conf"]) {
      const body = readFileSync(f, "utf8").replace(/#.*$/gm, "");
      expect(body, f).toMatch(/^\s*error_page 502 504 =503 \/sociotix-unavailable\.html;$/m);
      expect(body, f).not.toMatch(/proxy_intercept_errors\s+on/);
      const loc = body.match(/location = \/sociotix-unavailable\.html \{([^}]*)\}/)?.[1] ?? "";
      expect(loc, f).toMatch(/^\s*internal;$/m);
      expect(loc, f).toMatch(/^\s*root \/usr\/local\/share\/sociotix;$/m);
      expect(loc, f).toMatch(/Retry-After/);
    }
  });

  it("is installed where nginx looks for it", () => {
    expect(installer).toContain("put \"$SRC/deploy/nginx/sociotix-unavailable.html\" /usr/local/share/sociotix/sociotix-unavailable.html 644");
  });

  it("is self-contained (the app's assets are unreachable while it shows) and not indexed", () => {
    expect(page).toMatch(/<meta name="robots" content="noindex">/);
    expect(page).not.toMatch(/<(script|link|img)\b/i);
    expect(page).not.toMatch(/url\(/);
    for (const m of page.matchAll(/href="([^"]+)"/g)) expect(m[1]).toMatch(/^(\/|mailto:)/);
  });
});
