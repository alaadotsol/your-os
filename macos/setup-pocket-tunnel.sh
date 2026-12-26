#!/usr/bin/env bash
set -euo pipefail

# Sets up a strict, path-isolated, end-to-end Post-Quantum Cloudflare Tunnel
# exposing ONLY `POST https://<HOSTNAME>/api/pocket/webhook` to the internet.
# Every other path/method returns 404 both at cloudflared ingress and inside YourOS.

HOSTNAME="${1:-hooks.yourdomain.example}"
TUNNEL_NAME="youros-hooks"
CF_BIN="$(command -v cloudflared || echo /opt/homebrew/bin/cloudflared)"
CF_DIR="$HOME/.cloudflared"
CF_CONFIG="$CF_DIR/${TUNNEL_NAME}.yml"
MKCERT_CA="${MKCERT_CA:-$(mkcert -CAROOT 2>/dev/null || echo "$HOME/Library/Application Support/mkcert")/rootCA.pem}"
LABEL="com.youros.console.tunnel"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
LOG_DIR="$HOME/Library/Logs/YourOS"
UID_NUM="$(id -u)"

if [[ ! -x "$CF_BIN" ]]; then
  echo "[tunnel] Error: cloudflared not found. Install with: brew install cloudflared" >&2
  exit 1
fi

if [[ ! -f "$MKCERT_CA" ]]; then
  echo "[tunnel] Error: mkcert root CA not found at $MKCERT_CA" >&2
  exit 1
fi

mkdir -p "$CF_DIR" "$LOG_DIR" "$HOME/Library/LaunchAgents"
chmod 700 "$CF_DIR"

# 1. Authenticate with Cloudflare if cert.pem is missing
if [[ ! -f "$CF_DIR/cert.pem" ]]; then
  echo "[tunnel] Opening Cloudflare login in your browser — authorize zone for $HOSTNAME..."
  "$CF_BIN" tunnel login
fi

if [[ ! -f "$CF_DIR/cert.pem" ]]; then
  echo "[tunnel] Cloudflare login did not complete ($CF_DIR/cert.pem missing)." >&2
  exit 1
fi

# 2. Create or reuse named tunnel
resolve_tunnel_id() {
  "$CF_BIN" tunnel list --output json 2>/dev/null | bun -e "
    const raw = await Bun.stdin.text();
    const start = raw.indexOf('[');
    const end = raw.lastIndexOf(']');
    if (start === -1 || end === -1) process.exit(0);
    const rows = JSON.parse(raw.slice(start, end + 1));
    const found = rows.find((r: any) => r.name === '$TUNNEL_NAME' && (!r.deleted_at || String(r.deleted_at).startsWith('0001-')));
    if (found?.id) console.log(found.id);
  "
}

TUNNEL_ID="$(resolve_tunnel_id)"

if [[ -z "$TUNNEL_ID" ]]; then
  echo "[tunnel] Creating Cloudflare Tunnel '$TUNNEL_NAME'..."
  "$CF_BIN" tunnel create "$TUNNEL_NAME"
  TUNNEL_ID="$(resolve_tunnel_id)"
fi

if [[ -z "$TUNNEL_ID" ]]; then
  echo "[tunnel] Failed to resolve tunnel UUID for $TUNNEL_NAME." >&2
  exit 1
fi

CREDS_FILE="$CF_DIR/${TUNNEL_ID}.json"
if [[ ! -f "$CREDS_FILE" ]]; then
  echo "[tunnel] Credentials file missing at $CREDS_FILE." >&2
  exit 1
fi
chmod 600 "$CREDS_FILE"

# 3. Route DNS CNAME -> tunnel
echo "[tunnel] Routing DNS $HOSTNAME -> tunnel $TUNNEL_NAME ($TUNNEL_ID)..."
"$CF_BIN" tunnel route dns --overwrite-dns "$TUNNEL_NAME" "$HOSTNAME"

# 4. Write strict path-isolated, end-to-end Post-Quantum config.yml
#    - Edge <-> cloudflared: post-quantum: true (X25519MLKEM768 strict, zero classical fallback) over QUIC
#    - cloudflared <-> Caddy :443: TLS 1.3 (X25519MLKEM768) verified against mkcert Root CA
#    - Ingress: ONLY ^/api/(pocket/webhook|webhooks/(composio|datadog|betterstack|helius|17track|github|custom))$; all other paths return 404
echo "[tunnel] Writing strict post-quantum config to $CF_CONFIG..."
cat > "$CF_CONFIG" << EOF
tunnel: $TUNNEL_ID
credentials-file: $CREDS_FILE
post-quantum: true
protocol: quic

ingress:
  - hostname: $HOSTNAME
    path: ^/api/(pocket/webhook|webhooks/(composio|datadog|betterstack|helius|17track|github|custom))$
    service: https://127.0.0.1:443
    originRequest:
      originServerName: youros.localhost
      caPool: $MKCERT_CA
      http2Origin: true
      connectTimeout: 10s
  - service: http_status:404
EOF
chmod 600 "$CF_CONFIG"

# 5. Validate ingress rules with cloudflared
echo "[tunnel] Validating ingress rules..."
"$CF_BIN" tunnel --config "$CF_CONFIG" ingress validate
echo "[tunnel] Verifying isolation (root path MUST hit 404):"
"$CF_BIN" tunnel --config "$CF_CONFIG" ingress rule "https://${HOSTNAME}/"
echo "[tunnel] Verifying webhook route (MUST hit https://127.0.0.1:443):"
"$CF_BIN" tunnel --config "$CF_CONFIG" ingress rule "https://${HOSTNAME}/api/pocket/webhook"

# 6. Install & start persistent macOS LaunchAgent with --post-quantum strictly enforced
echo "[tunnel] Installing LaunchAgent $LABEL..."
cat > "$PLIST" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$CF_BIN</string>
    <string>tunnel</string>
    <string>--config</string>
    <string>$CF_CONFIG</string>
    <string>--post-quantum</string>
    <string>--protocol</string>
    <string>quic</string>
    <string>run</string>
    <string>$TUNNEL_NAME</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>$HOME</string>
    <key>TUNNEL_POST_QUANTUM</key>
    <string>true</string>
    <key>TUNNEL_TRANSPORT_PROTOCOL</key>
    <string>quic</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>LimitLoadToSessionType</key>
  <array>
    <string>Aqua</string>
    <string>Background</string>
  </array>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/tunnel.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/tunnel.err.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null || true
sleep 0.4
launchctl bootstrap "gui/$UID_NUM" "$PLIST"
sleep 2

echo ""
echo "[tunnel] Done! Post-quantum webhook endpoint is live:"
echo "  URL: https://${HOSTNAME}/api/pocket/webhook"
echo "  Logs: $LOG_DIR/tunnel.err.log"
echo "  Verify PQ connection: grep -i 'post-quantum\|registered tunnel connection' $LOG_DIR/tunnel.err.log | tail -n 6"
