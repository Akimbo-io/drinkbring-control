#!/usr/bin/env python3
"""Bulk-load data/products.json into Supabase public.products via PostgREST."""
import json, os, pathlib, sys, urllib.request, urllib.error

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.stdout.reconfigure(encoding="utf-8")

# load root .env
for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
    line = line.strip()
    if line and not line.startswith("#") and "=" in line:
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip())

URL = os.environ["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
KEY = os.environ["NEXT_PUBLIC_SUPABASE_ANON_KEY"]

raw = json.loads((ROOT / "data" / "products.json").read_text(encoding="utf-8"))
print(f"loaded {len(raw)} products")

# dedupe by url, keep first
seen, rows = set(), []
KEEP = {"url", "sku", "name", "description", "category", "brand_name",
        "brand_url", "brand_image", "image", "price", "currency",
        "availability", "release_date", "weight_kg", "scraped_at"}
for p in raw:
    u = p.get("url")
    if not u or u in seen:
        continue
    seen.add(u)
    out = {k: p.get(k) for k in KEEP}
    if out["sku"] is not None and not isinstance(out["sku"], str):
        out["sku"] = str(out["sku"])
    rows.append(out)
print(f"deduped to {len(rows)} rows")

CHUNK = 100
total = 0
for i in range(0, len(rows), CHUNK):
    batch = rows[i : i + CHUNK]
    body = json.dumps(batch, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        f"{URL}/rest/v1/products?on_conflict=url",
        data=body,
        headers={
            "apikey": KEY,
            "Authorization": f"Bearer {KEY}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal,resolution=merge-duplicates",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            r.read()
        total += len(batch)
        print(f"batch {i // CHUNK + 1}: +{len(batch)} (total {total})")
    except urllib.error.HTTPError as e:
        print(f"FAIL batch {i // CHUNK + 1}: HTTP {e.code}: {e.read().decode()[:400]}")
        sys.exit(1)

print(f"DONE — uploaded {total} products")
