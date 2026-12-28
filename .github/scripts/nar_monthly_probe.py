#!/usr/bin/env python3
"""Probe the official NAR monthly race-data download without retaining source data."""
from __future__ import annotations

import csv
import io
import os
import sys
import urllib.error
import urllib.request
import zipfile
from datetime import datetime, timezone, timedelta

JST = timezone(timedelta(hours=9))
now = datetime.now(JST)
year, month = now.year, now.month
url = (
    "https://www.keiba.go.jp/KeibaWeb/DataDownload/RaceDataDownload"
    f"?type=monthly&k_year={year}&k_month={month}"
)
request = urllib.request.Request(
    url,
    headers={"User-Agent": "KEIBA-AI-personal-data-download-check/1.0"}
)

try:
    with urllib.request.urlopen(request, timeout=30) as response:
        status = response.status
        content_type = response.headers.get("Content-Type", "")
        body = response.read()
except (urllib.error.URLError, TimeoutError) as exc:
    print(f"DOWNLOAD_FAILED: {exc}")
    sys.exit(1)

print(f"HTTP_STATUS={status}")
print(f"CONTENT_TYPE={content_type}")
print(f"BYTES={len(body)}")

if status != 200:
    print("CHECK_FAILED: HTTP status is not 200")
    sys.exit(1)
if len(body) < 4 or body[:2] != b"PK":
    print("CHECK_FAILED: response is not a ZIP archive (no ZIP signature)")
    print(f"BODY_PREFIX={body[:160]!r}")
    sys.exit(1)

try:
    archive = zipfile.ZipFile(io.BytesIO(body))
except zipfile.BadZipFile:
    print("CHECK_FAILED: ZIP signature exists but archive is invalid")
    sys.exit(1)

names = [name for name in archive.namelist() if not name.endswith("/")]
print("ZIP_ENTRIES=" + ",".join(names))
required = ("horselist", "racelist", "payback")
found = set()

for name in names:
    base = name.rsplit("/", 1)[-1].lower()
    kind = next((item for item in required if item in base), None)
    if not kind:
        continue
    found.add(kind)
    raw = archive.read(name)
    try:
        text = raw.decode("utf-8-sig")
        encoding = "utf-8-sig"
    except UnicodeDecodeError:
        text = raw.decode("cp932")
        encoding = "cp932"
    rows = list(csv.reader(io.StringIO(text)))
    headers = rows[0] if rows else []
    print(f"CSV={base} ENCODING={encoding} DATA_ROWS={max(0, len(rows)-1)} HEADER_COUNT={len(headers)}")
    print("HEADERS=" + "|".join(headers[:12]))

missing = sorted(set(required) - found)
if missing:
    print("CHECK_FAILED: missing expected CSV types: " + ",".join(missing))
    sys.exit(1)

print("CHECK_PASSED: monthly ZIP, expected CSV types, and text decoding verified")
# Do not persist, upload, or publish the downloaded race-data archive.
