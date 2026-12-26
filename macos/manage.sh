#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DASHBOARD_DIR="$PROJECT_DIR/dashboard"
MACOS_DIR="$PROJECT_DIR/macos"
WHATSAPP_DIR="$PROJECT_DIR/whatsapp-bridge"
WHATSAPP_BIN="$WHATSAPP_DIR/bin/youros-whatsapp-bridge"
GO_BIN="$(command -v go || echo "/usr/local/go/bin/go")"
BUN_BIN="$(command -v bun || echo "$HOME/.bun/bin/bun")"
LOCAL_URL="${YOUROS_LOCAL_URL:-https://youros.localhost}"
CURL_BIN="/usr/bin/curl"
if [[ -x "/opt/homebrew/opt/curl/bin/curl" ]]; then
  CURL_BIN="/opt/homebrew/opt/curl/bin/curl"
elif [[ -x "/usr/local/opt/curl/bin/curl" ]]; then
  CURL_BIN="/usr/local/opt/curl/bin/curl"
elif command -v curl >/dev/null 2>&1; then
  CURL_BIN="$(command -v curl)"
fi
UID_NUM="$(id -u)"

SERVER_LABEL="com.youros.console.server"
EDGE_LABEL="com.youros.console.edge"
WHATSAPP_LABEL="com.youros.console.whatsapp"
MENUBAR_LABEL="com.youros.console.menubar"
BACKUP_LABEL="com.youros.console.backup"
POCKET_LABEL="com.youros.console.pocket"
TUNNEL_LABEL="com.youros.console.tunnel"
HEALER_LABEL="com.youros.console.healer"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
SERVER_PLIST="$LAUNCH_AGENTS_DIR/$SERVER_LABEL.plist"
EDGE_PLIST="$LAUNCH_AGENTS_DIR/$EDGE_LABEL.plist"
WHATSAPP_PLIST="$LAUNCH_AGENTS_DIR/$WHATSAPP_LABEL.plist"
MENUBAR_PLIST="$LAUNCH_AGENTS_DIR/$MENUBAR_LABEL.plist"
BACKUP_PLIST="$LAUNCH_AGENTS_DIR/$BACKUP_LABEL.plist"
POCKET_PLIST="$LAUNCH_AGENTS_DIR/$POCKET_LABEL.plist"
TUNNEL_PLIST="$LAUNCH_AGENTS_DIR/$TUNNEL_LABEL.plist"
HEALER_PLIST="$LAUNCH_AGENTS_DIR/$HEALER_LABEL.plist"
LOG_DIR="$HOME/Library/Logs/YourOS"
SERVER_LOG="$LOG_DIR/server.log"
SERVER_ERR_LOG="$LOG_DIR/server.err.log"
EDGE_LOG="$LOG_DIR/edge.log"
EDGE_ERR_LOG="$LOG_DIR/edge.err.log"
WHATSAPP_LOG="$LOG_DIR/whatsapp.log"
WHATSAPP_ERR_LOG="$LOG_DIR/whatsapp.err.log"
BACKUP_LOG="$LOG_DIR/backup.log"
POCKET_LOG="$LOG_DIR/pocket.log"
POCKET_ERR_LOG="$LOG_DIR/pocket.err.log"
TUNNEL_LOG="$LOG_DIR/tunnel.log"
TUNNEL_ERR_LOG="$LOG_DIR/tunnel.err.log"
HEALER_LOG="$LOG_DIR/healer.log"
HEALER_ERR_LOG="$LOG_DIR/healer.err.log"
APP_BUNDLE="/Applications/YourOS.app"

mkdir -p "$LOG_DIR" "$LAUNCH_AGENTS_DIR"

is_loaded() {
  launchctl print "gui/$UID_NUM/$1" >/dev/null 2>&1
}

get_pid() {
  launchctl print "gui/$UID_NUM/$1" 2>/dev/null | awk '/pid = / {print $3; exit}'
}

wait_for_health() {
  local tries=30
  for ((i=1; i<=tries; i++)); do
    if "$CURL_BIN" -sk --http3 --max-time 2 "$LOCAL_URL/api/health" 2>/dev/null | grep -q '"ok":true' \
      || "$CURL_BIN" -sk --http2 --max-time 2 "$LOCAL_URL/api/health" 2>/dev/null | grep -q '"ok":true'; then
      return 0
    fi
    sleep 0.3
  done
  return 1
}

