#!/usr/bin/env -S uv run --python 3.12 --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "telethon>=1.37.0,<2.0.0",
# ]
# ///
"""
One-time private interactive Telegram MTProto login for YourOS.
Saves API credentials in ~/.youros/telegram.env (0600) and session in ~/.youros/telegram.session (0600).
Nothing is ever written inside the git repository.
"""

from __future__ import annotations

import asyncio
import getpass
import os
from pathlib import Path

from telethon import TelegramClient

STATE_DIR = Path.home() / ".youros"
ENV_FILE = STATE_DIR / "telegram.env"
SESSION_PATH = STATE_DIR / "telegram"


def _read_existing_env() -> dict[str, str]:
    out: dict[str, str] = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip().strip('"').strip("'")
    return out


async def main() -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    os.chmod(STATE_DIR, 0o700)
    existing = _read_existing_env()

    api_id_str = os.environ.get("TELEGRAM_API_ID") or existing.get("TELEGRAM_API_ID") or ""
    api_hash = os.environ.get("TELEGRAM_API_HASH") or existing.get("TELEGRAM_API_HASH") or ""

    print("YourOS Local Read-Only Telegram Setup")
    print("Get API ID & Hash at: https://my.telegram.org/apps\n")

    if not api_id_str:
        api_id_str = input("Telegram API ID (numeric): ").strip()
    if not api_hash:
        api_hash = getpass.getpass("Telegram API Hash: ").strip()

    api_id = int(api_id_str)

    ENV_FILE.write_text(
        f"TELEGRAM_API_ID={api_id}\nTELEGRAM_API_HASH={api_hash}\n",
        encoding="utf-8",
    )
    os.chmod(ENV_FILE, 0o600)

    client = TelegramClient(str(SESSION_PATH), api_id, api_hash)
    await client.start()
    me = await client.get_me()
    session_file = STATE_DIR / "telegram.session"
    if session_file.exists():
        os.chmod(session_file, 0o600)

    print(f"\nConnected as: {me.first_name or ''} {me.last_name or ''} (@{me.username or 'no-username'}, id={me.id})")
    print(f"Session saved privately to {session_file} (mode 0600).")
    print("YourOS read-only Telegram MCP is ready!")
    await client.disconnect()


if __name__ == "__main__":
    asyncio.run(main())
