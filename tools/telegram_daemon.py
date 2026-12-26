#!/usr/bin/env -S uv run --python 3.12 --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "telethon>=1.37.0,<2.0.0",
#   "httpx>=0.27.0,<1.0.0",
# ]
# ///
"""
YourOS Strictly Read-Only Persistent Telegram MTProto Event Listener Daemon.
- Mirrors `whatsapp-bridge`: connects persistently using ~/.youros/telegram.session.
- Never sends, edits, deletes, forwards, or marks any chat as read.
- Streams every live incoming/outgoing message in <200ms to YourOS Bun loopback
  (http://127.0.0.1:4310/api/internal/stream-event) authenticated with the local
  internal_stream_token from data/realtime_cortex_config.json.
"""

from __future__ import annotations

import asyncio
import json
import os
import signal
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from telethon import TelegramClient, events
from telethon.tl.types import Channel, Chat, User

STATE_DIR = Path.home() / ".youros"
ENV_FILE = STATE_DIR / "telegram.env"
SESSION_PATH = STATE_DIR / "telegram"
PROJECT_ROOT = Path(__file__).resolve().parents[1]
OWNER_NAME = os.environ.get("YOUROS_OWNER_NAME", "Me").strip() or "Me"
CORTEX_CONFIG_PATH = PROJECT_ROOT / "data" / "realtime_cortex_config.json"
LOOPBACK_ENDPOINT = os.environ.get("YOUROS_STREAM_URL", "http://127.0.0.1:4310/api/internal/stream-event")
ERROR_INGEST_ENDPOINT = os.environ.get("YOUROS_ERROR_INGEST_URL", "http://127.0.0.1:4310/api/internal/error-ingest")

# Never stream OTP service notifications or Saved Messages
EXCLUDED_CHAT_IDS = {"777000", "me"}


def load_telegram_env() -> tuple[int, str]:
    if ENV_FILE.exists():
        for raw_line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v
    api_id_raw = os.environ.get("TELEGRAM_API_ID", "").strip()
    api_hash = os.environ.get("TELEGRAM_API_HASH", "").strip()
    if not api_id_raw or not api_hash:
        raise RuntimeError("Missing TELEGRAM_API_ID / TELEGRAM_API_HASH in ~/.youros/telegram.env")
    return int(api_id_raw), api_hash


def load_stream_token() -> str:
    if not CORTEX_CONFIG_PATH.exists():
        return ""
    try:
        cfg = json.loads(CORTEX_CONFIG_PATH.read_text(encoding="utf-8"))
        return str(cfg.get("internal_stream_token", "")).strip()
    except Exception:
        return ""


def entity_label(entity: Any) -> str:
    if entity is None:
        return "Unknown"
    if isinstance(entity, User):
        name = " ".join(p for p in [entity.first_name, entity.last_name] if p).strip()
        if entity.username:
            return f"{name} (@{entity.username})" if name else f"@{entity.username}"
        return name or str(entity.id)
    title = getattr(entity, "title", None)
    username = getattr(entity, "username", None)
    if title and username:
        return f"{title} (@{username})"
    return str(title or username or getattr(entity, "id", "Unknown"))


def entity_kind(entity: Any) -> str:
    if isinstance(entity, User):
        return "bot" if entity.bot else "dm"
    if isinstance(entity, Channel):
        return "supergroup" if entity.megagroup else "channel"
    if isinstance(entity, Chat):
        return "group"
    return "other"


async def post_event(http: httpx.AsyncClient, payload: dict[str, Any]) -> None:
    token = load_stream_token()
    if not token:
        return
    try:
        resp = await http.post(
            LOOPBACK_ENDPOINT,
            json=payload,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            timeout=6.0,
        )
        if resp.status_code >= 400:
            print(f"[telegram-daemon] POST failed HTTP {resp.status_code}: {resp.text[:160]}", flush=True)
    except Exception as exc:
        print(f"[telegram-daemon] POST error (Bun may be restarting): {exc}", flush=True)


