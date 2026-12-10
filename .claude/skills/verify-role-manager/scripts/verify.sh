#!/usr/bin/env bash
# verify.sh: launch, check, drive and tear down Role Manager for verification.
# Usage: see ../SKILL.md, or run `verify.sh help`.
set -euo pipefail

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(git -C "$SKILL_DIR" rev-parse --show-toplevel)"
APP_DIR="$REPO_ROOT/apps/role-manager"
VERIFY_HOME="${VERIFY_HOME:-$HOME/.cache/verify-role-manager}"
HARNESS="$VERIFY_HOME/harness"
RUNS="$VERIFY_HOME/runs"
# Committed harness manifest + lockfile; the Playwright version comes from the lockfile.
HARNESS_SRC="$SKILL_DIR/harness"
PLAYWRIGHT_VERSION="$(node -p "require('$HARNESS_SRC/package-lock.json').packages['node_modules/playwright'].version")"
IMAGE_REPO="role-manager-verify"

die() { echo "verify: $*" >&2; exit 1; }
say() { echo "verify: $*"; }

usage() {
  cat <<EOF
verify.sh <command> [options]

  setup                         Install the pinned Playwright ($PLAYWRIGHT_VERSION) + Chromium into
                                $HARNESS (outside the repo). Idempotent.
  launch dev    [--port N]      Start the Vite dev server from this checkout (127.0.0.1, default port
                                from 5190 up). Prints RUN_ID.
  launch docker [--port N] [--image REF]
                                Build the root Dockerfile (tag $IMAGE_REPO:<run-id>) unless --image is
                                given, run it bound to 127.0.0.1:<port> -> 3000. Prints RUN_ID.
  doctor  [-r RUN_ID]           Read-only check: process/container ours and alive, port owned by it,
                                HTTP + SPA fallback, build revision, browser smoke. Exit 0 = drivable.
  drive   <journey...> [-r RUN_ID] [--contract ac|ownable|ownable2step|combined]
                                Run Playwright journeys (see features/README.md). Evidence goes to
                                the run's evidence dir.
  cleanup [-r RUN_ID] [--keep-image]
                                Stop what this run started (PID / container / image it built). Keeps
                                evidence.
  prove   <dev|docker> <journey...> [--port N] [--image REF] [--contract ...]
                                launch -> doctor -> drive -> cleanup in one call (cleanup always runs).
  runs                          List runs under $RUNS with their state.

RUN_ID defaults to \$VERIFY_RUN. Evidence: $RUNS/<run-id>/evidence/
EOF
}

# ---------- helpers ----------

port_listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null; }

pick_port() {
  local p=$1
  while [ -n "$(port_listening "$p")" ]; do p=$((p + 1)); done
  echo "$p"
}

resolve_run() {
  RUN_ID="${RUN_ID:-${VERIFY_RUN:-}}"
  [ -n "$RUN_ID" ] || die "no run id: pass -r <run-id> or export VERIFY_RUN (see 'verify.sh runs')"
  RUN_DIR="$RUNS/$RUN_ID"
  EVIDENCE="$RUN_DIR/evidence"
  [ -d "$RUN_DIR" ] || die "unknown run $RUN_ID ($RUN_DIR missing)"
}

load_instance() {
  resolve_run
  [ -f "$RUN_DIR/instance.env" ] || die "run $RUN_ID has no live instance (already cleaned up?)"
  # shellcheck disable=SC1091
  . "$RUN_DIR/instance.env"
}

# True if a ps command line is the vite server this run launched on $PORT ("--port 5190" must not
# match "--port 51900").
is_our_vite() {
  [[ "$1" == *vite* && " $1 " == *" --port $PORT "* ]]
}

wait_http() { # url timeout_s
  local _
  for _ in $(seq "$2"); do
    if curl -fsS -o /dev/null "$1" 2>/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}

# Ready = installed from the committed lockfile (same bytes) at the version it pins.
harness_ready() {
  cmp -s "$HARNESS_SRC/package-lock.json" "$HARNESS/package-lock.json" &&
    [ -f "$HARNESS/node_modules/playwright/package.json" ] &&
    [ "$(node -p "require('$HARNESS/node_modules/playwright/package.json').version")" = "$PLAYWRIGHT_VERSION" ]
}

# ---------- commands ----------

