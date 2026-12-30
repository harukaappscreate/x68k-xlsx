#!/usr/bin/env python3
"""Open deeper.xlsx with openpyxl (and LibreOffice if asked) and check the
65,536 cell colours against the title picture embedded in the page.

The picture reference is taken from the file itself: the sheet colours are
compared with each other via verify_embedded.mjs; here openpyxl must read
the same colours back, cell for cell, from the styles it parses.
Usage: python3 tools/test_xlsx.py [deeper.xlsx] [--libreoffice]
"""
import subprocess, sys, tempfile, zipfile
from pathlib import Path
import xml.etree.ElementTree as ET

path = Path(sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("--")
            else "deeper.xlsx")
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}

# colours as written in the raw XML (independent of openpyxl)
with zipfile.ZipFile(path) as z:
    assert z.testzip() is None, "zip CRC failure"
    names = z.namelist()
    assert names[0] == "page.html", names
    info = z.getinfo("page.html")
    assert info.compress_type == zipfile.ZIP_STORED, "page.html not stored"
    styles = ET.fromstring(z.read("xl/styles.xml"))
    sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
fills = []
for fill in styles.find("m:fills", NS):
    fg = fill.find(".//m:fgColor", NS)
    fills.append(fg.get("rgb") if fg is not None else None)
xf_fill = [int(xf.get("fillId")) for xf in styles.find("m:cellXfs", NS)]
raw_colours = []
for c in sheet.iter(f"{{{NS['m']}}}c"):
    raw_colours.append(fills[xf_fill[int(c.get("s"))]])
assert len(raw_colours) == 65536, len(raw_colours)
print(f"raw XML: 65,536 cells, {len(set(raw_colours))} colours, zip CRCs ok")

from openpyxl import load_workbook
wb = load_workbook(path, read_only=False)
print("openpyxl sheets:", wb.sheetnames)
ws = wb["DEEPER"]
assert ws.max_row == 256 and ws.max_column == 256, (ws.max_row, ws.max_column)
print(f"openpyxl DEEPER: {ws.max_column} cols x {ws.max_row} rows, "
      f"zoom {ws.sheet_view.zoomScale}, col A width {ws.column_dimensions['A'].width}, "
      f"row 1 height {ws.row_dimensions[1].height}")
i = 0
for row in ws.iter_rows(min_row=1, max_row=256, min_col=1, max_col=256):
    for cell in row:
        rgb = cell.fill.fgColor.rgb if cell.fill and cell.fill.fgColor else None
        assert rgb == raw_colours[i], f"cell {cell.coordinate}: {rgb} != {raw_colours[i]}"
        i += 1
assert i == 65536
help_ws = wb["遊び方"]
lines = [c.value for row in help_ws.iter_rows(min_col=1, max_col=1) for c in row if c.value]
assert any("知らない人" in str(x) for x in lines), lines[:3]
print(f"openpyxl: all 65,536 colours match the raw XML; 遊び方 has {len(lines)} text lines")

if "--libreoffice" in sys.argv:
    with tempfile.TemporaryDirectory() as td:
        r = subprocess.run(["soffice", "--headless", "--norestore",
                            "--convert-to", "xlsx", "--outdir", td, str(path.resolve())],
                           capture_output=True, text=True, timeout=300)
        print("libreoffice stdout:", r.stdout.strip())
        if r.stderr.strip():
            print("libreoffice stderr:", r.stderr.strip()[:2000])
        out = Path(td) / (path.stem + ".xlsx")
        assert r.returncode == 0 and out.exists() and out.stat().st_size > 0, r.returncode
        wb2 = load_workbook(out, read_only=True)
        ws2 = wb2["DEEPER"]
        n = sum(1 for row in ws2.iter_rows(min_row=1, max_row=256, max_col=256)
                for c in row if c.fill and c.fill.fgColor and c.fill.fgColor.rgb
                not in (None, "00000000"))
        print(f"libreoffice: converted ok ({out.stat().st_size:,} bytes), "
              f"DEEPER filled cells read back: {n}")
        assert n == 65536, n
print("OK")
