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
CADDY_BIN="$(command -v caddy || echo "/opt/homebrew/bin/caddy")"
CADDYFILE="$MACOS_DIR/Caddyfile"
UID_NUM="$(id -u)"

SERVER_LABEL="com.youros.console.server"
EDGE_LABEL="com.youros.console.edge"
WHATSAPP_LABEL="com.youros.console.whatsapp"
MENUBAR_LABEL="com.youros.console.menubar"
BACKUP_LABEL="com.youros.console.backup"
POCKET_LABEL="com.youros.console.pocket"
HEALER_LABEL="com.youros.console.healer"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
SERVER_PLIST="$LAUNCH_AGENTS_DIR/$SERVER_LABEL.plist"
EDGE_PLIST="$LAUNCH_AGENTS_DIR/$EDGE_LABEL.plist"
WHATSAPP_PLIST="$LAUNCH_AGENTS_DIR/$WHATSAPP_LABEL.plist"
MENUBAR_PLIST="$LAUNCH_AGENTS_DIR/$MENUBAR_LABEL.plist"
BACKUP_PLIST="$LAUNCH_AGENTS_DIR/$BACKUP_LABEL.plist"
POCKET_PLIST="$LAUNCH_AGENTS_DIR/$POCKET_LABEL.plist"
HEALER_PLIST="$LAUNCH_AGENTS_DIR/$HEALER_LABEL.plist"
LOG_DIR="$HOME/Library/Logs/YourOS"

APP_BUNDLE="/Applications/YourOS.app"
APP_CONTENTS="$APP_BUNDLE/Contents"
APP_MACOS="$APP_CONTENTS/MacOS"
APP_RESOURCES="$APP_CONTENTS/Resources"
BINARY_NAME="YourOSMenuBar"

APP_ONLY="false"
if [[ "${1:-}" == "--app-only" ]]; then
  APP_ONLY="true"
fi

mkdir -p "$LOG_DIR" "$LAUNCH_AGENTS_DIR"
chmod +x "$MACOS_DIR/manage.sh" "$MACOS_DIR/install.sh"

build_icns() {
  local src_png="$DASHBOARD_DIR/dist/icon-512.png"
  if [[ ! -f "$src_png" ]]; then
    src_png="$DASHBOARD_DIR/public/icon-512.png"
  fi
  if [[ ! -f "$src_png" ]]; then
    src_png="$DASHBOARD_DIR/public/apple-touch-icon.png"
  fi
  if [[ ! -f "$src_png" ]]; then
    return 0
  fi

  local tmpdir
  tmpdir="$(mktemp -d)"
  local iconset="$tmpdir/AppIcon.iconset"
  mkdir -p "$iconset"

  sips -z 16 16     "$src_png" --out "$iconset/icon_16x16.png" >/dev/null 2>&1
  sips -z 32 32     "$src_png" --out "$iconset/icon_16x16@2x.png" >/dev/null 2>&1
  sips -z 32 32     "$src_png" --out "$iconset/icon_32x32.png" >/dev/null 2>&1
  sips -z 64 64     "$src_png" --out "$iconset/icon_32x32@2x.png" >/dev/null 2>&1
  sips -z 128 128   "$src_png" --out "$iconset/icon_128x128.png" >/dev/null 2>&1
  sips -z 256 256   "$src_png" --out "$iconset/icon_128x128@2x.png" >/dev/null 2>&1
  sips -z 256 256   "$src_png" --out "$iconset/icon_256x256.png" >/dev/null 2>&1
  sips -z 512 512   "$src_png" --out "$iconset/icon_256x256@2x.png" >/dev/null 2>&1
  sips -z 512 512   "$src_png" --out "$iconset/icon_512x512.png" >/dev/null 2>&1
  cp "$src_png" "$iconset/icon_512x512@2x.png" 2>/dev/null || true

  iconutil -c icns "$iconset" -o "$APP_RESOURCES/AppIcon.icns" 2>/dev/null || true
  rm -rf "$tmpdir"
}

echo "[install] Compiling native macOS menu bar app..."
TMP_BIN="$(mktemp /tmp/YourOSMenuBar.XXXXXX)"
/usr/bin/swiftc -O \
  -framework Cocoa \
  -framework CoreWLAN \
  -framework CoreLocation \
  -framework SystemConfiguration \
  -framework AVFoundation \
  -framework CoreAudio \
  -framework AudioToolbox \
  -framework Carbon \
  "$MACOS_DIR/YourOSMenuBar.swift" \
  "$MACOS_DIR/MeetingAudioRecorder.swift" \
  -o "$TMP_BIN"

mkdir -p "$APP_MACOS" "$APP_RESOURCES"
mv "$TMP_BIN" "$APP_MACOS/$BINARY_NAME"
chmod +x "$APP_MACOS/$BINARY_NAME"

