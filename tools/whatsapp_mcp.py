#!/usr/bin/env -S uv run --python 3.12 --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "mcp>=1.6.0,<2.0.0",
# ]
# ///
"""
YourOS Strictly Read-Only Local WhatsApp MCP Server (Multi-Account).
- Reads directly from the local SQLite WAL/FTS5 archive populated by com.youros.console.whatsapp.
- Opens SQLite in read-only mode (?mode=ro) and only hits /health on 127.0.0.1:4312.
- Physically incapable of sending messages, editing, deleting, or marking chats read on your phone.
"""

from __future__ import annotations

import json
import os
import sqlite3
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from mcp.server.fastmcp import FastMCP

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.environ.get("WHATSAPP_DATA_DIR", str(PROJECT_ROOT / "data" / "whatsapp")))
ARCHIVE_DB = DATA_DIR / "archive.db"
BRIDGE_HEALTH_URL = os.environ.get("WHATSAPP_BRIDGE_URL", "http://127.0.0.1:4312").rstrip("/") + "/health"

mcp = FastMCP("youros-whatsapp-readonly")


def _open_ro() -> sqlite3.Connection:
    if not ARCHIVE_DB.exists():
        raise RuntimeError(
            f"WhatsApp archive not found at {ARCHIVE_DB}. Ensure com.youros.console.whatsapp LaunchAgent is running."
        )
    conn = sqlite3.connect(f"file:{ARCHIVE_DB}?mode=ro", uri=True, timeout=5.0)
    conn.row_factory = sqlite3.Row
    return conn


