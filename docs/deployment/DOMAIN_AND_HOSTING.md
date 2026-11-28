# Sociotix domain, email and Hostinger VPS setup

Preparation only. No DNS record, mailbox, email provider or server has been created. Use with `STAGING_RUNBOOK.md`
(setup steps), `MONITORING_RECOVERY.md` and `RELEASE_CHECKLIST.md`.

## 1. Domains

| Address | Purpose | `APP_URL` | Indexed |
|---|---|---|---|
| `https://sociotix.com` | Production, the one canonical host | `https://sociotix.com` | Yes (public pages only) |
| `https://sociotix.com/dashboard` | Customer dashboard | — | No (`noindex`, robots disallow) |
| `https://sociotix.com/admin` | Admin panel (staff, MFA) | — | No (`noindex`, robots disallow) |
| `https://www.sociotix.com` | Permanent 301 to `https://sociotix.com` + same path | never | — |
| `https://staging.sociotix.com` | Staging (`APP_ENV=preview`) | `https://staging.sociotix.com` | No: `robots.txt` disallows all, nginx sends `X-Robots-Tag: noindex` |

- **`APP_URL` drives everything.** It sets canonical URLs, Open Graph URLs, the sitemap and email links, so the code
  holds no hard-coded production URL. Set it to the exact origin above: https, no `www`, no trailing slash.
- **Only production can be crawled.** Outside `APP_ENV=production`, `robots.txt` disallows everything and lists no
  sitemap. That is decided per request.
- **Build with the right `APP_URL`.** Pre-rendered pages fix their canonical and Open Graph URLs (and the sitemap)
  at build time. So each environment builds the same commit with its own env file loaded. A build without it bakes in
  `http://localhost:3000`, which was verified locally.
- **Why one host matters.** Session cookies use the `__Host-` prefix (exact host, `Secure`), and the CSRF check compares
  `Origin` with the host. One canonical host (www redirected) avoids split sign-ins. Staging and production cookies
  can never mix.
- **nginx.**
  - Staging: `deploy/nginx/sociotix.conf` as it is.
  - Production: in the same file, replace `staging.sociotix.com` with `sociotix.com`, delete the `X-Robots-Tag` line,
    and add `deploy/nginx/sociotix-www-redirect.conf`.
  - Production certificate: `certbot certonly --webroot -w /var/www/certbot -d sociotix.com -d www.sociotix.com`.

## 2. DNS records

