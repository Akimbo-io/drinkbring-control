#!/usr/bin/env python3
"""Extract the Меди Трейд (VM Club) monthly offer PDF into JSON rows.

Columns in the PDF: Артикул | Обем | Градус | Цена с ДДС EUR | Статус
Line shapes vary (price before/after status, wrapped names), so parse by
anchoring on the volume+ABV pair and scanning the remainder for price+status.

  python parse-meditredi-offer.py "C:\\path\\to\\оферта Август.pdf" out.json
"""
import json
import re
import sys

from pypdf import PdfReader

pdf_path, out_path = sys.argv[1], sys.argv[2]
reader = PdfReader(pdf_path)

# volume ("0,700" / "1,000" / "0,7" / "4,500") + ABV ("40" / "37,5" / "50,3")
VOL_ABV = re.compile(r"(\d(?:[.,]\d{1,3})?)\s+(\d{2}(?:[.,]\d{1,2})?)\b")
PRICE = re.compile(r"(\d{1,3}(?:[\s.]\d{3})*(?:,\d{2}))\s*€")
STATUS = re.compile(r"(Наличен|Очаква се|Изчерпан)", re.IGNORECASE)
HEADER = re.compile(r"Артикул|Цена с ДДС|Статус$")

rows = []
carry = ""  # wrapped-name buffer
statuses = {}

for page in reader.pages:
    text = page.extract_text() or ""
    for raw_line in text.splitlines():
        line = (carry + " " + raw_line).strip() if carry else raw_line.strip()
        if not line or HEADER.search(line):
            carry = ""
            continue

        m = VOL_ABV.search(line)
        price_m = PRICE.search(line)
        status_m = STATUS.search(line)

        if not (m and price_m and status_m):
            # Incomplete: either a wrapped name (no digits yet) or the first
            # half of a row split across lines. Buffer and retry with the next.
            carry = line if len(line) < 120 else ""
            continue
        carry = ""

        name = line[: m.start()].strip(" -–·")
        if not name or len(name) < 3:
            continue
        litres = float(m.group(1).replace(",", "."))
        abv = float(m.group(2).replace(",", "."))
        if not (0.05 <= litres <= 6 and 10 <= abv <= 70):
            continue
        price = float(price_m.group(1).replace(" ", "").replace(".", "").replace(",", "."))
        status = status_m.group(1).lower()
        in_stock = status == "наличен"
        statuses[status] = statuses.get(status, 0) + 1

        rows.append(
            {
                "name": name,
                "volume_ml": round(litres * 1000),
                "abv": abv,
                "price": price,
                "in_stock": in_stock,
            }
        )

# The same bottle may appear in several sections (front-page promo + full
# list); keep the LAST occurrence (the full list is the canonical price).
seen = {}
for r in rows:
    seen[(r["name"].lower(), r["volume_ml"])] = r
deduped = list(seen.values())

with open(out_path, "w", encoding="utf-8") as f:
    json.dump(deduped, f, ensure_ascii=False, indent=1)

print(f"pages: {len(reader.pages)}  raw rows: {len(rows)}  deduped: {len(deduped)}")
print(f"statuses: {statuses}")
print("sample:", json.dumps(deduped[:3], ensure_ascii=False))
