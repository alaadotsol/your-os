#!/usr/bin/env -S uv run --python 3.12 --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "telethon>=1.37.0,<2.0.0",
#   "mcp>=1.6.0,<2.0.0",
# ]
# ///
"""
YourOS Strictly Read-Only Local Telegram MTProto MCP Server.
- Runs locally via stdio using your own Telethon session (~/.youros/telegram.session).
- Exposes ONLY read-only tools (zero send, edit, delete, forward, or mark-read calls).
- Reading messages never marks chats as read.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from mcp.server.fastmcp import FastMCP
from telethon import TelegramClient
from telethon.tl.functions.messages import GetDialogFiltersRequest
from telethon.tl.types import Channel, Chat, User

STATE_DIR = Path.home() / ".youros"
ENV_FILE = STATE_DIR / "telegram.env"
SESSION_PATH = STATE_DIR / "telegram"


def _load_env() -> tuple[int, str]:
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
        raise RuntimeError(
            "Telegram credentials not configured. Run tools/telegram_login.py first to save ~/.youros/telegram.env and session."
        )
    return int(api_id_raw), api_hash


_client: TelegramClient | None = None


async def _get_client() -> TelegramClient:
    global _client
    if _client is not None and _client.is_connected():
        return _client
    api_id, api_hash = _load_env()
    session_file = STATE_DIR / "telegram.session"
    if not session_file.exists():
        raise RuntimeError(
            "No Telegram session found at ~/.youros/telegram.session. Run tools/telegram_login.py first."
        )
    client = TelegramClient(str(SESSION_PATH), api_id, api_hash)
    await client.connect()
    if not await client.is_user_authorized():
        await client.disconnect()
        raise RuntimeError(
            "Telegram session is not authorized. Re-run tools/telegram_login.py to sign in."
        )
    _client = client
    return client


def _entity_kind(entity: Any) -> str:
    if isinstance(entity, User):
        return "bot" if entity.bot else "dm"
    if isinstance(entity, Channel):
        return "supergroup" if entity.megagroup else "channel"
    if isinstance(entity, Chat):
        return "group"
    return "other"


def _sender_label(sender: Any) -> str:
    if sender is None:
        return "unknown"
    if isinstance(sender, User):
        name = " ".join(p for p in [sender.first_name, sender.last_name] if p).strip()
        if sender.username:
            return f"{name} (@{sender.username})" if name else f"@{sender.username}"
        return name or str(sender.id)
    title = getattr(sender, "title", None)
    username = getattr(sender, "username", None)
    if title and username:
        return f"{title} (@{username})"
    return str(title or username or getattr(sender, "id", "unknown"))


mcp = FastMCP("youros-telegram-readonly")


@mcp.tool()
async def telegram_whoami() -> str:
    """Return the signed-in Telegram account details (read-only)."""
    client = await _get_client()
    me = await client.get_me()
    return json.dumps(
        {
            "id": me.id,
            "username": me.username,
            "first_name": me.first_name,
            "last_name": me.last_name,
            "phone_masked": f"...{me.phone[-4:]}" if getattr(me, "phone", None) else "",
            "read_only": True,
        },
        indent=2,
    )


# Never expose Telegram's official login/OTP service chat (id 777000) to AI context.
BLOCKED_CHAT_IDS = {777000}
# Optional comma-separated bot usernames to include in unread/active digests
# (e.g., TELEGRAM_ALLOWLISTED_BOTS="my_finance_bot,my_alerts_bot").
ALLOWLISTED_BOT_USERNAMES = {
    b.strip().lstrip("@").lower()
    for b in os.environ.get("TELEGRAM_ALLOWLISTED_BOTS", "").split(",")
    if b.strip()
}


@mcp.tool()
async def telegram_list_chats(
    unread_only: bool = False,
    include_muted: bool = False,
    include_archived: bool = False,
    chat_type: str = "all",
    query: str = "",
    limit: int = 40,
) -> str:
    """
    List recent Telegram chats/dialogs (read-only, never marks read).
    Skips muted/archived chats by default and always blocks Telegram OTP chat 777000.
    chat_type: 'all' | 'dm' | 'group' | 'supergroup' | 'channel' | 'bot'
    """
    client = await _get_client()
    q = query.strip().lower()
    cap = max(1, min(limit, 100))
    items = []
    async for d in client.iter_dialogs(limit=250):
        if d.id in BLOCKED_CHAT_IDS:
            continue
        if d.archived and not include_archived:
            continue
        kind = _entity_kind(d.entity)
        if chat_type != "all" and kind != chat_type:
            continue
        if unread_only and (d.unread_count or 0) <= 0 and (d.unread_mentions_count or 0) <= 0:
            continue
        username = getattr(d.entity, "username", None) or ""
        title = d.name or username or str(d.id)
        if q and q not in title.lower() and q not in username.lower():
            continue
        muted = False
        notify = getattr(d.dialog, "notify_settings", None)
        if notify and getattr(notify, "mute_until", None):
            muted = notify.mute_until > datetime.now(timezone.utc)
        if muted and not include_muted and (d.unread_mentions_count or 0) <= 0:
            continue
        items.append(
            {
                "id": d.id,
                "title": title,
                "username": f"@{username}" if username else "",
                "type": kind,
                "unread_count": d.unread_count or 0,
                "unread_mentions": d.unread_mentions_count or 0,
                "muted": muted,
                "archived": bool(d.archived),
                "last_message_at": d.date.isoformat() if d.date else "",
                "last_message_preview": (d.message.message or "").replace("\n", " ")[:180] if d.message else "",
            }
        )
        if len(items) >= cap:
            break
    return json.dumps({"count": len(items), "chats": items}, indent=2)


@mcp.tool()
async def telegram_get_unread_digest(
    include_muted: bool = False,
    include_channels: bool = False,
    max_chats: int = 20,
    messages_per_chat: int = 8,
) -> str:
    """
    Fetch an aggregated unread digest across DMs, groups, and mentions without marking anything read.
    Skips muted chats unless include_muted=True or you have an unread mention.
    """
    client = await _get_client()
    digest = []
    async for d in client.iter_dialogs(limit=250):
        if d.id in BLOCKED_CHAT_IDS or d.archived:
            continue
        unread = d.unread_count or 0
        mentions = d.unread_mentions_count or 0
        if unread <= 0 and mentions <= 0:
            continue
        kind = _entity_kind(d.entity)
        username_lc = (getattr(d.entity, "username", None) or "").lower()
        if kind == "channel" and not include_channels and mentions <= 0:
            continue
        if kind == "bot" and mentions <= 0 and username_lc not in ALLOWLISTED_BOT_USERNAMES:
            continue
        muted = False
        notify = getattr(d.dialog, "notify_settings", None)
        if notify and getattr(notify, "mute_until", None):
            muted = notify.mute_until > datetime.now(timezone.utc)
        if muted and not include_muted and mentions <= 0:
            continue

        fetch_n = min(max(unread, 3), max(1, min(messages_per_chat, 20)))
        msgs = []
        async for m in client.iter_messages(d.entity, limit=fetch_n):
            text = (m.message or "").strip()
            if not text and m.media:
                text = f"[{type(m.media).__name__}]"
            if not text:
                continue
            sender = await m.get_sender()
            msgs.append(
                {
                    "id": m.id,
                    "at": m.date.isoformat() if m.date else "",
                    "sender": _sender_label(sender),
                    "out": bool(m.out),
                    "text": text[:1000],
                }
            )
        msgs.reverse()
        digest.append(
            {
                "chat_id": d.id,
                "title": d.name or str(d.id),
                "username": getattr(d.entity, "username", None) or "",
                "type": kind,
                "unread_count": unread,
                "unread_mentions": mentions,
                "muted": muted,
                "messages": msgs,
            }
        )
        if len(digest) >= max(1, min(max_chats, 40)):
            break

    return json.dumps({"unread_chats": len(digest), "digest": digest}, indent=2)


@mcp.tool()
async def telegram_get_messages(
    chat: str,
    limit: int = 25,
    since_hours: int = 0,
) -> str:
    """
    Read recent messages from a specific chat (by numeric ID, @username, or 'me' for Saved Messages).
    Strictly read-only; never marks messages as read.
    """
    client = await _get_client()
    target: Any = int(chat) if chat.lstrip("-").isdigit() else chat
    if isinstance(target, int) and target in BLOCKED_CHAT_IDS:
        return json.dumps({"error": "Access to Telegram OTP service chat is blocked for security."})
    entity = await client.get_entity(target)
    if getattr(entity, "id", None) in BLOCKED_CHAT_IDS:
        return json.dumps({"error": "Access to Telegram OTP service chat is blocked for security."})
    cutoff = (
        datetime.now(timezone.utc) - timedelta(hours=since_hours)
        if since_hours and since_hours > 0
        else None
    )
    cap = max(1, min(limit, 80))
    msgs = []
    async for m in client.iter_messages(entity, limit=cap):
        if cutoff and m.date and m.date < cutoff:
            break
        text = (m.message or "").strip()
        if not text and m.media:
            text = f"[{type(m.media).__name__}]"
        if not text:
            continue
        sender = await m.get_sender()
        msgs.append(
            {
                "id": m.id,
                "at": m.date.isoformat() if m.date else "",
                "sender": _sender_label(sender),
                "out": bool(m.out),
                "reply_to_msg_id": m.reply_to_msg_id,
                "text": text[:1600],
            }
        )
    msgs.reverse()
    return json.dumps(
        {
            "chat": getattr(entity, "title", None) or getattr(entity, "username", None) or str(chat),
            "count": len(msgs),
            "messages": msgs,
        },
        indent=2,
    )


@mcp.tool()
async def telegram_search_messages(
    query: str,
    chat: str = "",
    limit: int = 20,
) -> str:
    """Search messages across all chats or inside a single chat (read-only)."""
    client = await _get_client()
    entity = None
    if chat.strip():
        target: Any = int(chat) if chat.lstrip("-").isdigit() else chat
        entity = await client.get_entity(target)
    cap = max(1, min(limit, 50))
    hits = []
    async for m in client.iter_messages(entity, search=query, limit=cap):
        if m.chat_id in BLOCKED_CHAT_IDS:
            continue
        text = (m.message or "").strip()
        if not text:
            continue
        chat_obj = await m.get_chat()
        sender = await m.get_sender()
        hits.append(
            {
                "chat_id": m.chat_id,
                "chat_title": getattr(chat_obj, "title", None) or _sender_label(chat_obj),
                "msg_id": m.id,
                "at": m.date.isoformat() if m.date else "",
                "sender": _sender_label(sender),
                "text": text[:500],
            }
        )
    return json.dumps({"query": query, "count": len(hits), "matches": hits}, indent=2)


@mcp.tool()
async def telegram_list_folders() -> str:
    """List custom Telegram chat folders (read-only)."""
    client = await _get_client()
    res = await client(GetDialogFiltersRequest())
    filters = getattr(res, "filters", res)
    folders = []
    for f in filters:
        title = getattr(f, "title", None)
        if not title:
            continue
        title_str = getattr(title, "text", None) or str(title)
        folders.append({"id": getattr(f, "id", None), "title": title_str})
    return json.dumps({"folders": folders}, indent=2)


if __name__ == "__main__":
    mcp.run(transport="stdio")