cmd_setup() {
  mkdir -p "$HARNESS"
  if ! harness_ready; then
    say "installing playwright@$PLAYWRIGHT_VERSION into $HARNESS (npm ci, hash-pinned lockfile)"
    cp "$HARNESS_SRC/package.json" "$HARNESS_SRC/package-lock.json" "$HARNESS/"
    npm ci --prefix "$HARNESS" --no-audit --no-fund --silent
  fi
  "$HARNESS/node_modules/.bin/playwright" install chromium >/dev/null
  say "harness ready: playwright $PLAYWRIGHT_VERSION in $HARNESS"
}

new_run() {
  RUN_ID="rm-$(date +%Y%m%d-%H%M%S)-$$"
  RUN_DIR="$RUNS/$RUN_ID"
  EVIDENCE="$RUN_DIR/evidence"
  mkdir -p "$EVIDENCE"
  # prove passes VERIFY_RUN_FILE so it learns the run id even when launch fails half-way
  if [ -n "${VERIFY_RUN_FILE:-}" ]; then echo "$RUN_ID" > "$VERIFY_RUN_FILE"; fi
}

write_instance() { # key=value...
  : > "$RUN_DIR/instance.env"
  local kv
  for kv in "$@"; do printf '%s\n' "${kv%%=*}=$(printf '%q' "${kv#*=}")" >> "$RUN_DIR/instance.env"; done
  cp "$RUN_DIR/instance.env" "$EVIDENCE/instance.env"
}

git_rev() {
  local sha dirty=""
  sha=$(git -C "$REPO_ROOT" rev-parse --short HEAD)
  # Tracked edits anywhere, or untracked files where Vite / the Docker build would pick them up.
  if [ -n "$(git -C "$REPO_ROOT" status --porcelain --untracked-files=no)" ] ||
    [ -n "$(git -C "$REPO_ROOT" ls-files --others --exclude-standard -- apps packages)" ]; then
    dirty="+dirty"
  fi
  echo "$sha$dirty"
}

cmd_launch() {
  local mode="${1:-}"; shift || true
  local port="" image=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --port) port="$2"; shift 2 ;;
      --image) image="$2"; shift 2 ;;
      *) die "launch: unknown option $1" ;;
    esac
  done
  case "$mode" in
    dev) launch_dev "$port" ;;
    docker) launch_docker "$port" "$image" ;;
    *) die "launch: mode must be dev or docker" ;;
  esac
}

launch_dev() {
  local port="${1:-}"
  [ -x "$REPO_ROOT/node_modules/.bin/vite" ] ||
    die "no node_modules in $REPO_ROOT. Install first: LOCAL_UI=false LOCAL_ADAPTERS=false pnpm install --frozen-lockfile"
  [ -n "$port" ] || port=$(pick_port 5190)
  [ -z "$(port_listening "$port")" ] || die "port $port is already in use; pick another with --port"
  new_run
  # Same server as `pnpm dev` (vite in apps/role-manager), called directly so the PID we record is
  # the server itself and --strictPort refuses to drift to another port.
  (cd "$APP_DIR" && exec nohup "$REPO_ROOT/node_modules/.bin/vite" --host 127.0.0.1 --port "$port" --strictPort) \
    > "$EVIDENCE/server.log" 2>&1 < /dev/null &
  local pid=$!
  write_instance MODE=dev RUN_ID="$RUN_ID" PORT="$port" URL="http://127.0.0.1:$port" PID="$pid" \
    REPO_ROOT="$REPO_ROOT" GIT_REV="$(git_rev)" STARTED_AT="$(date -u +%FT%TZ)"
  say "dev server pid $pid starting on 127.0.0.1:$port (log: $EVIDENCE/server.log)"
  if ! wait_http "http://127.0.0.1:$port/" 90; then
    tail -20 "$EVIDENCE/server.log" >&2
    die "dev server did not answer within 90s; run 'verify.sh cleanup -r $RUN_ID'"
  fi
  launched
}

