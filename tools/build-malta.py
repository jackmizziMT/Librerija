"""Turns Malta's ISBN database (National Book Council) into data/malta.tsv.

  curl -o isbn.json https://www.isbndatabasemalta.org/data/isbn.json
  python3 tools/build-malta.py isbn.json
"""
import json
import pathlib
import re
import sys


def isbn13(raw):
    for part in re.split(r"[/,;]| {2,}", str(raw)):
        s = re.sub(r"[^0-9X]", "", part.upper())
        if re.fullmatch(r"97[89]\d{10}", s) and sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(s)) % 10 == 0:
            return s
        if re.fullmatch(r"\d{9}[\dX]", s) and sum((10 if c == "X" else int(c)) * (10 - i) for i, c in enumerate(s)) % 11 == 0:
            base = "978" + s[:9]
            return base + str(-sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(base)) % 10)
    return None


def text(v):
    return re.sub(r"\s+", " ", str(v or "")).strip()


rows = {}
for r in json.load(open(sys.argv[1], encoding="utf-8")):
    isbn, title = isbn13(r["ISBN"]), text(r["Title"])
    if isbn and title:
        authors = "; ".join(filter(None, [text(r["Author"]), text(r["Co-author"])]))
        rows[isbn] = [isbn, title, authors, text(r["Publisher"]), text(r["Date"])]
out = pathlib.Path(__file__).parent.parent / "data" / "malta.tsv"
out.write_text("\n".join("\t".join(r) for _, r in sorted(rows.items())) + "\n", encoding="utf-8")
print(len(rows), "books,", out.stat().st_size // 1024, "KB")