start_unit() {
  local label="$1"
  local plist="$2"
  launchctl enable "gui/$UID_NUM/$label" 2>/dev/null || true
  if is_loaded "$label"; then
    launchctl kickstart -k "gui/$UID_NUM/$label"
  else
    launchctl bootstrap "gui/$UID_NUM" "$plist"
  fi
}

stop_unit() {
  local label="$1"
  if is_loaded "$label"; then
    launchctl bootout "gui/$UID_NUM/$label" 2>/dev/null || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      if ! is_loaded "$label"; then
        break
      fi
      sleep 0.2
    done
  fi
}

cmd_start() {
  if [[ ! -f "$SERVER_PLIST" || ! -f "$EDGE_PLIST" ]]; then
    echo "LaunchAgent plists missing. Run $MACOS_DIR/install.sh first." >&2
    exit 1
  fi
  start_unit "$SERVER_LABEL" "$SERVER_PLIST"
  sleep 0.3
  start_unit "$EDGE_LABEL" "$EDGE_PLIST"
  if wait_for_health; then
    echo "YourOS running (backend PID $(get_pid "$SERVER_LABEL"), edge PID $(get_pid "$EDGE_LABEL"))."
  else
    echo "Server started but health check failed. Check $SERVER_ERR_LOG and $EDGE_ERR_LOG" >&2
    exit 1
  fi
}

cmd_stop() {
  local was_running="false"
  if is_loaded "$EDGE_LABEL" || is_loaded "$SERVER_LABEL"; then
    was_running="true"
  fi
  stop_unit "$EDGE_LABEL"
  stop_unit "$SERVER_LABEL"
  if [[ "$was_running" == "true" ]]; then
    echo "YourOS server and edge proxy stopped."
  else
    echo "YourOS is already stopped."
  fi
}

cmd_restart() {
  if [[ ! -f "$SERVER_PLIST" || ! -f "$EDGE_PLIST" ]]; then
    echo "LaunchAgent plists missing. Run $MACOS_DIR/install.sh first." >&2
    exit 1
  fi
  start_unit "$SERVER_LABEL" "$SERVER_PLIST"
  sleep 0.3
  start_unit "$EDGE_LABEL" "$EDGE_PLIST"
  if wait_for_health; then
    echo "YourOS restarted (backend PID $(get_pid "$SERVER_LABEL"), edge PID $(get_pid "$EDGE_LABEL"))."
  else
    echo "Server restart failed health check. Check $SERVER_ERR_LOG and $EDGE_ERR_LOG" >&2
    exit 1
  fi
}

cmd_update() {
  local rebuild_app="${1:-}"
  echo "[update] Building dashboard frontend..."
  cd "$DASHBOARD_DIR"
  if [[ -f package.json && ( ! -d node_modules || package.json -nt node_modules ) ]]; then
    "$BUN_BIN" install
  fi
  "$BUN_BIN" run build
  echo "[update] Restarting server daemon..."
  cmd_restart
  if [[ "$rebuild_app" == "--app" ]]; then
    echo "[update] Rebuilding menu bar app..."
    "$MACOS_DIR/install.sh" --app-only
  fi
  echo "[update] Done."
}

cmd_sync() {
  echo "[sync] Refreshing live crypto & net worth..."
  cd "$DASHBOARD_DIR"
  "$BUN_BIN" run server/ingest_cli.ts --refresh-crypto
}

cmd_email_sync() {
  cd "$DASHBOARD_DIR"
  "$BUN_BIN" run server/email_sync_cli.ts trigger --source menubar --wait
}

cmd_backup() {
  echo "[backup] Creating encrypted AES-256-GCM snapshot..."
  cd "$DASHBOARD_DIR"
  "$BUN_BIN" run server/backup_cli.ts run
}

cmd_pocket_sync() {
  echo "[pocket] Syncing HeyPocket recordings & local audio inbox..."
  cd "$DASHBOARD_DIR"
  "$BUN_BIN" run server/pocket_cli.ts --sync
}

cmd_pocket_logs() {
  touch "$POCKET_LOG" "$POCKET_ERR_LOG"
  tail -n 60 -f "$POCKET_LOG" "$POCKET_ERR_LOG"
}

cmd_tunnel_restart() {
  if [[ ! -f "$TUNNEL_PLIST" ]]; then
    echo "Cloudflare PQ Tunnel LaunchAgent not installed yet. Run $MACOS_DIR/setup-pocket-tunnel.sh" >&2
    exit 1
  fi
  start_unit "$TUNNEL_LABEL" "$TUNNEL_PLIST"
  sleep 0.5
  echo "Cloudflare PQ Tunnel restarted (PID $(get_pid "$TUNNEL_LABEL"))."
}