launch_docker() {
  local port="${1:-}" image="${2:-}" built=0
  command -v docker >/dev/null || die "docker not found"
  docker info >/dev/null 2>&1 || die "docker daemon not reachable"
  [ -n "$port" ] || port=$(pick_port 3100)
  [ -z "$(port_listening "$port")" ] || die "port $port is already in use; pick another with --port"
  new_run
  local rev; rev="$(git_rev)"
  if [ -z "$image" ]; then
    image="$IMAGE_REPO:$RUN_ID"
    say "building $image from $REPO_ROOT (log: $EVIDENCE/docker-build.log); this takes minutes"
    write_instance MODE=docker RUN_ID="$RUN_ID" PORT="$port" URL="http://127.0.0.1:$port" \
      IMAGE="$image" IMAGE_BUILT=1 CONTAINER="" REPO_ROOT="$REPO_ROOT" GIT_REV="$rev" STARTED_AT="$(date -u +%FT%TZ)"
    if ! docker build --label "verify-role-manager.run=$RUN_ID" --label "verify-role-manager.git=$rev" \
      -t "$image" "$REPO_ROOT" > "$EVIDENCE/docker-build.log" 2>&1; then
      tail -30 "$EVIDENCE/docker-build.log" >&2
      die "docker build failed; run 'verify.sh cleanup -r $RUN_ID'"
    fi
    built=1
  fi
  local name="$RUN_ID"
  docker run -d --name "$name" --label "verify-role-manager.run=$RUN_ID" \
    -p "127.0.0.1:$port:3000" "$image" > "$EVIDENCE/container.id"
  write_instance MODE=docker RUN_ID="$RUN_ID" PORT="$port" URL="http://127.0.0.1:$port" \
    IMAGE="$image" IMAGE_ID="$(docker image inspect -f '{{.Id}}' "$image")" IMAGE_BUILT="$built" \
    CONTAINER="$name" REPO_ROOT="$REPO_ROOT" GIT_REV="$rev" STARTED_AT="$(date -u +%FT%TZ)"
  say "container $name ($image) starting on 127.0.0.1:$port"
  if ! wait_http "http://127.0.0.1:$port/" 60; then
    docker logs "$name" > "$EVIDENCE/server.log" 2>&1 || true
    tail -20 "$EVIDENCE/server.log" >&2
    die "container did not answer within 60s; run 'verify.sh cleanup -r $RUN_ID'"
  fi
  launched
}

launched() {
  say "launched RUN_ID=$RUN_ID"
  echo "export VERIFY_RUN=$RUN_ID"
}

