# shellcheck shell=bash
# shellcheck disable=SC2034 # settings defined here are used by the commands that source this file
# Shared helpers for the Sociotix server commands (DEP-01). Installed as /usr/local/lib/sociotix/lib.sh by
# install-sociotix; sourced by deploy-sociotix, rollback-sociotix, sociotix-run and sociotix-backup.
#
# Rules every command follows:
#  - It only touches Sociotix's own paths: /srv/sociotix, /etc/sociotix, /var/backups/sociotix, /var/log/sociotix,
#    /opt/sociotix and the sociotix-* systemd units. Other projects on the VPS are never read or changed.
#  - Secrets are never printed. The env file is parsed (not sourced), and values are handed to child processes
#    through their environment only, never on a command line where other users could see them in `ps`.

SOCIOTIX_CONF=${SOCIOTIX_CONF:-/etc/sociotix/deploy.conf}
CR=$'\r'

die() { printf '✖ %s\n' "$*" >&2; exit 1; }
warn() { printf '! %s\n' "$*" >&2; }
log() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
  if [[ -n ${LOG_DIR:-} && -d $LOG_DIR ]]; then printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$LOG_DIR/deploy.log"; fi
}

require_root() { [[ $EUID -eq 0 ]] || die "Run this with sudo."; }

# deploy.conf holds non-secret settings only (port, branch, retention). Parsed, not sourced, so it can't run code.
load_conf() {
  [[ -r $SOCIOTIX_CONF ]] || die "Missing $SOCIOTIX_CONF (copy deploy/sociotix-deploy.conf.example)."
  local line n=0 k v
  while IFS= read -r line || [[ -n $line ]]; do
    n=$((n + 1))
    line=${line%"$CR"}
    [[ $line =~ ^[[:space:]]*(#|$) ]] && continue
    [[ $line =~ ^([A-Z][A-Z0-9_]*)=(.*)$ ]] || die "$SOCIOTIX_CONF line $n is not KEY=VALUE."
    k=${BASH_REMATCH[1]} v=${BASH_REMATCH[2]}
    case $k in
      STAGE | DOMAIN | REPO_URL | BRANCH | APP_PORT | NODE_VERSION | PG_BIN | KEEP_RELEASES | KEEP_PREDEPLOY_BACKUPS | KEEP_DAILY_BACKUPS | HEALTH_TIMEOUT | COMMERCE_LOCK) ;;
      *) die "$SOCIOTIX_CONF line $n: unknown setting $k." ;;
    esac
    printf -v "$k" '%s' "$v"
  done <"$SOCIOTIX_CONF"
  # Fixed locations: the systemd units and nginx templates refer to these exact paths.
  APP_USER=sociotix
  BASE_DIR=/srv/sociotix
  ENV_FILE=/etc/sociotix/sociotix.env
  BACKUP_DIR=/var/backups/sociotix
  LOG_DIR=/var/log/sociotix
  NODE_DIR=/opt/sociotix/node
  PG_BIN=${PG_BIN:-/usr/lib/postgresql/18/bin}
  STAGE=${STAGE:-production}
  BRANCH=${BRANCH:-main}
  NODE_VERSION=${NODE_VERSION:-}
  KEEP_RELEASES=${KEEP_RELEASES:-5}
  KEEP_PREDEPLOY_BACKUPS=${KEEP_PREDEPLOY_BACKUPS:-10}
  KEEP_DAILY_BACKUPS=${KEEP_DAILY_BACKUPS:-14}
  HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-90}
  COMMERCE_LOCK=${COMMERCE_LOCK:-true}
  [[ ${APP_PORT:-} =~ ^[0-9]{4,5}$ ]] || die "APP_PORT in $SOCIOTIX_CONF must be a port number."
  [[ ${DOMAIN:-} =~ ^[a-z0-9.-]+$ ]] || die "DOMAIN in $SOCIOTIX_CONF must be a host name like sociotix.com."
  [[ ${REPO_URL:-} == https://* || ${REPO_URL:-} == git@* ]] || die "REPO_URL in $SOCIOTIX_CONF must be a git URL."
  [[ $BRANCH =~ ^[A-Za-z0-9._/-]+$ ]] || die "BRANCH in $SOCIOTIX_CONF is not a branch name."
  [[ $STAGE == production || $STAGE == preview ]] || die "STAGE in $SOCIOTIX_CONF must be production or preview."
  [[ $COMMERCE_LOCK == true || $COMMERCE_LOCK == false ]] || die "COMMERCE_LOCK in $SOCIOTIX_CONF must be true or false."
  for v in KEEP_RELEASES KEEP_PREDEPLOY_BACKUPS KEEP_DAILY_BACKUPS HEALTH_TIMEOUT; do
    [[ ${!v} =~ ^[0-9]+$ ]] || die "$v in $SOCIOTIX_CONF must be a whole number."
  done
  REPO_DIR=$BASE_DIR/repo.git
  RELEASES_DIR=$BASE_DIR/releases
  CURRENT_LINK=$BASE_DIR/current
  STATE_FILE=$BASE_DIR/deploys.log
}

# The env file must be root:sociotix 0640, then it is parsed into ENV_VARS.
load_env_file() {
  [[ -f $ENV_FILE ]] || die "Missing $ENV_FILE (fill in deploy/production.env.example)."
  local owner mode
  owner=$(stat -c %U:%G "$ENV_FILE")
  mode=$(stat -c %a "$ENV_FILE")
  [[ $owner == "root:$APP_USER" && $mode == 640 ]] || die "$ENV_FILE must be owned by root:$APP_USER with mode 640 (is $owner $mode)."
  parse_env_file "$ENV_FILE"
}

# Reads KEY=VALUE lines into ENV_VARS the way systemd's EnvironmentFile does: optional surrounding quotes, values
# taken literally (so `EMAIL_FROM=Sociotix <no-reply@…>` is safe). Errors name the line number, never its content.
parse_env_file() {
  ENV_VARS=()
  local line n=0 k v first last
  while IFS= read -r line || [[ -n $line ]]; do
    n=$((n + 1))
    line=${line%"$CR"}
    [[ $line =~ ^[[:space:]]*(#|$) ]] && continue
    [[ $line =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || die "$1 line $n is not KEY=VALUE."
    k=${BASH_REMATCH[1]}
    v=${BASH_REMATCH[2]}
    if ((${#v} >= 2)); then
      first=${v:0:1}
      last=${v: -1}
      if [[ $first == "$last" && ($first == '"' || $first == "'") ]]; then v=${v:1:${#v}-2}; fi
    fi
    if [[ $v == *'<'*'>'* && $k != EMAIL_FROM ]]; then die "$1 line $n ($k) still has a <placeholder>."; fi
    ENV_VARS+=("$k=$v")
  done <"$1"
}

env_value() {
  local kv
  for kv in "${ENV_VARS[@]}"; do
    if [[ ${kv%%=*} == "$1" ]]; then
      printf '%s' "${kv#*=}"
      return 0
    fi
  done
  return 1
}

# Runs a command as the app user in a directory, with a clean environment: PATH to the private Node.js and a
# private npm cache. as_app_env adds the parsed env file. Nothing from the caller's environment leaks in.
as_app() {
  local dir=$1
  shift
  runuser -u "$APP_USER" -- env -i HOME="$BASE_DIR" PATH="$NODE_DIR/bin:/usr/local/bin:/usr/bin:/bin" LANG=C.UTF-8 \
    npm_config_cache="$BASE_DIR/.npm" npm_config_update_notifier=false NEXT_TELEMETRY_DISABLED=1 \
    bash -c 'cd "$1" && shift && exec "$@"' sociotix "$dir" "$@"
}
as_app_env() {
  local dir=$1
  shift
  runuser -u "$APP_USER" -- env -i HOME="$BASE_DIR" PATH="$NODE_DIR/bin:/usr/local/bin:/usr/bin:/bin" LANG=C.UTF-8 \
    npm_config_cache="$BASE_DIR/.npm" npm_config_update_notifier=false NEXT_TELEMETRY_DISABLED=1 "${ENV_VARS[@]}" \
    bash -c 'cd "$1" && shift && exec "$@"' sociotix "$dir" "$@"
}

# Splits DATABASE_URL into libpq variables (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE) in PG_VARS, so
# pg_dump never gets the password on its command line.
load_pg_vars() {
  local url
  url=$(env_value DATABASE_URL) || die "DATABASE_URL is missing from $ENV_FILE."
  mapfile -t PG_VARS < <(DATABASE_URL=$url "$NODE_DIR/bin/node" -e '
    const u = new URL(process.env.DATABASE_URL);
    const d = (s) => decodeURIComponent(s);
    console.log("PGHOST=" + (u.hostname || "127.0.0.1"));
    console.log("PGPORT=" + (u.port || "5432"));
    console.log("PGUSER=" + d(u.username));
    console.log("PGPASSWORD=" + d(u.password));
    console.log("PGDATABASE=" + d(u.pathname.slice(1)));
    const ssl = u.searchParams.get("sslmode");
    if (ssl) console.log("PGSSLMODE=" + ssl);')
  ((${#PG_VARS[@]} >= 5)) || die "Could not read DATABASE_URL."
}

# pg_dump in custom format, checked with pg_restore --list. Prints the file path. Root-only directory.
backup_database() {
  local label=$1 out
  install -d -m 700 -o root -g root "$BACKUP_DIR"
  out="$BACKUP_DIR/$label-$(date -u +%Y%m%dT%H%M%SZ).dump"
  load_pg_vars
  if ! env -i PATH=/usr/bin:/bin "${PG_VARS[@]}" "$PG_BIN/pg_dump" --format=custom --compress=6 --no-owner --file="$out.partial"; then
    rm -f "$out.partial"
    die "Database backup failed."
  fi
  if ! "$PG_BIN/pg_restore" --list "$out.partial" >/dev/null; then
    rm -f "$out.partial"
    die "Backup file is not readable by pg_restore."
  fi
  mv "$out.partial" "$out"
  chmod 600 "$out"
  printf '%s\n' "$out"
}

prune_backups() { # prune_backups <label> <keep>
  find "$BACKUP_DIR" -maxdepth 1 -name "$1-*.dump" -printf '%T@ %p\n' 2>/dev/null | sort -rn | tail -n +$(($2 + 1)) | cut -d' ' -f2- | xargs -r rm -f --
}

http_ok() { # http_ok <url> <expected body fragment>
  local body
  body=$(curl -fsS -m 5 -H 'cache-control: no-cache' "$1" 2>/dev/null) || return 1
  [[ $body == *"$2"* ]]
}

wait_web_healthy() { # wait_web_healthy <seconds>
  local deadline=$((SECONDS + $1))
  while ((SECONDS < deadline)); do
    if http_ok "http://127.0.0.1:$APP_PORT/api/health" '"status":"ok"'; then return 0; fi
    sleep 3
  done
  return 1
}

wait_worker_healthy() { # wait_worker_healthy <seconds>
  local deadline=$((SECONDS + $1))
  while ((SECONDS < deadline)); do
    if systemctl is-active --quiet sociotix-worker && http_ok "http://127.0.0.1:$APP_PORT/api/health/worker" '"worker":"ok"'; then return 0; fi
    sleep 5
  done
  return 1
}

current_release() { readlink -f "$CURRENT_LINK" 2>/dev/null || true; }

# Atomic switch: a new symlink is renamed over `current`, so there is never a moment without one.
switch_release() {
  [[ -d $1 ]] || die "Release $1 does not exist."
  ln -sfn "$1" "$BASE_DIR/.current.tmp"
  chown -h "$APP_USER:$APP_USER" "$BASE_DIR/.current.tmp"
  mv -T "$BASE_DIR/.current.tmp" "$CURRENT_LINK"
}

restart_services() {
  systemctl enable --quiet sociotix-web sociotix-worker
  systemctl restart sociotix-web sociotix-worker
}

migration_count() { # number of migrations a release ships
  local f=$1/drizzle/meta/_journal.json
  if [[ -f $f ]]; then grep -o '"idx"' "$f" | wc -l; else echo 0; fi
}

record() { # record <status> <sha> <release> [note]
  printf '%s\t%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" "$(basename "$3")" "${4:-}" >>"$STATE_FILE"
}

acquire_lock() {
  exec 9>/run/lock/sociotix-deploy.lock
  flock -n 9 || die "Another deploy or rollback is running."
}
