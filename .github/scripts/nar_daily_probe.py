#!/usr/bin/env python3
"""Check the official NAR daily ZIP without retaining source race data."""
import csv, io, sys, urllib.request, zipfile
url="https://www.keiba.go.jp/KeibaWeb/DataDownload/RaceDataDownload?type=daily"
req=urllib.request.Request(url,headers={"User-Agent":"KEIBA-AI-personal-data-download-check/1.0"})
try:
    with urllib.request.urlopen(req,timeout=30) as response:
        body=response.read()
        print(f"HTTP_STATUS={response.status}")
        print(f"CONTENT_TYPE={response.headers.get('Content-Type','')}")
        print(f"BYTES={len(body)}")
except Exception as exc:
    print(f"DAILY_DOWNLOAD_FAILED={exc!r}")
    sys.exit(1)
if len(body)<4 or body[:2]!=b"PK":
    print(f"DAILY_CHECK_FAILED=not_zip prefix={body[:120]!r}")
    sys.exit(1)
try:
    z=zipfile.ZipFile(io.BytesIO(body))
except zipfile.BadZipFile:
    print("DAILY_CHECK_FAILED=invalid_zip")
    sys.exit(1)
files={n.rsplit("/",1)[-1].lower():n for n in z.namelist() if not n.endswith("/")}
print("ZIP_ENTRIES="+",".join(files))
for kind in ("horselist","racelist","payback"):
    matches=[v for k,v in files.items() if kind in k]
    if not matches:
        print(f"DAILY_CHECK=missing_{kind}")
        continue
    raw=z.read(matches[0])
    try: s=raw.decode("utf-8-sig"); enc="utf-8-sig"
    except UnicodeDecodeError: s=raw.decode("cp932"); enc="cp932"
    rows=list(csv.DictReader(io.StringIO(s)))
    print(f"CSV={matches[0]} ENCODING={enc} DATA_ROWS={len(rows)}")
print("PRIVACY=archive held in memory only; no CSV rows or source archive saved or published")
