#!/usr/bin/env python3
"""
Local PDF statement decryptor & text extractor for YourOS.
Reads password rules from `<PROJECT_ROOT>/data/statement_passwords.json` (or `CONSOLE_STATEMENT_SECRETS`, chmod 600).
Never prints passwords to stdout/stderr.
"""
import argparse
import json
import os
import sys
from pathlib import Path
import fitz  # PyMuPDF

DEFAULT_SECRETS_PATH = Path(__file__).resolve().parents[2] / "data" / "statement_passwords.json"
SECRETS_PATH = os.environ.get(
    "CONSOLE_STATEMENT_SECRETS",
    str(DEFAULT_SECRETS_PATH),
)


def load_candidates(source: str) -> list[str]:
    if not os.path.exists(SECRETS_PATH):
        return []
    with open(SECRETS_PATH, "r", encoding="utf-8") as f:
        data = json.load(f)
    by_src = data.get("passwords_by_source", {})
    seen = set()
    ordered: list[str] = []

    def add_list(items):
        for pw in items or []:
            if isinstance(pw, str) and pw not in seen:
                seen.add(pw)
                ordered.append(pw)

    if source and source != "auto" and source in by_src:
        add_list(by_src[source])
    for k, vals in by_src.items():
        if k != source:
            add_list(vals)
    return ordered


def main():
    parser = argparse.ArgumentParser(description="Decrypt bank/brokerage/health PDF statements cleanly.")
    parser.add_argument("pdf_path", help="Path to PDF file")
    parser.add_argument("--source", default="auto", help="Hint: auto, amex, hsbc_bank, hsbc_cc, enbd, health")
    parser.add_argument("--max-chars", type=int, default=12000, help="Max extracted characters to print")
    parser.add_argument("--text-out", default="", help="Optional path to write full extracted text")
    args = parser.parse_args()

    doc = fitz.open(args.pdf_path)
    unlocked_via = "none"
    if doc.needs_pass:
        candidates = load_candidates(args.source)
        matched = False
        for idx, pw in enumerate(candidates):
            if doc.authenticate(pw):
                matched = True
                unlocked_via = f"vault_candidate_{idx}"
                break
        if not matched:
            print(
                json.dumps(
                    {
                        "ok": False,
                        "error": "Unable to unlock encrypted PDF with stored statement passwords.",
                        "source_hint": args.source,
                        "pdf_path": args.pdf_path,
                    }
                )
            )
            sys.exit(2)

    pages = [page.get_text("text") for page in doc]
    full_text = "\n--- PAGE BREAK ---\n".join(pages).strip()
    if args.text_out:
        with open(args.text_out, "w", encoding="utf-8") as f:
            f.write(full_text)

    print(
        json.dumps(
            {
                "ok": True,
                "pages": len(doc),
                "was_encrypted": bool(doc.is_encrypted),
                "unlocked_via": unlocked_via,
                "chars": len(full_text),
                "text": full_text[: args.max_chars],
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
