# Sociotix production deployment (DEP-01)

How to install Sociotix on the Hostinger VPS (`187.127.97.25`) for `https://sociotix.com`, and how to deploy, roll
back, back up and recover afterwards. Everything in the repository is ready; **nothing has been run on the server
yet**. The VPS already hosts other projects, so every step below either only reads, or creates something that
belongs to Sociotix alone.

What stays off: checkout, live ordering, payment processing, supplier submissions, AI, social publishing and every
other unapproved integration. The six launch checks are never bypassed. `deploy-sociotix` refuses a release that
would switch any of them on (see [Safety rails](#safety-rails)).

## Contents

1. [What gets installed](#1-what-gets-installed)
2. [Before you start](#2-before-you-start)
3. [Initial installation, step by step](#3-initial-installation-step-by-step)
4. [Everyday commands](#4-everyday-commands)
5. [GitHub Actions deploys (manual approval)](#5-github-actions-deploys-manual-approval)
6. [Backups](#6-backups)
7. [Monitoring](#7-monitoring)
8. [Recovery procedures](#8-recovery-procedures)
9. [Prerequisites before going live](#9-prerequisites-before-going-live)

## 1. What gets installed

```
visitors ─https─▶ nginx (sociotix.com; www → 301 apex) ─▶ 127.0.0.1:3100  sociotix-web    (Next.js)
                                                                          sociotix-worker (pg-boss jobs)
                                                    both ─▶ 127.0.0.1:5434  PostgreSQL 18, cluster "sociotix"
```

| Item | Where | Shared with other projects? |
|---|---|---|
| System user | `sociotix` (no login shell) | No |
| Releases | `/srv/sociotix/releases/<UTC time>-<commit>`, live one at `/srv/sociotix/current` | No |
| Git mirror | `/srv/sociotix/repo.git` (bare clone of `main`) | No |
| Secrets | `/etc/sociotix/sociotix.env` (`root:sociotix`, mode `0640`) | No |
| Settings (not secret) | `/etc/sociotix/deploy.conf` | No |
| Node.js 24 | `/opt/sociotix/node` (private copy, checksum-verified) | No: the system `node`, if any, is untouched |
| PostgreSQL 18 | Its own cluster `18/sociotix` on port `5434`, localhost only, own `pg_hba.conf` | No: other clusters keep their port, settings and restarts |
| Database and role | `sociotix_production`, owned by `sociotix_app` (not a superuser) | No |
| Web port | `127.0.0.1:3100` (`APP_PORT`, change if taken) | No, and never opened in the firewall |
| nginx site | `/etc/nginx/sites-available/sociotix.conf` + `sociotix-www-redirect.conf` | nginx itself is shared; zone and upstream names are unique (`sv_*`, `sociotix_web`) |
| TLS | Let's Encrypt certificate `sociotix.com` + `www.sociotix.com` (webroot) | certbot is shared; this certificate is separate |
| systemd | `sociotix-web`, `sociotix-worker`, `sociotix-backup.timer`, `sociotix-healthcheck.timer` | No |
| Commands | `deploy-sociotix`, `rollback-sociotix`, `sociotix-run`, `sociotix-backup`, `sociotix-ci-deploy` in `/usr/local/bin` | No |
| Backups | `/var/backups/sociotix` (root only) + off-site pgBackRest | No |
| Logs | `journalctl -u sociotix-web` (and `-worker`), deploy log `/var/log/sociotix/deploy.log` | No |

Repository files: `deploy/bin/*` (commands), `deploy/systemd/*`, `deploy/nginx/sociotix-production.conf`,
`sociotix-www-redirect.conf`, `sociotix-acme.conf`, `deploy/postgres/*`, `deploy/production.env.example`,
`deploy/sociotix-deploy.conf.example`, `deploy/sudoers/sociotix-deploy`, `.github/workflows/deploy.yml`.

## 2. Before you start

You need:
- SSH access to the VPS as a user with `sudo`.
- **DNS** at your DNS host for `sociotix.com`: `A @ → 187.127.97.25` and `CNAME www → sociotix.com.` (plus `AAAA`
  records only if the VPS has IPv6). Certificates can't be issued until these resolve to the VPS.
- **A transactional email provider** (Resend or Postmark) with `sociotix.com` verified (SPF, DKIM, DMARC:
  `DOMAIN_AND_HOSTING.md` §3) and an API key. Production refuses to start without one, and the owner account is
  set up through an emailed link.
- On your own computer: this repository, with the local database running (for exporting the 59 prices).

Commands below are run on the VPS unless marked **[your PC]**. Copy each block as a whole.

## 3. Initial installation, step by step

### Step 1: Look before changing anything (read-only)

```bash
lsb_release -ds; uname -m; nproc; free -h; df -h /
sudo ss -ltnp                                     # ports in use: check 3100 and 5434 are NOT listed
ls -la /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null
sudo grep -rn "sociotix" /etc/nginx 2>/dev/null   # should print nothing
pg_lsclusters 2>/dev/null || echo "no PostgreSQL clusters"
ls /etc/apt/sources.list.d/
command -v node && node -v                        # whatever this is, Sociotix won't change it
sudo ufw status verbose
id sociotix 2>/dev/null; ls -d /srv/sociotix /etc/sociotix /opt/sociotix 2>/dev/null   # should print nothing
dig +short sociotix.com www.sociotix.com          # should print 187.127.97.25 (and sociotix.com.)
```

- If **3100** is taken, pick another free port and use it as `APP_PORT` in step 6.
- If **5434** is taken, use another port in steps 3–4 (`--port`, `sociotix-cluster.conf`) and in `DATABASE_URL`.
- If anything named `sociotix` already exists, stop and check what it is first.

### Step 2: Packages (adds only; nothing existing is removed or reconfigured)

```bash
sudo apt-get update
sudo apt-get install -y git curl ca-certificates xz-utils openssl nginx certbot
```

If nginx and certbot are already installed, apt leaves them and their configuration as they are.

PostgreSQL 18 from the official PGDG repository. Skip the first three lines if `ls /etc/apt/sources.list.d/` already
shows a `pgdg` list.

```bash
sudo install -d /usr/share/postgresql-common/pgdg
sudo curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" | sudo tee /etc/apt/sources.list.d/pgdg.list
pg_lsclusters 2>/dev/null | tee /tmp/clusters-before.txt
sudo apt-get update && sudo apt-get install -y postgresql-18 postgresql-client-18
pg_lsclusters
```

Installing `postgresql-18` may create an empty default cluster `18 main`. **Only if** `18 main` appears now but was
not in `/tmp/clusters-before.txt`, remove it. It is new, empty and unused:
`sudo pg_dropcluster 18 main --stop`. Never drop a cluster that existed before.

### Step 3: Get the deploy files onto the server

```bash
sudo install -d -m 755 /opt/sociotix
sudo git clone --depth 1 https://github.com/THINXIFY/Sociotix.git /opt/sociotix/bootstrap
cd /opt/sociotix/bootstrap && git log -1 --oneline
```

This checkout is used only for the first install. Later updates come from `/srv/sociotix/current`.

### Step 4: Sociotix's own PostgreSQL cluster, database and role

```bash
sudo pg_createcluster --port 5434 --locale C.UTF-8 --encoding UTF8 18 sociotix
sudo install -m 644 -o postgres -g postgres /opt/sociotix/bootstrap/deploy/postgres/sociotix-cluster.conf /etc/postgresql/18/sociotix/conf.d/sociotix.conf
sudo install -m 640 -o postgres -g postgres /opt/sociotix/bootstrap/deploy/postgres/pg_hba-sociotix.conf /etc/postgresql/18/sociotix/pg_hba.conf
sudo systemctl enable --now postgresql@18-sociotix
sudo systemctl restart postgresql@18-sociotix
pg_lsclusters      # 18 sociotix 5434 online
```

Create the role and database. The password is generated on the server and never typed or shown. Keep the shell
open, because `DBPASS` is used again in step 5.

```bash
DBPASS=$(openssl rand -hex 24)
printf "CREATE ROLE sociotix_app LOGIN PASSWORD '%s';\n" "$DBPASS" | sudo -u postgres psql -p 5434 -v ON_ERROR_STOP=1 -q
sudo -u postgres psql -p 5434 -v ON_ERROR_STOP=1 -c "CREATE DATABASE sociotix_production OWNER sociotix_app ENCODING 'UTF8' LC_COLLATE 'C.UTF-8' LC_CTYPE 'C.UTF-8' TEMPLATE template0;"
sudo -u postgres psql -p 5434 -v ON_ERROR_STOP=1 -c "REVOKE ALL ON DATABASE sociotix_production FROM PUBLIC;"
sudo -u postgres psql -p 5434 -d sociotix_production -tAc "SHOW server_encoding;"   # UTF8
```

### Step 5: Settings and secrets

```bash
sudo install -d -m 750 -o root -g root /etc/sociotix
sudo install -m 644 /opt/sociotix/bootstrap/deploy/sociotix-deploy.conf.example /etc/sociotix/deploy.conf
sudo nano /etc/sociotix/deploy.conf        # change APP_PORT only if 3100 was taken in step 1
```

Create the env file from the template, with the database password and two fresh keys filled in automatically:

```bash
AUTH=$(openssl rand -base64 32); ENC=$(openssl rand -base64 32)
sed -e "s|<password>|$DBPASS|" -e "s|^AUTH_SECRET=<generated>|AUTH_SECRET=$AUTH|" -e "s|^DATA_ENCRYPTION_KEY=<generated>|DATA_ENCRYPTION_KEY=$ENC|" \
  /opt/sociotix/bootstrap/deploy/production.env.example | sudo tee /etc/sociotix/sociotix.env >/dev/null
unset DBPASS AUTH ENC
sudo nano /etc/sociotix/sociotix.env       # set EMAIL_TRANSPORT (resend or postmark) and EMAIL_API_KEY
sudo grep -n '<' /etc/sociotix/sociotix.env   # only the EMAIL_FROM line may show "<"
```

Permissions are applied in step 6, once the `sociotix` group exists.

- Keep a copy of `AUTH_SECRET` and `DATA_ENCRYPTION_KEY` in a password manager.
- Losing `DATA_ENCRYPTION_KEY` makes stored MFA secrets unreadable.
- Never paste these values into chat, tickets or the repository.

### Step 6: Install the Sociotix commands, units, Node.js and nginx site

```bash
sudo bash /opt/sociotix/bootstrap/deploy/bin/install-sociotix
sudo chown root:sociotix /etc/sociotix /etc/sociotix/sociotix.env && sudo chmod 750 /etc/sociotix && sudo chmod 640 /etc/sociotix/sociotix.env
```

The installer:
1. Creates the `sociotix` user and folders.
2. Downloads Node.js `24.21.0` and checks its SHA-256 against nodejs.org.
3. Installs the commands and systemd units.
4. Refuses to continue if port `APP_PORT` is in use, or if another nginx site already serves `sociotix.com` or
   `www.sociotix.com`.
5. Because no certificate exists yet, installs only the port-80 challenge site and runs `nginx -t` before reloading.
   If `nginx -t` fails, it puts the old files back and leaves nginx unchanged.

If `ufw` is active, allow web traffic (`sudo ufw allow 'Nginx Full'`, if not already allowed). Also allow 80 and
443 in Hostinger's VPS firewall in hPanel. **Never open 3100 or 5434.**

### Step 7: HTTPS certificate, then the full nginx site

```bash
sudo certbot certonly --webroot -w /var/www/certbot -d sociotix.com -d www.sociotix.com \
  --deploy-hook "systemctl reload nginx" --agree-tos -m hello@sociotix.com --no-eff-email
sudo bash /opt/sociotix/bootstrap/deploy/bin/install-sociotix     # now installs the HTTPS site + www redirect
systemctl list-timers | grep -i certbot                           # automatic renewal is scheduled
```

Until the first deploy, `https://sociotix.com` returns `502 Bad Gateway`, because nothing listens on the app port
yet. That is expected.

### Step 8: First deploy

```bash
sudo deploy-sociotix
```

Expect 5–10 minutes.
1. It clones `main` and installs dependencies.
2. **Preflight:** checks the configuration, that postponed integrations and launch locks are off, and that checkout
   is closed.
3. Builds with `APP_URL=https://sociotix.com`.
4. Backs up the (empty) database.
5. Applies all migrations and the reference data: roles, ledger accounts, and the 118-service catalog with no
   prices and no launch checks.
6. Starts web and worker, then waits for `/api/health`.

Then check:

```bash
sudo deploy-sociotix --status
curl -sS https://sociotix.com/api/health          # {"status":"ok",...}
curl -sSI https://www.sociotix.com/pricing | head -3   # 301 → https://sociotix.com/pricing
curl -m 5 http://187.127.97.25:3100/ ; echo "exit $? (must fail: the app port is not public)"
```

### Step 9: Import the 59 service prices (prices only)

**[your PC]**, in the repository with the local database running:

```bash
npm run db:export-prices          # writes .local/service-prices.json (git-ignored) and prints its sha256
scp .local/service-prices.json <your-ssh-user>@187.127.97.25:/tmp/service-prices.json
```

The file holds only the latest price version of each standard catalog service:
- service ID, pricing model, estimated cost, price, minimum and maximum;
- no accounts, orders, wallets, ledger entries, sessions, demo or test data, and no launch-check evidence;
- a checksum, so an edited or damaged file is refused.

It contains estimated costs, so it is not committed.

On the VPS:

```bash
sudo install -m 600 -o sociotix -g sociotix /tmp/service-prices.json /srv/sociotix/import/service-prices.json && rm /tmp/service-prices.json
# The importer verifies the price checksum inside the file; it prints the same sha256 as db:export-prices did.
# (That is a checksum of the prices, not of the file, so `sha256sum` of the file shows a different value.)
sudo sociotix-run npm run -s db:import-prices -- --file /srv/sociotix/import/service-prices.json --deployed --dry-run
sudo sociotix-run npm run -s db:import-prices -- --file /srv/sociotix/import/service-prices.json --deployed
```

- The dry run must say `Would add 59 price versions; 0 already current` and `Purchasable services: 0`.
- The import checks every price against the admin rules before writing, including that every minimum order costs
  at least 1¢. One bad entry rejects the whole file.
- It appends new price versions and an audit entry per service. It never records a launch check, and it refuses the
  file if it would change how many services are purchasable.
- Running it again changes nothing.

Check: `https://sociotix.com/pricing` shows the prices with "ordering opens soon". Then delete the file:
`sudo rm /srv/sociotix/import/service-prices.json`.

### Step 10: Owner account with MFA

```bash
sudo sociotix-run npm run -s auth:bootstrap-owner -- --email <owner email> --name "<Owner Name>"
```

Open the emailed link (valid 2 hours), set a password, enrol MFA, and store the recovery codes offline. This runs
once.

### Step 11: Off-site backups and monitoring

Follow §6 (pgBackRest) and §7 (uptime monitor). Until then, the only backups are on the VPS disk itself.

### Step 12: Clean up

```bash
sudo rm -rf /opt/sociotix/bootstrap
```

From now on the installer runs from the live release: `sudo bash /srv/sociotix/current/deploy/bin/install-sociotix`.

## 4. Everyday commands

| Task | Command |
|---|---|
| Deploy latest `main` | `sudo deploy-sociotix` |
| Deploy a specific commit (must be on `main`) | `sudo deploy-sociotix <sha>` |
| Rebuild the live commit | `sudo deploy-sociotix --force` |
| Live release, health, recent deploys | `sudo deploy-sociotix --status` |
| List releases | `sudo rollback-sociotix --list` |
| Roll back to the previous healthy release | `sudo rollback-sociotix` |
| Roll back to a chosen release | `sudo rollback-sociotix <release-name>` |
| Run a script in the live release with the production env | `sudo sociotix-run npm run -s ops:check` |
| Back up now | `sudo sociotix-backup` |
| Logs | `journalctl -u sociotix-web -f`, `journalctl -u sociotix-worker -f`, `/var/log/sociotix/deploy.log` |
| After a release that changed `deploy/` | `sudo bash /srv/sociotix/current/deploy/bin/install-sociotix` |

**What a deploy does:**
1. Fetches `main` and refuses commits that aren't on it.
2. Unpacks the commit into a new release folder.
3. Runs `npm ci`.
4. Runs the preflight.
5. Builds with the env loaded.
6. Backs up with `pg_dump` and checks the dump.
7. Runs `db:migrate`, then `db:seed --deployed` (both additive and safe to repeat).
8. Switches `current` atomically and restarts.
9. Health-checks: if `/api/health` isn't ok within `HEALTH_TIMEOUT` (90 s), it switches back to the previous release
   by itself.
10. Checks the worker and HTTPS through nginx, records the deploy, and prunes to 5 releases and 10 pre-deploy
    backups.

A failure before step 8 leaves the live site untouched. Only one deploy or rollback runs at a time.

**Rollback compatibility:**
- Rollback switches **code only**.
- Migrations are additive (new tables and columns, never removals), so an older release runs on the newer schema.
  `rollback-sociotix` shows both releases' migration counts and says when the schema is newer.
- To undo data changes too, restore that release's pre-deploy backup (§8).
- If the rollback target isn't healthy, the original release is restored.

### Safety rails

`npm run ops:preflight` runs before every build. It refuses the release when:
- `APP_ENV` isn't `production` or `preview`, or `DEMO_MODE` is on;
- `PAYMENTS_BANK_ENABLED`, AI or social settings are switched on;
- the code locks for provider submissions, refunds, adjustments or financial operations are switched on;
- with `COMMERCE_LOCK=true` (the default in `deploy.conf`): public checkout is on, or any service is purchasable
  (all six launch checks recorded).

Set `COMMERCE_LOCK=false` only as part of the signed-off launch in `RELEASE_CHECKLIST.md`. It doesn't open
anything: it only stops refusing deploys once checkout is legitimately opened.

## 5. GitHub Actions deploys (manual approval)

`.github/workflows/deploy.yml`:
- runs after CI passes on a push to `main`, or by hand from the Actions tab;
- waits for approval in the `production` environment;
- confirms CI passed for that exact commit;
- then runs `deploy <sha>` over SSH.

The SSH key can run nothing else. It does nothing until `DEPLOY_ENABLED` is set.

**On the VPS:**

```bash
sudo useradd --create-home --shell /bin/bash sociotix-deploy
sudo install -d -m 700 -o sociotix-deploy -g sociotix-deploy /home/sociotix-deploy/.ssh
sudo visudo -cf /srv/sociotix/current/deploy/sudoers/sociotix-deploy && sudo install -m 440 /srv/sociotix/current/deploy/sudoers/sociotix-deploy /etc/sudoers.d/sociotix-deploy
sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub     # note this fingerprint
```

If `/etc/ssh/sshd_config` has an `AllowUsers` or `AllowGroups` line, add `sociotix-deploy` to it, then run
`sudo systemctl reload ssh`.

**[your PC]:**

```bash
ssh-keygen -t ed25519 -f sociotix-github-deploy -C github-actions -N ""
ssh-keyscan -t ed25519 187.127.97.25 > known_hosts.txt && ssh-keygen -lf known_hosts.txt   # must match the fingerprint above
```

**On the VPS**, install the public key with the forced command. Replace the key text with the contents of
`sociotix-github-deploy.pub`:

```bash
echo 'command="/usr/local/bin/sociotix-ci-deploy",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty ssh-ed25519 AAAA...REPLACE... github-actions' \
  | sudo tee /home/sociotix-deploy/.ssh/authorized_keys >/dev/null
sudo chown sociotix-deploy:sociotix-deploy /home/sociotix-deploy/.ssh/authorized_keys && sudo chmod 600 /home/sociotix-deploy/.ssh/authorized_keys
```

Test from your PC: `ssh -i sociotix-github-deploy sociotix-deploy@187.127.97.25 status` prints the status. Any
other command prints `Refused`.

**On GitHub** (repository Settings):
1. **Environments → New environment `production`.** Under Required reviewers, add yourself (this is the manual
   approval). Optionally limit deployment branches to `main`.
2. In the `production` environment, add these **Environment secrets**:
   - `DEPLOY_SSH_KEY`: the contents of the private key `sociotix-github-deploy`;
   - `DEPLOY_KNOWN_HOSTS`: the contents of `known_hosts.txt`.
3. Under **Secrets and variables → Actions → Variables**, add `DEPLOY_HOST=187.127.97.25` and
   `DEPLOY_USER=sociotix-deploy`.
4. Only then add `DEPLOY_ENABLED=true`.

Delete the private key file from your PC once it is stored in GitHub.

## 6. Backups

| Layer | What | Where | Schedule | Restores |
|---|---|---|---|---|
| Pre-deploy dump | `pg_dump` (custom format, verified with `pg_restore --list`) | `/var/backups/sociotix/predeploy-*.dump` | Every deploy, newest 10 kept | The database as it was just before that release |
| Daily dump | Same | `/var/backups/sociotix/daily-*.dump` | `sociotix-backup.timer`, 02:30, newest 14 kept | Any of the last 14 days |
| **Off-site PITR** | pgBackRest full + differential backups and continuous WAL, encrypted | S3-compatible bucket at another provider | Weekly full, daily differential | Any minute in the last ~14 days, even if the VPS is lost |

The dumps sit on the VPS disk, so they don't survive losing the server. **The pgBackRest layer is required before
launch.**

**pgBackRest setup:**
1. Create a bucket and access key at a different provider (Backblaze B2, Cloudflare R2 or Wasabi).
2. Run these commands:

```bash
sudo apt-get install -y pgbackrest
sudo install -m 640 -o postgres -g postgres /srv/sociotix/current/deploy/postgres/pgbackrest-production.conf /etc/pgbackrest/pgbackrest.conf
sudo nano /etc/pgbackrest/pgbackrest.conf          # fill every <value>; store the cipher passphrase in a password manager
sudo sed -i 's/^#archive_mode = on/archive_mode = on/; s/^#archive_command/archive_command/' /etc/postgresql/18/sociotix/conf.d/sociotix.conf
sudo systemctl restart postgresql@18-sociotix
sudo -u postgres pgbackrest --stanza=sociotix stanza-create
sudo -u postgres pgbackrest --stanza=sociotix check
sudo -u postgres pgbackrest --stanza=sociotix --type=full backup
sudo -u postgres pgbackrest --stanza=sociotix info
```

If `/etc/pgbackrest/pgbackrest.conf` already exists for another project, don't replace it. Add the `[sociotix]`
stanza to it (with `repo2-…` settings, if that project uses `repo1`), so the other project's backups are left alone.

Schedule it with `sudo crontab -u postgres -e`:

```
0 3 * * 0   pgbackrest --stanza=sociotix --type=full backup
0 3 * * 1-6 pgbackrest --stanza=sociotix --type=diff backup
```

## 7. Monitoring

- **On the server:** `sociotix-healthcheck.timer` runs `npm run ops:check` and `sociotix-backup --check` every 5
  minutes. Together they check web and worker health, TLS expiry, failed jobs in the last hour, database size and
  connections, and that a daily backup is less than 26 hours old.
  - A problem fails the unit: `systemctl list-units --failed`, `journalctl -u sociotix-healthcheck -n 50`.
- **From outside (required):** an uptime monitor such as UptimeRobot, Better Stack or Hetrix, alerting by email or
  phone:
  - `https://sociotix.com/api/health`: 200 and body contains `"status":"ok"`; alert after 2 failures;
  - `https://sociotix.com/api/health/worker`: 200; alert after 5 minutes;
  - certificate expiry under 14 days.
- **Restart counts:** `systemctl show -p NRestarts sociotix-web sociotix-worker`.
- Full thresholds: `MONITORING_RECOVERY.md`.

## 8. Recovery procedures

| Problem | Do this |
|---|---|
| Site down after a deploy | Usually rolled back automatically; check `sudo deploy-sociotix --status`. Otherwise `sudo rollback-sociotix`. |
| Web or worker crash-looping | `journalctl -u sociotix-web -n 200` (or `-worker`). Config errors name the variable, never the value. Fix `/etc/sociotix/sociotix.env`, then `sudo systemctl restart sociotix-web sociotix-worker`. |
| `/api/health` says `database` not ok | `pg_lsclusters`; `sudo systemctl status postgresql@18-sociotix`; `journalctl -u postgresql@18-sociotix -n 100`; check the disk with `df -h`. |
| Disk full | `sudo du -sh /var/backups/sociotix /srv/sociotix/releases /var/log/sociotix`. Lower `KEEP_*` in `deploy.conf`, and delete old dumps only once the off-site backups are confirmed. |
| Certificate problem | `sudo certbot renew --dry-run`; `sudo nginx -t`. |
| Bad data from a release | Restore its pre-deploy dump (below), then `sudo rollback-sociotix` to the code that matches. |
| Server lost | New VPS → steps 1–8 here (any commit) → pgBackRest restore to a chosen time (`DOMAIN_AND_HOSTING.md` §4) → `sudo deploy-sociotix` → health checks. |

**Restore a database backup.** This replaces live data, so take a fresh backup first. The broken database is kept
under a new name, not dropped.

```bash
sudo sociotix-backup                                    # a backup of the current state first
ls -lt /var/backups/sociotix/ | head                    # choose the dump to restore
sudo systemctl stop sociotix-healthcheck.timer sociotix-web sociotix-worker
sudo -u postgres psql -p 5434 -v ON_ERROR_STOP=1 -c "ALTER DATABASE sociotix_production RENAME TO sociotix_production_before_restore_$(date -u +%Y%m%d%H%M);"
sudo -u postgres psql -p 5434 -v ON_ERROR_STOP=1 -c "CREATE DATABASE sociotix_production OWNER sociotix_app ENCODING 'UTF8' LC_COLLATE 'C.UTF-8' LC_CTYPE 'C.UTF-8' TEMPLATE template0;"
sudo cat /var/backups/sociotix/<chosen>.dump | sudo -u postgres /usr/lib/postgresql/18/bin/pg_restore -p 5434 --no-owner --role=sociotix_app --exit-on-error -d sociotix_production
sudo systemctl start sociotix-web sociotix-worker sociotix-healthcheck.timer
sudo deploy-sociotix --status
```

Once the restored site has been checked, remove the renamed copy:
`sudo -u postgres psql -p 5434 -c "DROP DATABASE sociotix_production_before_restore_<time>;"`.

**Restore drill:** do this once before launch, then quarterly. Restore the newest daily dump into a scratch database
(`CREATE DATABASE sociotix_restore_test …`, same `pg_restore` command with `-d sociotix_restore_test`). Compare row
counts with production, record how long it took, then drop it. Also run a pgBackRest restore onto a temporary VPS
(`MONITORING_RECOVERY.md` §3).

## 9. Prerequisites before going live

These are outside the repository and have not been done:

1. **DNS:** `A @ → 187.127.97.25` and `CNAME www → sociotix.com.` (and `AAAA` only if the VPS has IPv6). Lower the TTL
   to 300 a day before.
2. **Transactional email:** Resend or Postmark account, `sociotix.com` verified (SPF, DKIM, DMARC), API key in the env
   file. Mailboxes for `hello@` and `support@`.
3. **Server access** for running sections 3 and 5, and a check that ports 3100 and 5434 are free there.
4. **Off-site backups:** bucket and keys at another provider, pgBackRest configured, first full backup, and a restore
   drill done.
5. **Uptime monitoring** with alerts to a person (§7).
6. **GitHub:** the `production` environment with required reviewers, the secrets and variables (§5). Until then,
   deploy with `sudo deploy-sociotix` on the server.
7. **Owner account** bootstrapped with MFA, and recovery codes stored offline.
8. **Still blocking orders, by design:**
   - D2 partial-delivery refunds;
   - an approved supplier and provider connection;
   - a payment method;
   - refunds enabled;
   - the six launch checks signed off per service;
   - supplier quotes for the 38 provisional prices (`docs/pricing/PRICE_SHEET.md`).

   Until these are done, the site is a public catalog with prices and accounts, and ordering is closed.