cat > "$APP_CONTENTS/Info.plist" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>YourOS</string>
  <key>CFBundleExecutable</key>
  <string>YourOSMenuBar</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.youros.console.menubar</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>YourOS</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.2</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>YourOSProjectDir</key>
  <string>$PROJECT_DIR</string>
  <key>NSMicrophoneUsageDescription</key>
  <string>YourOS records your microphone for voice notes and meetings transcribed into your private YourOS knowledge base.</string>
  <key>NSAudioCaptureUsageDescription</key>
  <string>YourOS captures system audio output during meetings so both your microphone and remote participants are transcribed into YourOS.</string>
  <key>NSLocationUsageDescription</key>
  <string>YourOS checks your current Wi-Fi network name to automatically disable Privacy Mode when you are at home.</string>
  <key>NSLocationWhenInUseUsageDescription</key>
  <string>YourOS checks your current Wi-Fi network name to automatically disable Privacy Mode when you are at home.</string>
</dict>
</plist>
EOF

build_icns
codesign --force --deep --sign - "$APP_BUNDLE" >/dev/null 2>&1 || true

# Preserve existing RunAtLoad preference if plist already exists
RUN_AT_LOAD="true"
if [[ -f "$SERVER_PLIST" ]]; then
  if /usr/libexec/PlistBuddy -c "Print :RunAtLoad" "$SERVER_PLIST" 2>/dev/null | grep -qi "false"; then
    RUN_AT_LOAD="false"
  fi
fi

cat > "$MENUBAR_PLIST" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$MENUBAR_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$APP_MACOS/$BINARY_NAME</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>$HOME</string>
    <key>YOUROS_PROJECT_DIR</key>
    <string>$PROJECT_DIR</string>
  </dict>
  <key>RunAtLoad</key>
  <$RUN_AT_LOAD/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>LimitLoadToSessionType</key>
  <array>
    <string>Aqua</string>
  </array>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/menubar.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/menubar.err.log</string>
</dict>
</plist>
EOF

if [[ "$APP_ONLY" == "false" ]]; then
  if [[ ! -x "$CADDY_BIN" ]]; then
    echo "[install] Error: caddy binary not found at $CADDY_BIN. Install with: brew install caddy" >&2
    exit 1
  fi
  if [[ -f "$PROJECT_DIR/certs/localhost+lan.pem" && -f "$PROJECT_DIR/certs/localhost+lan-key.pem" ]]; then
    (cd "$PROJECT_DIR" && "$CADDY_BIN" validate --config "$CADDYFILE" --adapter caddyfile >/dev/null)
  else
    echo "[install] Note: TLS certs not found under $PROJECT_DIR/certs/ — generate with mkcert before starting Caddy." >&2
  fi

  echo "[install] Writing backend server LaunchAgent plist (Bun h2c on 127.0.0.1:4310)..."
  cat > "$SERVER_PLIST" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$SERVER_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$BUN_BIN</string>
    <string>run</string>
    <string>$DASHBOARD_DIR/server/index.ts</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$DASHBOARD_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>$HOME</string>
    <key>PATH</key>
    <string>$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>CONSOLE_BEHIND_PROXY</key>
    <string>1</string>
    <key>DISABLE_LAN_HTTPS</key>
    <string>1</string>
    <key>PORT</key>
    <string>4310</string>
    <key>BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT</key>
    <string>1</string>
  </dict>
  <key>RunAtLoad</key>
  <$RUN_AT_LOAD/>
  <key>KeepAlive</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>ThrottleInterval</key>
  <integer>3</integer>
  <key>LimitLoadToSessionType</key>
  <array>
    <string>Aqua</string>
    <string>Background</string>
  </array>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/server.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/server.err.log</string>
</dict>
</plist>
EOF

  echo "[install] Writing edge proxy LaunchAgent plist (Caddy HTTP/3 QUIC + HTTP/2 on :443)..."
  cat > "$EDGE_PLIST" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$EDGE_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$CADDY_BIN</string>
    <string>run</string>
    <string>--config</string>
    <string>$CADDYFILE</string>
    <string>--adapter</string>
    <string>caddyfile</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$PROJECT_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>$HOME</string>
    <key>XDG_DATA_HOME</key>
    <string>$LOG_DIR/caddy-data</string>
    <key>XDG_CONFIG_HOME</key>
    <string>$LOG_DIR/caddy-config</string>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key>
  <$RUN_AT_LOAD/>
  <key>KeepAlive</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>ThrottleInterval</key>
  <integer>3</integer>
  <key>LimitLoadToSessionType</key>
  <array>
    <string>Aqua</string>
    <string>Background</string>
  </array>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/edge.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/edge.err.log</string>