cmd_tunnel_logs() {
  touch "$TUNNEL_LOG" "$TUNNEL_ERR_LOG"
  tail -n 60 -f "$TUNNEL_LOG" "$TUNNEL_ERR_LOG"
}

cmd_healer_tick() {
  cd "$DASHBOARD_DIR"
  "$BUN_BIN" run server/error_healer_cli.ts --tick
}

cmd_healer_status() {
  cd "$DASHBOARD_DIR"
  "$BUN_BIN" run server/error_healer_cli.ts --status
}

cmd_healer_logs() {
  touch "$HEALER_LOG" "$HEALER_ERR_LOG"
  tail -n 60 -f "$HEALER_LOG" "$HEALER_ERR_LOG"
}

cmd_glance() {
  "$CURL_BIN" -sk --http2 --max-time 2 "$LOCAL_URL/api/menubar/summary" 2>/dev/null \
    || "$CURL_BIN" -s --max-time 2 "http://127.0.0.1:4310/api/menubar/summary" 2>/dev/null
}

cmd_autostart() {
  local mode="$1"
  local bool_val="true"
  if [[ "$mode" == "off" ]]; then
    bool_val="false"
  fi
  for plist in "$SERVER_PLIST" "$EDGE_PLIST" "$WHATSAPP_PLIST" "$MENUBAR_PLIST"; do
    if [[ -f "$plist" ]]; then
      /usr/bin/plutil -replace RunAtLoad -bool "$bool_val" "$plist"
    fi
  done
  echo "Start at login set to: $bool_val"
}

cmd_whatsapp_build() {
  echo "[whatsapp] Compiling native Go WhatsApp bridge..."
  cd "$WHATSAPP_DIR"
  CGO_ENABLED=0 "$GO_BIN" build -ldflags="-s -w" -o "$WHATSAPP_BIN" ./cmd/whatsapp-bridge
  if [[ -f "$WHATSAPP_PLIST" ]]; then
    start_unit "$WHATSAPP_LABEL" "$WHATSAPP_PLIST"
    sleep 0.5
    echo "[whatsapp] Restarted WhatsApp bridge (PID $(get_pid "$WHATSAPP_LABEL"))."
  else
    echo "[whatsapp] Built binary at $WHATSAPP_BIN. Run $MACOS_DIR/install.sh to register LaunchAgent."
  fi
}

cmd_whatsapp_restart() {
  if [[ ! -f "$WHATSAPP_PLIST" ]]; then
    echo "WhatsApp LaunchAgent plist missing. Run $MACOS_DIR/install.sh first." >&2
    exit 1
  fi
  start_unit "$WHATSAPP_LABEL" "$WHATSAPP_PLIST"
  sleep 0.4
  echo "WhatsApp Bridge restarted (PID $(get_pid "$WHATSAPP_LABEL"))."
}

cmd_whatsapp_logs() {
  touch "$WHATSAPP_LOG" "$WHATSAPP_ERR_LOG"
  tail -n 60 -f "$WHATSAPP_LOG" "$WHATSAPP_ERR_LOG"
}