def _fetch_bridge_health() -> dict[str, Any]:
    try:
        req = urllib.request.Request(BRIDGE_HEALTH_URL, headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        return {"ok": False, "error": str(exc), "accounts": []}


def _mask_phone(phone: str) -> str:
    digits = "".join(ch for ch in (phone or "") if ch.isdigit())
    if not digits:
        return ""
    return f"...{digits[-4:]}"


def _build_fts_query(q: str) -> str:
    tokens = []
    for part in q.strip().split():
        clean = part.replace('"', "").strip()
        if clean:
            tokens.append(f'"{clean}"*')
    return " AND ".join(tokens) if tokens else '""'


@mcp.tool()
def whatsapp_status() -> str:
    """Return live connection health and local archive counts for connected WhatsApp accounts (read-only)."""
    health = _fetch_bridge_health()
    accounts_db: list[dict[str, Any]] = []
    if ARCHIVE_DB.exists():
        with _open_ro() as conn:
            rows = conn.execute(
                """
                SELECT id, label, phone, push_name, auto_connect, updated_at
                FROM wa_accounts
                ORDER BY CASE id WHEN 'primary' THEN 0 WHEN 'secondary' THEN 1 ELSE 2 END, created_at ASC
                """
            ).fetchall()
            health_by_id = {a.get("id"): a for a in health.get("accounts", []) if isinstance(a, dict)}
            for r in rows:
                acc_id = r["id"]
                chat_count, unread_chats = conn.execute(
                    """
                    SELECT COUNT(*),
                           COALESCE(SUM(CASE WHEN unread_count > 0 AND archived = 0 AND ai_policy != 'block' THEN 1 ELSE 0 END), 0)
                    FROM wa_chats
                    WHERE account_id = ? AND chat_jid != 'status@broadcast'
                    """,
                    (acc_id,),
                ).fetchone()
                msg_count, max_ts = conn.execute(
                    "SELECT COUNT(*), COALESCE(MAX(timestamp_unix), 0) FROM wa_messages WHERE account_id = ?",
                    (acc_id,),
                ).fetchone()
                h = health_by_id.get(acc_id, {})
                accounts_db.append(
                    {
                        "id": acc_id,
                        "label": r["label"],
                        "phone_masked": _mask_phone(r["phone"]),
                        "push_name": r["push_name"],
                        "state": h.get("state", "unknown"),
                        "connected": bool(h.get("connected", False)),
                        "needs_reconnect": bool(h.get("needs_reconnect", False)),
                        "chat_count": int(chat_count or 0),
                        "unread_chats": int(unread_chats or 0),
                        "message_count": int(msg_count or 0),
                        "last_message_at": (
                            datetime.fromtimestamp(max_ts, tz=timezone.utc).isoformat() if max_ts else ""
                        ),
                    }
                )
    return json.dumps(
        {
            "bridge_running": bool(health.get("ok", False)),
            "read_only": True,
            "uptime_seconds": health.get("uptime_seconds", 0),
            "accounts": accounts_db,
        },
        indent=2,
    )


@mcp.tool()
def whatsapp_list_chats(
    account: str = "all",
    unread_only: bool = False,
    include_muted: bool = False,
    include_archived: bool = False,
    chat_type: str = "all",
    query: str = "",
    limit: int = 40,
) -> str:
    """
    List recent WhatsApp chats across connected accounts (strictly read-only, never marks read).
    Respects per-chat AI sync policies: always skips blocked chats and status broadcasts, skips muted/archived unless requested or policy='always'.
    account: 'all' | 'primary' | 'secondary' (or custom account ID)
    chat_type: 'all' | 'dm' | 'group' | 'newsletter'
    """
    cap = max(1, min(limit, 100))
    now_unix = int(time.time())
    where = ["c.chat_jid != 'status@broadcast'", "c.ai_policy != 'block'"]
    params: list[Any] = []

    if account and account != "all":
        where.append("c.account_id = ?")
        params.append(account)
    if chat_type and chat_type != "all":
        where.append("c.chat_type = ?")
        params.append(chat_type)
    if not include_archived:
        where.append("(c.archived = 0 OR c.ai_policy = 'always')")
    if not include_muted:
        where.append(
            "(c.ai_policy = 'always' OR (c.ai_policy != 'mute' AND (c.muted_until = 0 OR (c.muted_until > 0 AND c.muted_until < ?))))"
        )
        params.append(now_unix)
    if unread_only:
        where.append("c.unread_count > 0")
    q = query.strip().lower()
    if q:
        like = f"%{q}%"
        where.append(
            "(LOWER(c.name) LIKE ? OR LOWER(c.phone) LIKE ? OR LOWER(c.chat_jid) LIKE ? OR LOWER(c.last_msg_preview) LIKE ?)"
        )
        params.extend([like, like, like, like])

    params.append(cap)
    sql = f"""
        SELECT c.account_id, COALESCE(a.label, c.account_id) AS account_label,
               c.chat_jid, c.chat_type, c.name, c.phone, c.unread_count,
               c.muted_until, c.archived, c.pinned, c.ai_policy,
               c.last_msg_ts, c.last_msg_preview, c.last_msg_from_me
        FROM wa_chats c
        LEFT JOIN wa_accounts a ON a.id = c.account_id
        WHERE {' AND '.join(where)}
        ORDER BY c.pinned DESC, c.last_msg_ts DESC
        LIMIT ?
    """
    with _open_ro() as conn:
        rows = conn.execute(sql, params).fetchall()

    chats = []
    for r in rows:
        is_muted = r["muted_until"] == -1 or (r["muted_until"] or 0) > now_unix
        last_ts = int(r["last_msg_ts"] or 0)
        chats.append(
            {
                "account": r["account_id"],
                "account_label": r["account_label"],
                "chat_jid": r["chat_jid"],
                "type": r["chat_type"],
                "title": r["name"] or r["phone"] or r["chat_jid"],
                "unread_count": int(r["unread_count"] or 0),
                "muted": is_muted,
                "archived": bool(r["archived"]),
                "pinned": bool(r["pinned"]),
                "ai_policy": r["ai_policy"],
                "last_message_at": (
                    datetime.fromtimestamp(last_ts, tz=timezone.utc).isoformat() if last_ts else ""
                ),
                "last_message_preview": (r["last_msg_preview"] or "")[:200],
            }
        )
    return json.dumps({"count": len(chats), "chats": chats}, indent=2)


@mcp.tool()
def whatsapp_get_digest(
    account: str = "all",
    since_hours: int = 24,
    unread_only: bool = False,
    include_muted: bool = False,
    max_chats: int = 25,
    messages_per_chat: int = 10,
) -> str:
    """
    Fetch an aggregated WhatsApp digest across connected accounts without marking anything read.
    Ideal for 5-hour AI sync. Skips blocked, archived, newsletter, and muted chats unless policy='always' or include_muted=True.
    """
    cap_chats = max(1, min(max_chats, 45))
    cap_msgs = max(1, min(messages_per_chat, 20))
    hours = max(1, min(since_hours, 24 * 30))
    now_unix = int(time.time())
    cutoff = now_unix - hours * 3600

    where = [
        "c.chat_jid != 'status@broadcast'",
        "c.ai_policy != 'block'",
        "(c.archived = 0 OR c.ai_policy = 'always')",
        "(c.chat_type != 'newsletter' OR c.ai_policy = 'always')",
    ]
    params: list[Any] = []
    if account and account != "all":
        where.append("c.account_id = ?")
        params.append(account)
    if not include_muted:
        where.append(
            "(c.ai_policy = 'always' OR (c.ai_policy != 'mute' AND (c.muted_until = 0 OR (c.muted_until > 0 AND c.muted_until < ?))))"
        )
        params.append(now_unix)
    if unread_only:
        where.append("c.unread_count > 0")
    else:
        where.append("c.last_msg_ts >= ?")
        params.append(cutoff)

    params.append(cap_chats)
    sql = f"""
        SELECT c.account_id, COALESCE(a.label, c.account_id) AS account_label,
               c.chat_jid, c.chat_type, c.name, c.phone, c.unread_count,
               c.muted_until, c.ai_policy, c.last_msg_ts
        FROM wa_chats c
        LEFT JOIN wa_accounts a ON a.id = c.account_id
        WHERE {' AND '.join(where)}
        ORDER BY c.last_msg_ts DESC
        LIMIT ?
    """

    digest = []
    with _open_ro() as conn:
        chat_rows = conn.execute(sql, params).fetchall()
        for c in chat_rows:
            if unread_only:
                m_rows = conn.execute(
                    """
                    SELECT msg_id, sender_name, from_me, msg_type, body, quoted_preview, timestamp_iso, is_edited
                    FROM wa_messages
                    WHERE account_id = ? AND chat_jid = ?
                    ORDER BY timestamp_unix DESC, id DESC
                    LIMIT ?
                    """,
                    (c["account_id"], c["chat_jid"], cap_msgs),
                ).fetchall()
            else:
                m_rows = conn.execute(
                    """
                    SELECT msg_id, sender_name, from_me, msg_type, body, quoted_preview, timestamp_iso, is_edited
                    FROM wa_messages
                    WHERE account_id = ? AND chat_jid = ? AND timestamp_unix >= ?
                    ORDER BY timestamp_unix DESC, id DESC
                    LIMIT ?
                    """,
                    (c["account_id"], c["chat_jid"], cutoff, cap_msgs),
                ).fetchall()
            if not m_rows:
                continue
            msgs = [
                {
                    "id": m["msg_id"],
                    "at": m["timestamp_iso"],
                    "sender": "Me" if m["from_me"] else (m["sender_name"] or "Unknown"),
                    "out": bool(m["from_me"]),
                    "type": m["msg_type"],
                    "quoted": (m["quoted_preview"] or "")[:140],
                    "text": (m["body"] or "")[:1000],
                }
                for m in reversed(m_rows)
            ]
            digest.append(
                {
                    "account": c["account_id"],
                    "account_label": c["account_label"],
                    "chat_jid": c["chat_jid"],
                    "type": c["chat_type"],
                    "title": c["name"] or c["phone"] or c["chat_jid"],
                    "unread_count": int(c["unread_count"] or 0),
                    "ai_policy": c["ai_policy"],
                    "messages": msgs,
                }
            )
    return json.dumps({"chat_count": len(digest), "since_hours": hours, "digest": digest}, indent=2)


@mcp.tool()
def whatsapp_get_messages(
    chat_jid: str,
    account: str = "",
    limit: int = 30,
    since_hours: int = 0,
) -> str:
    """
    Read recent archived messages from a specific WhatsApp chat JID (strictly read-only).
    Respects ai_policy='block' and always refuses status@broadcast.
    """
    if chat_jid.strip() == "status@broadcast":
        return json.dumps({"error": "status@broadcast is excluded."})

    cap = max(1, min(limit, 100))
    where = ["m.chat_jid = ?"]
    params: list[Any] = [chat_jid.strip()]
    if account and account != "all":
        where.append("m.account_id = ?")
        params.append(account)
    if since_hours and since_hours > 0:
        where.append("m.timestamp_unix >= ?")
        params.append(int(time.time()) - since_hours * 3600)

    with _open_ro() as conn:
        pol_row = conn.execute(
            """
            SELECT ai_policy, name, account_id FROM wa_chats
            WHERE chat_jid = ? AND (? = '' OR ? = 'all' OR account_id = ?)
            LIMIT 1
            """,
            (chat_jid.strip(), account, account, account),
        ).fetchone()
        if pol_row and pol_row["ai_policy"] == "block":
            return json.dumps({"error": "Access to this chat is blocked by user AI policy."})

        params.append(cap)
        rows = conn.execute(
            f"""
            SELECT m.account_id, COALESCE(a.label, m.account_id) AS account_label,
                   m.msg_id, m.sender_name, m.from_me, m.msg_type, m.body,
                   m.quoted_preview, m.timestamp_iso, m.is_edited
            FROM wa_messages m
            LEFT JOIN wa_accounts a ON a.id = m.account_id
            WHERE {' AND '.join(where)}
            ORDER BY m.timestamp_unix DESC, m.id DESC
            LIMIT ?
            """,
            params,
        ).fetchall()

    msgs = [
        {
            "account": r["account_id"],
            "account_label": r["account_label"],
            "id": r["msg_id"],
            "at": r["timestamp_iso"],
            "sender": "Me" if r["from_me"] else (r["sender_name"] or "Unknown"),
            "out": bool(r["from_me"]),
            "type": r["msg_type"],
            "quoted": (r["quoted_preview"] or "")[:160],
            "text": (r["body"] or "")[:1600],
        }
        for r in reversed(rows)
    ]
    return json.dumps(
        {
            "chat_jid": chat_jid.strip(),
            "title": pol_row["name"] if pol_row else chat_jid.strip(),
            "count": len(msgs),
            "messages": msgs,
        },
        indent=2,
    )


@mcp.tool()
def whatsapp_search_messages(
    query: str,
    account: str = "all",
    chat_jid: str = "",
    limit: int = 25,
) -> str:
    """Full-text FTS5 search across archived WhatsApp messages on all connected accounts (read-only)."""
    q = query.strip()
    if not q:
        return json.dumps({"count": 0, "messages": []})
    cap = max(1, min(limit, 80))

    with _open_ro() as conn:
        fts_expr = _build_fts_query(q)
        where = ["wa_messages_fts MATCH ?", "COALESCE(c.ai_policy, 'default') != 'block'"]
        params: list[Any] = [fts_expr]
        if account and account != "all":
            where.append("m.account_id = ?")
            params.append(account)
        if chat_jid.strip():
            where.append("m.chat_jid = ?")
            params.append(chat_jid.strip())
        params.append(cap)

        try:
            rows = conn.execute(
                f"""
                SELECT m.account_id, COALESCE(a.label, m.account_id) AS account_label,
                       m.chat_jid, COALESCE(NULLIF(c.name, ''), NULLIF(c.phone, ''), m.chat_jid) AS chat_name,
                       m.msg_id, m.sender_name, m.from_me, m.msg_type, m.body, m.timestamp_iso
                FROM wa_messages_fts
                JOIN wa_messages m ON m.id = wa_messages_fts.rowid
                LEFT JOIN wa_accounts a ON a.id = m.account_id
                LEFT JOIN wa_chats c ON c.account_id = m.account_id AND c.chat_jid = m.chat_jid
                WHERE {' AND '.join(where)}
                ORDER BY m.timestamp_unix DESC
                LIMIT ?
                """,
                params,
            ).fetchall()
        except sqlite3.OperationalError:
            like = f"%{q.lower()}%"
            like_where = ["(LOWER(m.body) LIKE ? OR LOWER(m.sender_name) LIKE ?)", "COALESCE(c.ai_policy, 'default') != 'block'"]
            like_params: list[Any] = [like, like]
            if account and account != "all":
                like_where.append("m.account_id = ?")
                like_params.append(account)
            if chat_jid.strip():
                like_where.append("m.chat_jid = ?")
                like_params.append(chat_jid.strip())
            like_params.append(cap)
            rows = conn.execute(
                f"""
                SELECT m.account_id, COALESCE(a.label, m.account_id) AS account_label,
                       m.chat_jid, COALESCE(NULLIF(c.name, ''), NULLIF(c.phone, ''), m.chat_jid) AS chat_name,
                       m.msg_id, m.sender_name, m.from_me, m.msg_type, m.body, m.timestamp_iso
                FROM wa_messages m
                LEFT JOIN wa_accounts a ON a.id = m.account_id
                LEFT JOIN wa_chats c ON c.account_id = m.account_id AND c.chat_jid = m.chat_jid
                WHERE {' AND '.join(like_where)}
                ORDER BY m.timestamp_unix DESC
                LIMIT ?
                """,
                like_params,
            ).fetchall()

    results = [
        {
            "account": r["account_id"],
            "account_label": r["account_label"],
            "chat_jid": r["chat_jid"],
            "chat_title": r["chat_name"],
            "id": r["msg_id"],
            "at": r["timestamp_iso"],
            "sender": "Me" if r["from_me"] else (r["sender_name"] or "Unknown"),
            "out": bool(r["from_me"]),
            "text": (r["body"] or "")[:1000],
        }
        for r in rows
    ]
    return json.dumps({"query": q, "count": len(results), "messages": results}, indent=2)


if __name__ == "__main__":
    mcp.run(transport="stdio")