cmd_doctor() {
  load_instance
  local fail=() report="$EVIDENCE/doctor.txt"
  {
    echo "doctor $(date -u +%FT%TZ) run=$RUN_ID mode=$MODE url=$URL"
    if [ "$MODE" = dev ]; then
      local cmdline; cmdline=$(ps -p "$PID" -o command= 2>/dev/null || true)
      if [ -z "$cmdline" ]; then fail+=("process $PID not running")
      elif ! is_our_vite "$cmdline"; then fail+=("pid $PID is not our vite: $cmdline")
      else echo "process: $PID $cmdline"; fi
      if port_listening "$PORT" | grep -qx "$PID"; then echo "port: $PORT owned by $PID"
      else fail+=("port $PORT not owned by $PID (owners: $(port_listening "$PORT" | tr '\n' ' '))"); fi
      echo "build: working tree $REPO_ROOT at $(git_rev) (launched at $GIT_REV)"
      [ "$(git_rev)" = "$GIT_REV" ] || echo "WARN: HEAD/dirty state changed since launch; Vite serves the current files"
    else
      local running; running=$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || echo missing)
      [ "$running" = true ] && echo "container: $CONTAINER running" || fail+=("container $CONTAINER state: $running")
      local label; label=$(docker inspect -f '{{index .Config.Labels "verify-role-manager.run"}}' "$CONTAINER" 2>/dev/null || true)
      [ "$label" = "$RUN_ID" ] || fail+=("container $CONTAINER is not labelled for run $RUN_ID")
      local mapped; mapped=$(docker port "$CONTAINER" 3000/tcp 2>/dev/null | head -1 || true)
      [ "$mapped" = "127.0.0.1:$PORT" ] && echo "port: $mapped -> 3000" || fail+=("port map is '$mapped', expected 127.0.0.1:$PORT")
      local img; img=$(docker inspect -f '{{.Image}}' "$CONTAINER" 2>/dev/null || true)
      [ "$img" = "$IMAGE_ID" ] && echo "build: image $IMAGE ($IMAGE_ID) from $GIT_REV" || fail+=("container image $img != $IMAGE_ID")
      docker logs "$CONTAINER" > "$EVIDENCE/server.log" 2>&1 || true
    fi
    local code title
    # curl prints 000 itself on connection failure; '|| true' only keeps set -e from aborting
    code=$(curl -s -o "$RUN_DIR/index.html" -w '%{http_code}' "$URL/" || true)
    title=$(grep -o '<title>[^<]*</title>' "$RUN_DIR/index.html" 2>/dev/null | head -1 || true)
    [ "$code" = 200 ] && [ "$title" = "<title>Role Manager</title>" ] && echo "http: / -> $code $title" ||
      fail+=("GET / -> $code '$title'")
    code=$(curl -s -o /dev/null -w '%{http_code}' "$URL/roles" || true)
    [ "$code" = 200 ] && echo "http: /roles (SPA fallback) -> $code" || fail+=("GET /roles -> $code")
    if [ "$MODE" = docker ]; then
      # Cache-Control from docker/static-web-server.toml. It relies on a 2.44.3 path-matching quirk,
      # so a static-web-server bump can break it: a hashed asset must stay immutable, a 404 no-store.
      local asset got
      asset=$(grep -o 'src="/assets/[^"]*\.js"' "$RUN_DIR/index.html" 2>/dev/null | head -1 | cut -d'"' -f2 || true)
      if [ -z "$asset" ]; then fail+=("no /assets/*.js script in index.html")
      else
        got=$(curl -s -o /dev/null -w '%{http_code} %header{cache-control}' "$URL$asset" || true)
        [ "$got" = "200 public, max-age=31536000, immutable" ] && echo "cache: $asset -> $got" ||
          fail+=("GET $asset -> '$got', expected '200 public, max-age=31536000, immutable'")
      fi
      got=$(curl -s -o /dev/null -w '%{http_code} %header{cache-control}' "$URL/assets/verify-missing.js" || true)
      [ "$got" = "404 no-store" ] && echo "cache: /assets/verify-missing.js -> $got" ||
        fail+=("GET /assets/verify-missing.js -> '$got', expected '404 no-store'")
    fi
    rm -f "$RUN_DIR/index.html"
    if harness_ready; then
      if node "$SKILL_DIR/scripts/drive.mjs" --url "$URL" --out "$EVIDENCE/doctor" --journey smoke --mode "$MODE" >"$RUN_DIR/smoke.out" 2>&1; then
        echo "browser: $(tail -1 "$RUN_DIR/smoke.out")"
      else
        fail+=("browser smoke failed: $(tail -3 "$RUN_DIR/smoke.out" | tr '\n' ' ')")
      fi
      rm -f "$RUN_DIR/smoke.out"
    else
      fail+=("harness missing: run 'verify.sh setup'")
    fi
    if [ ${#fail[@]} -eq 0 ]; then echo "DOCTOR OK"; else printf 'DOCTOR FAIL: %s\n' "${fail[@]}"; fi
  } | tee "$report"
  grep -q '^DOCTOR OK$' "$report"
}

cmd_drive() {
  local journeys=() contract=""
  while [ $# -gt 0 ]; do
    case "$1" in
      -r) RUN_ID="$2"; shift 2 ;;
      --contract) contract="$2"; shift 2 ;;
      -*) die "drive: unknown option $1" ;;
      *) journeys+=("$1"); shift ;;
    esac
  done
  [ ${#journeys[@]} -gt 0 ] || die "drive: name at least one journey (see features/README.md)"
  load_instance
  harness_ready || die "harness missing: run 'verify.sh setup'"
  local j rc=0 jrc
  for j in "${journeys[@]}"; do
    local out; out="$EVIDENCE/$j-$(date +%H%M%S)"
    say "driving $j against $URL -> $out"
    jrc=0
    node "$SKILL_DIR/scripts/drive.mjs" --url "$URL" --out "$out" --journey "$j" --mode "$MODE" \
      ${contract:+--contract "$contract"} || jrc=$?
    # exit 3 = BLOCKED (browser could not reach the data hosts): environment, not an app result
    if [ "$jrc" = 3 ] && [ "$rc" = 0 ]; then rc=3; elif [ "$jrc" != 0 ] && [ "$jrc" != 3 ]; then rc=1; fi
  done
  return $rc
}

cmd_cleanup() {
  local keep_image=0
  while [ $# -gt 0 ]; do
    case "$1" in
      -r) RUN_ID="$2"; shift 2 ;;
      --keep-image) keep_image=1; shift ;;
      *) die "cleanup: unknown option $1" ;;
    esac
  done
  resolve_run
  if [ ! -f "$RUN_DIR/instance.env" ]; then
    say "run $RUN_ID has no live instance; nothing to stop. Evidence: $EVIDENCE"
    return 0
  fi
  # shellcheck disable=SC1091
  . "$RUN_DIR/instance.env"
  if [ "$MODE" = dev ]; then
    local cmdline; cmdline=$(ps -p "$PID" -o command= 2>/dev/null || true)
    if is_our_vite "$cmdline"; then
      kill "$PID"
      local _; for _ in $(seq 20); do ps -p "$PID" >/dev/null 2>&1 || break; sleep 0.5; done
      ps -p "$PID" >/dev/null 2>&1 && kill -9 "$PID"
      say "stopped dev server pid $PID"
    elif [ -n "$cmdline" ]; then
      say "pid $PID is no longer our vite ($cmdline); not touching it"
    fi
  else
    if [ -n "${CONTAINER:-}" ] && docker inspect "$CONTAINER" >/dev/null 2>&1; then
      local label; label=$(docker inspect -f '{{index .Config.Labels "verify-role-manager.run"}}' "$CONTAINER")
      if [ "$label" = "$RUN_ID" ]; then
        docker logs "$CONTAINER" > "$EVIDENCE/server.log" 2>&1 || true
        docker rm -f "$CONTAINER" >/dev/null && say "removed container $CONTAINER"
      else
        say "container $CONTAINER is not labelled for $RUN_ID; not touching it"
      fi
    fi
    if [ "${IMAGE_BUILT:-0}" = 1 ] && [ "$keep_image" = 0 ] && docker image inspect "$IMAGE" >/dev/null 2>&1; then
      docker rmi "$IMAGE" >/dev/null && say "removed image $IMAGE"
    elif [ "${IMAGE_BUILT:-0}" = 1 ] && [ "$keep_image" = 1 ]; then
      say "kept image $IMAGE (remove later: docker rmi $IMAGE)"
    fi
  fi
  [ -z "$(port_listening "$PORT")" ] && say "port $PORT free" || say "WARN: port $PORT still has a listener"
  rm -f "$RUN_DIR/instance.env"
  echo "cleaned $(date -u +%FT%TZ)" > "$EVIDENCE/cleanup.txt"
  say "evidence kept: $EVIDENCE"
  ls "$EVIDENCE"
}