cmd_status() {
  local running="false"
  local pid=""
  local edge_pid=""
  local wa_pid=""
  local healthy="false"
  local http2_ok="false"
  local http3_ok="false"
  local wa_ok="false"
  local autostart="false"

  if is_loaded "$SERVER_LABEL"; then
    pid="$(get_pid "$SERVER_LABEL" || true)"
  fi
  if is_loaded "$EDGE_LABEL"; then
    edge_pid="$(get_pid "$EDGE_LABEL" || true)"
  fi
  if is_loaded "$WHATSAPP_LABEL"; then
    wa_pid="$(get_pid "$WHATSAPP_LABEL" || true)"
  fi
  if [[ -n "$pid" && -n "$edge_pid" ]]; then
    running="true"
  fi

  if "$CURL_BIN" -sk --http3-only --max-time 2 "$LOCAL_URL/api/health" 2>/dev/null | grep -q '"ok":true'; then
    http3_ok="true"
    healthy="true"
  fi
  if "$CURL_BIN" -sk --http2 --max-time 2 "$LOCAL_URL/api/health" 2>/dev/null | grep -q '"ok":true'; then
    http2_ok="true"
    healthy="true"
  fi
  if "$CURL_BIN" -s --max-time 2 "http://127.0.0.1:4312/health" 2>/dev/null | grep -q '"ok":true'; then
    wa_ok="true"
  fi

  if [[ -f "$SERVER_PLIST" ]]; then
    if /usr/libexec/PlistBuddy -c "Print :RunAtLoad" "$SERVER_PLIST" 2>/dev/null | grep -qi "true"; then
      autostart="true"
    fi
  fi

  if [[ "${1:-}" == "--json" ]]; then
    printf '{"running":%s,"healthy":%s,"pid":"%s","edge_pid":"%s","whatsapp_pid":"%s","whatsapp_ok":%s,"http2":%s,"http3":%s,"autostart":%s}\n' \
      "$running" "$healthy" "$pid" "$edge_pid" "$wa_pid" "$wa_ok" "$http2_ok" "$http3_ok" "$autostart"
  else
    local server_state="stopped"
    local edge_state="stopped"
    local wa_state="stopped"
    if [[ -n "$pid" ]]; then server_state="running (PID $pid)"; fi
    if [[ -n "$edge_pid" ]]; then edge_state="running (PID $edge_pid)"; fi
    if [[ -n "$wa_pid" ]]; then wa_state="running (PID $wa_pid, health: $wa_ok)"; fi
    echo "Backend (h2c):   $server_state"
    echo "Edge (H3/H2):    $edge_state"
    echo "WhatsApp Bridge: $wa_state"
    echo "HTTP/3 (QUIC):   $http3_ok ($LOCAL_URL)"
    echo "HTTP/2 (ALPN):   $http2_ok ($LOCAL_URL)"
    echo "Start at login:  $autostart"
    echo "Server logs:     $SERVER_LOG"
    echo "Edge logs:       $EDGE_ERR_LOG"
    echo "WhatsApp logs:   $WHATSAPP_ERR_LOG"
    echo "Menu bar app:    $APP_BUNDLE"
  fi
}

cmd_logs() {
  touch "$SERVER_LOG" "$SERVER_ERR_LOG" "$EDGE_LOG" "$EDGE_ERR_LOG"
  tail -n 60 -f "$SERVER_LOG" "$SERVER_ERR_LOG" "$EDGE_LOG" "$EDGE_ERR_LOG"
}

cmd_uninstall() {
  launchctl bootout "gui/$UID_NUM/$EDGE_LABEL" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$SERVER_LABEL" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$WHATSAPP_LABEL" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$MENUBAR_LABEL" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$BACKUP_LABEL" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$POCKET_LABEL" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$TUNNEL_LABEL" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$HEALER_LABEL" 2>/dev/null || true
  rm -f "$EDGE_PLIST" "$SERVER_PLIST" "$WHATSAPP_PLIST" "$MENUBAR_PLIST" "$BACKUP_PLIST" "$POCKET_PLIST" "$TUNNEL_PLIST" "$HEALER_PLIST"
  rm -rf "$APP_BUNDLE"
  echo "Uninstalled YourOS LaunchAgents and menu bar app."
}

case "${1:-status}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  restart) cmd_restart ;;
  update) cmd_update "${2:-}" ;;
  whatsapp-build) cmd_whatsapp_build ;;
  whatsapp-restart) cmd_whatsapp_restart ;;
  whatsapp-logs) cmd_whatsapp_logs ;;
  sync) cmd_sync ;;
  email-sync) cmd_email_sync ;;
  backup) cmd_backup ;;
  pocket-sync) cmd_pocket_sync ;;
  pocket-logs) cmd_pocket_logs ;;
  tunnel-restart) cmd_tunnel_restart ;;
  tunnel-logs) cmd_tunnel_logs ;;
  healer-tick) cmd_healer_tick ;;
  healer-status) cmd_healer_status ;;
  healer-logs) cmd_healer_logs ;;
  glance) cmd_glance ;;
  autostart-on) cmd_autostart on ;;
  autostart-off) cmd_autostart off ;;
  status) cmd_status "${2:-}" ;;
  logs) cmd_logs ;;
  uninstall) cmd_uninstall ;;
  *)
    echo "Usage: $0 {start|stop|restart|update [--app]|whatsapp-build|whatsapp-restart|whatsapp-logs|sync|email-sync|backup|glance|autostart-on|autostart-off|status [--json]|logs|uninstall}" >&2
    exit 1
    ;;
esac
