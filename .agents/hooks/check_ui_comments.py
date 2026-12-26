#!/usr/bin/env python3
"""Antigravity PreInvocation hook: automatically surfaces open YourOS UI comments."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import sys
from pathlib import Path


def resolve_db_path(payload: dict) -> Path:
    candidates = []
    cwd = payload.get("cwd")
    if isinstance(cwd, str) and cwd:
        candidates.append(Path(cwd) / "data" / "console.db")
    for wp in payload.get("workspacePaths") or []:
        if isinstance(wp, str) and wp:
            candidates.append(Path(wp) / "data" / "console.db")
    # Fallback relative to .agents/hooks/check_ui_comments.py
    candidates.append(Path(__file__).resolve().parents[2] / "data" / "console.db")
    for path in candidates:
        if path.exists():
            return path
    return candidates[-1]


def safe_cache_path(conversation_id: str) -> Path:
    slug = re.sub(r"[^a-zA-Z0-9_-]", "_", conversation_id or "default")[:64]
    return Path("/tmp") / f"youros_ui_comments_hook_{slug}.json"


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
    except Exception:
        print("{}")
        return

    last_user_input = str(payload.get("lastUserInput") or "")
    # Automated sidecar syncs already ingest current_state.json in Stage 0.
    if last_user_input.startswith("Run the 5-hour YourOS") or last_user_input.startswith(
        "Run the Weekly Deep Retroactive Audit"
    ):
        print("{}")
        return

    db_path = resolve_db_path(payload)
    if not db_path.exists():
        print("{}")
        return

    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=1.0)
        conn.row_factory = sqlite3.Row
        open_comments = conn.execute(
            """
            SELECT id, tab, route_path, element_tag, element_selector,
                   element_entity_type, element_entity_id, element_dedupe_key,
                   element_text, element_status, comment, remember_forever, created_at, updated_at
            FROM ui_comments
            WHERE status = 'open'
            ORDER BY id ASC
            LIMIT 50
            """
        ).fetchall()

        if not open_comments:
            conn.close()
            print("{}")
            return

        active_memories = conn.execute(
            """
            SELECT id, dedupe_key, domain, rule
            FROM ai_memories
            WHERE active = 1
            ORDER BY domain ASC, id ASC
            LIMIT 50
            """
        ).fetchall()
        conn.close()
    except Exception:
        print("{}")
        return

    conv_id = str(payload.get("conversationId") or "default")
    fp_source = json.dumps(
        {
            "lastUserInput": last_user_input,
            "comments": [(r["id"], r["updated_at"], r["comment"]) for r in open_comments],
        },
        sort_keys=True,
    )
    fingerprint = hashlib.sha256(fp_source.encode("utf-8")).hexdigest()

    cache_file = safe_cache_path(conv_id)
    try:
        if cache_file.exists():
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if cached.get("fingerprint") == fingerprint:
                print("{}")
                return
    except Exception:
        pass

    try:
        cache_file.write_text(json.dumps({"fingerprint": fingerprint}), encoding="utf-8")
    except Exception:
        pass

    lines = [
        f"YOUROS_OPEN_UI_COMMENTS ({len(open_comments)} pending):",
        "The user left the following Ctrl+Right-Click comment decisions in YourOS.",
        "Alongside handling the user's current request, inspect and fix every applicable comment below (UI/code edits, SQLite updates, or AI sync rules), then resolve each handled comment via ingest_cli.ts --ingest using resolve_comments: [{ id, resolution, memory_rule, memory_domain }] (promoting remember_forever=true items into ai_memories), and briefly report what you fixed.",
        "",
    ]

    for row in open_comments:
        remember_flag = "YES (promote to ai_memories)" if row["remember_forever"] else "no"
        entity = ""
        if row["element_entity_type"]:
            entity = f" | entity={row['element_entity_type']}:{row['element_entity_id']} key={row['element_dedupe_key']}"
        snippet = (row["element_text"] or "").replace("\n", " ").strip()
        if len(snippet) > 180:
            snippet = snippet[:180] + "..."
        lines.append(
            f"- Comment #{row['id']} [tab={row['tab']}{entity} | remember_forever={remember_flag}]"
        )
        if snippet:
            lines.append(f"  Element text: {snippet}")
        if row["element_selector"]:
            lines.append(f"  Selector: {row['element_selector']}")
        lines.append(f"  Decision: {row['comment']}")

    if active_memories:
        lines.append("")
        lines.append(f"Active AI Memories ({len(active_memories)}):")
        for mem in active_memories[:15]:
            lines.append(f"- [{mem['domain']}] {mem['rule']}")

    output = {
        "injectSteps": [
            {
                "systemMessage": {
                    "systemMessage": "\n".join(lines),
                }
            }
        ]
    }
    print(json.dumps(output))


if __name__ == "__main__":
    main()
