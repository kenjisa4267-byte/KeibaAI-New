#!/usr/bin/env python3
"""Validate official NAR daily ZIP against KEIBA AI importer; retain no source data."""
import csv, io, sys, urllib.request, zipfile
url="https://www.keiba.go.jp/KeibaWeb/DataDownload/RaceDataDownload?type=daily"
req=urllib.request.Request(url,headers={"User-Agent":"KEIBA-AI-personal-data-download-check/1.0","Origin":"https://kenjisa4267-byte.github.io"})
try:
    with urllib.request.urlopen(req,timeout=30) as response:
        body=response.read()
        print(f"HTTP_STATUS={response.status}")
        print(f"CONTENT_TYPE={response.headers.get('Content-Type','')}")
        print(f"CORS_ALLOW_ORIGIN={response.headers.get('Access-Control-Allow-Origin','MISSING')}")
        print(f"BYTES={len(body)}")
except Exception as exc:
    print(f"DAILY_DOWNLOAD_FAILED={exc!r}")
    sys.exit(1)
if len(body)<4 or body[:2]!=b"PK":
    print(f"DAILY_CHECK_FAILED=not_zip prefix={body[:120]!r}")
    sys.exit(1)
try: z=zipfile.ZipFile(io.BytesIO(body))
except zipfile.BadZipFile:
    print("DAILY_CHECK_FAILED=invalid_zip");sys.exit(1)
files={n.rsplit("/",1)[-1].lower():n for n in z.namelist() if not n.endswith("/")}
print("ZIP_ENTRIES="+",".join(files))
required={
 "horselist":["競馬場","競走年月日","レース番号","枠番","馬番","馬名","騎手名","負担重量","全成績","当競馬場成績","うち当距離成績","騎手成績"],
 "racelist":["競馬場","競走年月日","レース番号"],
 "payback":["競馬場","競走年月日","レース番号"]}
failed=False
for kind in ("horselist","racelist","payback"):
    matches=[v for k,v in files.items() if kind in k]
    if not matches:
        print(f"CHECK_FAILED=missing_{kind}");failed=True;continue
    raw=z.read(matches[0])
    try: s=raw.decode("utf-8-sig"); enc="utf-8-sig"
    except UnicodeDecodeError:
        try:s=raw.decode("cp932");enc="cp932"
        except UnicodeDecodeError as exc:
            print(f"CHECK_FAILED={kind}_decode_error {exc}");failed=True;continue
    reader=csv.DictReader(io.StringIO(s))
    rows=list(reader)
    headers=reader.fieldnames or []
    print(f"CSV={matches[0]} ENCODING={enc} DATA_ROWS={len(rows)} HEADER_COUNT={len(headers)}")
    # NAR may provide a truly empty payback CSV before races are settled.
    if kind=="payback" and not rows and not headers:
        print("PAYBACK_EMPTY=valid_no_results_yet")
        continue
    missing=[h for h in required[kind] if h not in headers]
    if missing: print(f"CHECK_FAILED={kind}_missing_headers "+"|".join(missing));failed=True
    if kind in ("horselist","racelist"):
        blank=sum(1 for r in rows if not all((r.get(k) or "").strip() for k in ("競馬場","競走年月日","レース番号")))
        banei=sum(1 for r in rows if "ばんえい" in (r.get("競馬場") or ""))
        print(f"{kind.upper()}_BLANK_RACE_KEYS={blank} BAN_EI_ROWS_TO_EXCLUDE={banei}")
        if blank: failed=True
print("DAILY_CHECK_FAILED=validation" if failed else "DAILY_CHECK_PASSED=official daily ZIP, encoding, and app-required headers verified")
print("PRIVACY=archive held in memory only; no CSV rows or source archive saved or published")
if failed: sys.exit(1)