Create these at the DNS host for `sociotix.com` (Hostinger's DNS zone editor if the domain is there). Lower the TTL to
300 a day before switching.

| Type | Name | Value | When |
|---|---|---|---|
| A | `staging` | Staging VPS IPv4 | Staging setup |
| AAAA | `staging` | Staging VPS IPv6 (only if nginx listens on it, which it does) | Staging setup |
| A | `@` | Production VPS IPv4 | Production launch |
| AAAA | `@` | Production VPS IPv6 | Production launch |
| CNAME | `www` | `sociotix.com.` | Production launch |
| CAA | `@` | `0 issue "letsencrypt.org"` | Optional: only Let's Encrypt may issue certificates |
| MX / TXT / CNAME | — | From the mailbox and sending providers (§3) | Before email tests |

## 3. Email

| Address | Use | Where it's configured |
|---|---|---|
| `hello@sociotix.com` | Public contact. Already shown in the privacy policy, brand assets and the marketplace. | A real mailbox |
| `support@sociotix.com` | Customer support | `SUPPORT_CONTACT_EMAIL`, a real mailbox |
| `no-reply@sociotix.com` | Transactional sender (verification, password reset) | `EMAIL_FROM="Sociotix <no-reply@sociotix.com>"` |
| `no-reply@staging.sociotix.com` | Staging sender, a separate subdomain so staging can't hurt production's reputation | Staging `EMAIL_FROM` |

There are two separate services:
- **Mailbox provider** for receiving `hello@` and `support@`, for example Hostinger Email, Google Workspace or Zoho.
- **Transactional sender** for `no-reply@`: Resend or Postmark (`EMAIL_TRANSPORT`).

Each gives exact records in its dashboard. Copy those; the shapes below show what to expect.

- **SPF.** Exactly one TXT record at `@`, listing every service that sends as `@sociotix.com`:
  `v=spf1 include:<mailbox provider> include:<sender, if it asks for one at the root> ~all`.
  - Resend and Postmark normally put their SPF on their own return-path subdomain (for example `send.` or
    `pm-bounces.`), so the root record often only needs the mailbox provider.
  - Never publish two SPF records.
- **DKIM.** One record per sending service, at the selector it names (for example `resend._domainkey` or
  `<id>.pm._domainkey`). Verify the staging subdomain separately (its own DKIM).
- **DMARC.** TXT at `_dmarc`:
  - Start with `v=DMARC1; p=none; rua=mailto:hello@sociotix.com; adkim=r; aspf=r`.
  - After 2–4 weeks of reports showing only your own services, change to `p=quarantine`, and later `p=reject`.
- **Check:** the sending provider's dashboard shows the domain as verified. A real verification email to Gmail shows
  `SPF: PASS`, `DKIM: PASS` and `DMARC: PASS` under "Show original".

## 4. Hostinger VPS

**Plan.** KVM 2 (2 vCPU, 8 GB RAM, NVMe) runs nginx, the web, the worker and PostgreSQL comfortably for a limited
launch. KVM 1 works for staging alone. Use **Ubuntu 24.04 LTS** without a control panel.

**Separate environments.** Staging and production never share secrets, databases, email senders or DNS names.
Production runs on the existing Hostinger VPS `187.127.97.25`, next to other projects. It is isolated by its own
system user, PostgreSQL cluster (port 5434), loopback port, Node.js copy, nginx site and systemd units. The
step-by-step installation, deploy and rollback commands are in **`PRODUCTION_DEPLOYMENT.md`**, which supersedes the
generic production steps below wherever they differ. A later staging environment needs its own VPS.

**Env file:** never load `/etc/sociotix/sociotix.env` into a shell with `set -a; . file`. Values such as
`EMAIL_FROM=Sociotix <no-reply@sociotix.com>` are read as shell redirects. Use `sudo sociotix-run <command>`, which
parses the file the way systemd does.

**Server baseline** (then follow `STAGING_RUNBOOK.md` steps 2–10):
1. **Access.** SSH keys only (`PasswordAuthentication no`, `PermitRootLogin prohibit-password`), and a sudo user for
   administration. Turn on Hostinger's VPS firewall in hPanel *and* `ufw`: allow 22 (your IPs), 80 and 443; deny
   the rest. Port 3000 and PostgreSQL's 5432 stay closed.
2. **Packages.**
   - Node.js 24 (the CI version, from NodeSource), nginx and certbot.
   - PostgreSQL 18 from the official PGDG apt repository, plus `pgbackrest`.
   - Turn on `unattended-upgrades` for security updates.
3. **App user.** `useradd --system --home /srv/sociotix sociotix`. Releases go in `/srv/sociotix/releases`, and the
   env file in `/etc/sociotix/sociotix.env`.

**PostgreSQL on the VPS** (Hostinger has no managed PostgreSQL):
- **Cluster and access.** UTF-8 cluster: `pg_createcluster 18 main --locale C.UTF-8 --start`. Listen on localhost
  only: `listen_addresses = 'localhost'`. In `pg_hba.conf`, allow only
  `host sociotix_staging sociotix_app 127.0.0.1/32 scram-sha-256`.
- **Database and role.** `CREATE ROLE sociotix_app LOGIN PASSWORD '<generated>';` then
  `CREATE DATABASE sociotix_staging OWNER sociotix_app ENCODING 'UTF8' LC_COLLATE 'C.UTF-8' LC_CTYPE 'C.UTF-8' TEMPLATE template0;`
- **Connection URL:** `DATABASE_URL=postgresql://sociotix_app:<password>@127.0.0.1:5432/sociotix_staging`. No
  `sslmode` is needed: the app accepts plain connections only to a loopback database.
- **Memory (8 GB).** `shared_buffers = 2GB`, `effective_cache_size = 5GB`, `work_mem = 16MB`. Keep
  `max_connections = 100`: the web uses at most 10, the worker 5 and `ops:check` 1.
- **Reference data:** `npm run db:migrate && npm run db:seed -- --deployed`. `db:seed` refuses staging and
  production without `--deployed`.

**Backups and point-in-time recovery: pgBackRest to off-site storage.**
- **Why.** A Hostinger snapshot copies the whole disk at one moment. It is useful before OS upgrades, but it isn't a
  consistent database backup and can't restore to a chosen minute. Backups must also live outside the VPS and outside
  Hostinger.
- **Configuration.** `deploy/postgres/pgbackrest.conf` is the template. It uses an S3-compatible bucket at another
  provider (for example Backblaze B2, Cloudflare R2 or Wasabi), encrypted, keeping 2 weekly full backups with daily
  differentials, plus continuous WAL archiving.
- **Setup.**
  1. In `postgresql.conf`, set `archive_mode = on` and `archive_command = 'pgbackrest --stanza=sociotix archive-push %p'`.
  2. Restart PostgreSQL, then run `pgbackrest --stanza=sociotix stanza-create`, `pgbackrest --stanza=sociotix check`
     and a first full backup.
- **Schedule** (cron, as `postgres`):
  - full backup on Sunday at 03:00: `pgbackrest --stanza=sociotix --type=full backup`;
  - differential every other day at 03:00: `--type=diff`.
- **Monitor.** Alert if the newest backup is older than 26 hours. `pgbackrest --stanza=sociotix info --output=json`
  shows the newest backup's `timestamp.stop`. Also alert on any `archive-push` error in the PostgreSQL log.
- **Point-in-time recovery.**
  1. On a fresh VPS (or the same one, with the cluster stopped and moved aside), run
     `pgbackrest --stanza=sociotix --delta --type=time "--target=2026-12-01 10:15:00+00" --target-action=promote restore`.
  2. Start PostgreSQL, then follow the checks in `MONITORING_RECOVERY.md` §3 (restore drill steps 2–6).
- **Drill:** restore to a temporary second VPS, then delete it. This proves the off-site copy works without the
  original server.

## 5. What you need to do (outside this repository)
1. Confirm you control `sociotix.com` and where its DNS is hosted.
2. Order the staging VPS (and later production), and add the firewall rules.
3. Create the off-site backup bucket and keys (stored only in `/etc/pgbackrest/pgbackrest.conf`, mode `0640`).
4. Choose the mailbox and sending providers, create the three addresses, and add SPF, DKIM and DMARC.
5. Then follow `STAGING_RUNBOOK.md` from step 2, and `RELEASE_CHECKLIST.md`.