cmd_prove() {
  local mode="${1:-}"; shift || true
  local launch_args=() drive_args=() journeys=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --port|--image) launch_args+=("$1" "$2"); shift 2 ;;
      --contract) drive_args+=("$1" "$2"); shift 2 ;;
      -*) die "prove: unknown option $1" ;;
      *) journeys+=("$1"); shift ;;
    esac
  done
  [ ${#journeys[@]} -gt 0 ] || die "prove: name at least one journey"
  cmd_setup
  local runfile; runfile=$(mktemp)
  local rc=0
  (VERIFY_RUN_FILE="$runfile" cmd_launch "$mode" ${launch_args[@]+"${launch_args[@]}"}) || rc=1
  RUN_ID=$(cat "$runfile"); rm -f "$runfile"
  [ -n "$RUN_ID" ] || die "prove: launch failed before creating a run"
  if [ $rc != 0 ]; then
    say "launch failed; cleaning up $RUN_ID"
    cmd_cleanup -r "$RUN_ID"
    return 1
  fi
  trap 'cmd_cleanup -r "$RUN_ID"' EXIT
  cmd_doctor || rc=1
  if [ $rc = 0 ]; then cmd_drive -r "$RUN_ID" ${drive_args[@]+"${drive_args[@]}"} "${journeys[@]}" || rc=$?; fi
  case $rc in
    0) say "PROVE OK run=$RUN_ID" ;;
    3) say "PROVE BLOCKED run=$RUN_ID (browser network, not the app: re-run)" ;;
    *) say "PROVE FAIL run=$RUN_ID" ;;
  esac
  return $rc
}

cmd_runs() {
  [ -d "$RUNS" ] || { say "no runs yet"; return 0; }
  local d
  for d in "$RUNS"/*/; do
    [ -d "$d" ] || { say "no runs yet"; return 0; } # unmatched glob: empty runs dir
    d=${d%/}
    if [ -f "$d/instance.env" ]; then
      echo "$(basename "$d")  LIVE  $(grep -E '^(MODE|URL)=' "$d/instance.env" | tr '\n' ' ')"
    else
      echo "$(basename "$d")  cleaned  evidence: $d/evidence"
    fi
  done
}

cmd="${1:-help}"; shift || true
case "$cmd" in
  setup) cmd_setup ;;
  launch) cmd_launch "$@" ;;
  doctor)
    while [ $# -gt 0 ]; do case "$1" in -r) RUN_ID="$2"; shift 2 ;; *) die "doctor: unknown option $1" ;; esac; done
    cmd_doctor ;;
  drive) cmd_drive "$@" ;;
  cleanup) cmd_cleanup "$@" ;;
  prove) cmd_prove "$@" ;;
  runs) cmd_runs ;;
  help|-h|--help) usage ;;
  *) usage; exit 2 ;;
esac
