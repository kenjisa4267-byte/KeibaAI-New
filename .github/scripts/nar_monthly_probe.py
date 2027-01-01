#!/usr/bin/env python3
"""Probe the official NAR monthly ZIP; inspect structure only and retain no race data."""
from __future__ import annotations
import csv, io, sys, urllib.request, urllib.error, zipfile
from datetime import datetime, timezone, timedelta

JST = timezone(timedelta(hours=9))
now = datetime.now(JST)
url = ("https://www.keiba.go.jp/KeibaWeb/DataDownload/RaceDataDownload"
       f"?type=monthly&k_year={now.year}&k_month={now.month}")
req = urllib.request.Request(url, headers={"User-Agent":"KEIBA-AI-personal-data-download-check/1.0"})
try:
    with urllib.request.urlopen(req, timeout=30) as response:
        body = response.read()
        print(f"HTTP_STATUS={response.status}")
        print(f"CONTENT_TYPE={response.headers.get('Content-Type','')}")
        print(f"BYTES={len(body)}")
except Exception as exc:
    print(f"DOWNLOAD_FAILED={exc!r}")
    sys.exit(1)

if len(body) < 4 or body[:2] != b"PK":
    print(f"CHECK_FAILED=not_zip prefix={body[:160]!r}")
    sys.exit(1)
try:
    archive = zipfile.ZipFile(io.BytesIO(body))
except zipfile.BadZipFile:
    print("CHECK_FAILED=invalid_zip")
    sys.exit(1)

files = {name.rsplit("/",1)[-1].lower(): name for name in archive.namelist() if not name.endswith("/")}
print("ZIP_ENTRIES=" + ",".join(files))
expected_types = {"horselist", "racelist", "payback"}
found = {kind for kind in expected_types if any(kind in name for name in files)}
if found != expected_types:
    print("CHECK_FAILED=missing_csv_types " + ",".join(sorted(expected_types-found)))
    sys.exit(1)

required = {
 "horselist": ["競馬場","競走年月日","レース番号","枠番","馬番","馬名","騎手名","負担重量","全成績","当競馬場成績","うち当距離成績","騎手成績"],
 "racelist": ["競馬場","競走年月日","レース番号"],
 "payback": ["競馬場","競走年月日","レース番号"],
}
decoded = {}
for kind in ("horselist","racelist","payback"):
    name = next(v for k,v in files.items() if kind in k)
    raw = archive.read(name)
    try:
        content = raw.decode("utf-8-sig"); encoding = "utf-8-sig"
    except UnicodeDecodeError:
        try:
            content = raw.decode("cp932"); encoding = "cp932"
        except UnicodeDecodeError as exc:
            print(f"CHECK_FAILED={kind}_decode_error {exc}")
            sys.exit(1)
    reader = csv.DictReader(io.StringIO(content))
    headers = reader.fieldnames or []
    rows = list(reader) if headers else []
    # NAR may include a zero-byte payback file before any races/results exist in the month.
    if kind == "payback" and not content.strip():
        print(f"CSV={name} ENCODING={encoding} DATA_ROWS=0 HEADER_COUNT=0 EMPTY_NO_RESULTS=allowed")
        decoded[kind] = []
        continue
    missing = [h for h in required[kind] if h not in headers]
    print(f"CSV={name} ENCODING={encoding} DATA_ROWS={len(rows)} HEADER_COUNT={len(headers)}")
    print("ALL_HEADERS=" + "|".join(headers))
    if missing:
        print(f"CHECK_FAILED={kind}_missing_headers " + "|".join(missing))
        sys.exit(1)
    decoded[kind] = rows

horses = decoded["horselist"]
banei = sum(1 for row in horses if "ばんえい" in (row.get("競馬場") or ""))
dates = [((row.get("競走年月日") or "").strip()) for row in decoded["racelist"]]
dates = [d for d in dates if d]
print(f"HORSE_ROWS={len(horses)} BAN_EI_ROWS_TO_EXCLUDE={banei}")
print(f"RACE_DATE_MIN={min(dates) if dates else 'none'} RACE_DATE_MAX={max(dates) if dates else 'none'}")
print("CHECK_PASSED=official monthly ZIP, CSV types, encoding, and app-required headers verified")
print("PRIVACY=archive held in memory only; no CSV rows or source archive saved or published")