</dict>
</plist>
EOF

  if [[ ! -d "$DASHBOARD_DIR/dist" ]]; then
    echo "[install] Building dashboard dist/..."
    (cd "$DASHBOARD_DIR" && "$BUN_BIN" run build)
  fi

  echo "[install] Starting/reloading backend and HTTP/3 edge LaunchAgents..."
  launchctl bootout "gui/$UID_NUM/$EDGE_LABEL" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$SERVER_LABEL" 2>/dev/null || true
  sleep 0.6
  launchctl bootstrap "gui/$UID_NUM" "$SERVER_PLIST"
  sleep 0.4
  launchctl bootstrap "gui/$UID_NUM" "$EDGE_PLIST"

  echo "[install] Installing nightly encrypted backup LaunchAgent (03:30 daily)..."
  cat > "$BACKUP_PLIST" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$BACKUP_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$BUN_BIN</string>
    <string>run</string>
    <string>$DASHBOARD_DIR/server/backup_cli.ts</string>
    <string>run</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$DASHBOARD_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>$HOME</string>
    <key>PATH</key>
    <string>$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>3</integer>
    <key>Minute</key>
    <integer>30</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/backup.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/backup.err.log</string>
</dict>
</plist>
EOF
  launchctl bootout "gui/$UID_NUM/$BACKUP_LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$UID_NUM" "$BACKUP_PLIST"

  echo "[install] Installing HeyPocket periodic sync LaunchAgent (every 5 minutes)..."
  cat > "$POCKET_PLIST" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$POCKET_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$BUN_BIN</string>
    <string>run</string>
    <string>$DASHBOARD_DIR/server/pocket_cli.ts</string>
    <string>--sync</string>
    <string>--auto</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$DASHBOARD_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>$HOME</string>
    <key>PATH</key>
    <string>$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>StartInterval</key>
  <integer>300</integer>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/pocket.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/pocket.err.log</string>
</dict>
</plist>
EOF
  launchctl bootout "gui/$UID_NUM/$POCKET_LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$UID_NUM" "$POCKET_PLIST"

  echo "[install] Installing autonomous Error Tracker & Self-Healer watchdog LaunchAgent (every 60s)..."
  cat > "$HEALER_PLIST" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$HEALER_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$BUN_BIN</string>
    <string>run</string>
    <string>$DASHBOARD_DIR/server/error_healer_cli.ts</string>
    <string>--tick</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$DASHBOARD_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>$HOME</string>
    <key>PATH</key>
    <string>$HOME/.local/bin:$HOME/.bun/bin:/usr/local/go/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>60</integer>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/healer.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/healer.err.log</string>
</dict>
</plist>
EOF
  launchctl bootout "gui/$UID_NUM/$HEALER_LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$UID_NUM" "$HEALER_PLIST"

  if [[ -d "$WHATSAPP_DIR" ]]; then
    if [[ ! -x "$WHATSAPP_BIN" && -x "$GO_BIN" ]]; then
      echo "[install] Building native Go WhatsApp bridge binary..."
      (cd "$WHATSAPP_DIR" && CGO_ENABLED=0 "$GO_BIN" build -ldflags="-s -w" -o "$WHATSAPP_BIN" ./cmd/whatsapp-bridge)
    fi
    if [[ -x "$WHATSAPP_BIN" ]]; then
      echo "[install] Writing independent WhatsApp Bridge LaunchAgent plist (127.0.0.1:4312)..."
      cat > "$WHATSAPP_PLIST" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$WHATSAPP_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$WHATSAPP_BIN</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$PROJECT_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>$HOME</string>
    <key>WHATSAPP_BRIDGE_ADDR</key>
    <string>127.0.0.1:4312</string>
    <key>WHATSAPP_DATA_DIR</key>
    <string>$PROJECT_DIR/data/whatsapp</string>
  </dict>
  <key>RunAtLoad</key>
  <$RUN_AT_LOAD/>
  <key>KeepAlive</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>ThrottleInterval</key>
  <integer>3</integer>
  <key>LimitLoadToSessionType</key>
  <array>
    <string>Aqua</string>
    <string>Background</string>
  </array>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/whatsapp.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/whatsapp.err.log</string>
</dict>
</plist>
EOF
      launchctl bootout "gui/$UID_NUM/$WHATSAPP_LABEL" 2>/dev/null || true
      sleep 0.3
      launchctl bootstrap "gui/$UID_NUM" "$WHATSAPP_PLIST"
    fi
  fi
fi

echo "[install] Starting/reloading menu bar app..."
launchctl bootout "gui/$UID_NUM/$MENUBAR_LABEL" 2>/dev/null || true
pkill -f "$APP_MACOS/$BINARY_NAME" 2>/dev/null || true
sleep 0.3
launchctl bootstrap "gui/$UID_NUM" "$MENUBAR_PLIST"

echo "[install] Complete!"
"$MACOS_DIR/manage.sh" status