async def report_daemon_error(
    http: httpx.AsyncClient | None,
    exc: BaseException,
    *,
    severity: str = "error",
    category: str = "python_error",
    route: str = "telegram_daemon",
    context: dict[str, Any] | None = None,
) -> None:
    token = load_stream_token()
    if not token:
        return
    payload = {
        "layer": "sidecar",
        "service": "telegram-daemon",
        "severity": severity,
        "category": category,
        "error_name": type(exc).__name__,
        "message": str(exc) or type(exc).__name__,
        "stack": "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))[:6000],
        "route": route,
        "file_hint": "tools/telegram_daemon.py",
        "context": context or {},
    }
    try:
        if http is not None:
            await http.post(
                ERROR_INGEST_ENDPOINT,
                json=payload,
                headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                timeout=4.0,
            )
        else:
            async with httpx.AsyncClient() as tmp:
                await tmp.post(
                    ERROR_INGEST_ENDPOINT,
                    json=payload,
                    headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                    timeout=4.0,
                )
    except Exception:
        pass


async def run_daemon() -> None:
    api_id, api_hash = load_telegram_env()
    session_file = STATE_DIR / "telegram.session"
    if not session_file.exists():
        raise RuntimeError(f"Telegram session missing at {session_file}. Run tools/telegram_login.py first.")

    # Use a dedicated read-only copy or the main session with SQLite lock safety
    client = TelegramClient(str(SESSION_PATH), api_id, api_hash, receive_updates=True)
    http = httpx.AsyncClient()
    stop_event = asyncio.Event()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    await client.connect()
    if not await client.is_user_authorized():
        await client.disconnect()
        await http.aclose()
        raise RuntimeError("Telegram session is not authorized. Re-run tools/telegram_login.py.")

    me = await client.get_me()
    me_id = str(getattr(me, "id", ""))
    print(f"[telegram-daemon] Connected read-only as @{getattr(me, 'username', '') or me_id}", flush=True)

    @client.on(events.NewMessage())
    async def on_new_message(ev: events.NewMessage.Event) -> None:
        try:
            msg = ev.message
            if msg is None:
                return
            text = (msg.message or "").strip()
            if not text:
                return
            chat_id = str(ev.chat_id or "")
            if not chat_id or chat_id in EXCLUDED_CHAT_IDS or chat_id == me_id:
                return

            chat = await ev.get_chat()
            sender = await ev.get_sender()
            kind = entity_kind(chat)
            # Skip noisy broadcast channels unless explicitly named
            if kind == "channel":
                return

            chat_name = entity_label(chat)
            sender_name = entity_label(sender)
            from_me = bool(msg.out)
            ts = msg.date.astimezone(timezone.utc).isoformat() if msg.date else datetime.now(timezone.utc).isoformat()

            payload = {
                "event_key": f"tg:{chat_id}:{msg.id}",
                "source": "telegram",
                "channel_id": chat_id,
                "channel_name": chat_name,
                "event_type": f"telegram_{kind}",
                "sender": OWNER_NAME if from_me else sender_name,
                "from_me": from_me,
                "title": chat_name,
                "body": text,
                "occurred_at": ts,
                "metadata": {
                    "chat_kind": kind,
                    "msg_id": msg.id,
                    "reply_to_msg_id": getattr(msg, "reply_to_msg_id", None),
                },
            }
            await post_event(http, payload)
        except Exception as exc:
            print(f"[telegram-daemon] Event handler error: {exc}", flush=True)
            await report_daemon_error(http, exc, severity="error", route="on_new_message")

    await stop_event.wait()
    await client.disconnect()
    await http.aclose()
    print("[telegram-daemon] Clean shutdown.", flush=True)


if __name__ == "__main__":
    try:
        asyncio.run(run_daemon())
    except KeyboardInterrupt:
        sys.exit(0)
    except Exception as exc:
        print(f"[telegram-daemon] Fatal crash: {exc}", file=sys.stderr, flush=True)
        try:
            asyncio.run(report_daemon_error(None, exc, severity="fatal", category="process_crash", route="main"))
        except Exception:
            pass
        raise
