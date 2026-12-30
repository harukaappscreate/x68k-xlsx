#!/usr/bin/env python3
"""Build deeper.xlsx: an XLSX/HTML polyglot.

Layout (a ZIP): page.html (stored, first) | [Content_Types].xml | _rels |
xl/workbook.xml | xl/styles.xml | xl/worksheets/sheet1.xml (256x256 cells,
one fill per dot of the title picture) | sheet2.xml (how to play).

Rename the result to .html and the page plays: page.html starts with
<meta charset=utf-8> and ends with an unterminated comment opener, so every
ZIP byte after it sits inside an HTML comment. That holds only if the tail
contains no comment terminator ("-->" / "--!>"); the builder scans the whole
tail and retries other compression settings if one appears.
The ZIP local header in front of page.html must contain no "<" and no "&"
(they would start a tag / entity before the charset declaration), so the
builder pads the page with spaces until its CRC and size fields avoid both
bytes. Local headers carry size and CRC up front (no data descriptors).

After a change of the page or of the words only (tools/page.js,
tools/head.html, HELP_LINES below):

    python3 tools/make_xlsx.py --keep deeper.xlsx

It takes the machine, its saved moment and the painted sheet out of the
finished file, without a change, and writes deeper.xlsx and deeper.html again.
"""
import argparse, io, json, re, struct, sys, zipfile, zlib
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
B85 = "".join(chr(c) for c in range(33, 127) if c not in (34, 39, 60, 62, 92))[:85]

def b85encode(data: bytes) -> str:
    out = []
    for i in range(0, len(data), 4):
        chunk = data[i:i+4]
        v = int.from_bytes(chunk.ljust(4, b"\0"), "big")
        chars = []
        for _ in range(5):
            chars.append(B85[v % 85]); v //= 85
        out.append("".join(reversed(chars))[:len(chunk)+1])
    return "".join(out)

def container(wasm, bios, cgrom, disk):
    parts = [wasm, bios, cgrom, disk]
    return b"X68P1" + b"".join(struct.pack("<I", len(p)) for p in parts) + b"".join(parts)

def col_name(n):  # 1-based
    s = ""
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s

# ---------- sheet XML ----------
def sheet1_xml(rgba, w, h, palette, index):
    cols = f'<col min="1" max="{w}" width="1.7109375" customWidth="1"/>' 
    rows = []
    for y in range(h):
        cells = []
        base = y * w * 4
        for x in range(w):
            rgb = tuple(rgba[base + x*4: base + x*4 + 3])
            cells.append(f'<c r="{col_name(x+1)}{y+1}" s="{index[rgb] + 1}"/>')
        rows.append(f'<row r="{y+1}" ht="9" customHeight="1">' + "".join(cells) + "</row>")
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      f'<dimension ref="A1:{col_name(w)}{h}"/>'
      '<sheetViews><sheetView workbookViewId="0" zoomScale="25" showGridLines="0">'
      '<selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>'
      '<sheetFormatPr defaultRowHeight="9" customHeight="1"/>'
      f'<cols>{cols}</cols><sheetData>' + "".join(rows) + '</sheetData></worksheet>')

HELP_LINES = [
 "DEEPER — 遊び方 / How to play",
 "",
 "1枚目のシートは、セルを1つずつ塗って描いた題名の画面です。",
 "The first sheet is the title picture, painted cell by cell.",
 "",
 "名前を deeper.html に変えてブラウザで開き、「残業する」を押すと、",
 "絵のX68000が題名の画面から音付きで動きだします。",
 "Rename this file to deeper.html, open it in a browser, and press",
 "\"Work late\": the X68000 in the picture starts from the title, with sound.",
 "",
 "うまくいかない時：名前が deeper.html になっているか見てください。",
 "「.」がないと、表のまま開きます。",
 "If it does not work, check the name is deeper.html (with the dot).",
 "",
 "操作：矢印キー／Z／X／スペース、ゲームパッド、タッチボタン。",
 "題名でボタンを押すとゲームが始まります。",
 "Keys: arrow keys / Z / X / Space, a gamepad, or the touch pad.",
 "Press a button at the title to start the game.",
 "",
 "遊んでいる途中で「保存して退勤」を押すと、今の画面を塗った新しい表が",
 "保存されます。その表の名前を .html に変えると、その続きから遊べます。",
 "Press \"Save and go home\" while playing to save a new spreadsheet",
 "painted with the current picture. Rename that file to .html and",
 "the game continues from that moment.",
 "",
 "知らない人からもらった表を .html にして開かないでください。",
 "Do not rename a spreadsheet from someone you do not know to .html and open it.",
 "",
 "表のソフトで保存し直すと、中のページは消えるはずです。",
 "Re-saving in a spreadsheet program will probably remove the page inside.",
 "",
 "非公式。Microsoftともシャープとも関係ありません。無保証です。",
 "Unofficial; not connected with Microsoft or Sharp. No warranty.",
]

def sheet2_xml():
    rows = []
    for i, line in enumerate(HELP_LINES, 1):
        if line:
            rows.append(f'<row r="{i}"><c r="A{i}" t="inlineStr"><is><t xml:space="preserve">'
                        f'{escape(line)}</t></is></c></row>')
        else:
            rows.append(f'<row r="{i}"/>')
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      '<sheetViews><sheetView workbookViewId="0" zoomScale="100">'
      '<selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>'
      '<sheetFormatPr defaultRowHeight="15"/>'
      '<cols><col min="1" max="1" width="110" customWidth="1"/></cols>'
      '<sheetData>' + "".join(rows) + '</sheetData></worksheet>')

def styles_xml(palette):
    fills = ['<fill><patternFill patternType="none"/></fill>',
             '<fill><patternFill patternType="gray125"/></fill>']
    for (r, g, b) in palette:
        argb = f"FF{r:02X}{g:02X}{b:02X}"
        fills.append(f'<fill><patternFill patternType="solid">'
                     f'<fgColor rgb="{argb}"/><bgColor rgb="{argb}"/>'
                     '</patternFill></fill>')
    border = ('<border>' + "".join(
        f'<{s} style="hair"><color rgb="FF808080"/></{s}>'
        for s in ("left", "right", "top", "bottom")) + '<diagonal/></border>')
    xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']
    for i in range(len(palette)):
        xfs.append(f'<xf numFmtId="0" fontId="0" fillId="{i+2}" borderId="1" xfId="0" '
                   'applyFill="1" applyBorder="1"/>')
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
      f'<fills count="{len(fills)}">' + "".join(fills) + '</fills>'
      f'<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>{border}</borders>'
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      f'<cellXfs count="{len(xfs)}">' + "".join(xfs) + '</cellXfs>'
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
      '</styleSheet>')

CONTENT_TYPES = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
 '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
 '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
 '<Default Extension="xml" ContentType="application/xml"/>'
 '<Default Extension="html" ContentType="text/html"/>'
 '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
 '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
 '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
 '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
 '</Types>')
RELS = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
 '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
 '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
 '</Relationships>')
WORKBOOK = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
 '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
 '<bookViews><workbookView activeTab="0"/></bookViews><sheets>'
 '<sheet name="DEEPER" sheetId="1" r:id="rId1"/>'
 '<sheet name="遊び方" sheetId="2" r:id="rId2"/>'
 '</sheets></workbook>')
WORKBOOK_RELS = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
 '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
 '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
 '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>'
 '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
 '</Relationships>')

# ---------- ZIP writing ----------
DOS_TIME = 0
DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 30

def deflate(data, level, strategy):
    c = zlib.compressobj(level, zlib.DEFLATED, -15, 9, strategy)
    return c.compress(data) + c.flush()

def zip_bytes(entries):
    """entries: [(name, data, method)] method 0 stored / 8 deflated(data=raw)."""
    out, central = bytearray(), []
    for name, data, method, comp in entries:
        name_b = name.encode("utf-8")
        crc = zlib.crc32(data) & 0xFFFFFFFF
        offset = len(out)
        out += struct.pack("<IHHHHHIIIHH", 0x04034B50, 20, 0, method,
                           DOS_TIME, DOS_DATE, crc, len(comp), len(data),
                           len(name_b), 0)
        out += name_b + comp
        central.append(struct.pack("<IHHHHHHIIIHHHHHII", 0x02014B50, 20, 20, 0,
            method, DOS_TIME, DOS_DATE, crc, len(comp), len(data),
            len(name_b), 0, 0, 0, 0, 0, offset) + name_b)
    cd_at = len(out)
    for c in central:
        out += c
    out += struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, len(entries),
                       len(entries), len(out) - cd_at, cd_at, 0)
    return bytes(out)

def kept(path):
    """The strings with the machine and its moment, and the painted sheet, out of a finished file."""
    with zipfile.ZipFile(io.BytesIO(Path(path).read_bytes())) as z:
        page = z.read("page.html").decode("utf-8")
        raw = {n: z.read(n) for n in ("xl/styles.xml", "xl/worksheets/sheet1.xml")}
    found = [re.search(pattern, page) for pattern in (r'const STATIC_B85 = "([^"]*)";',
             r'const STATE_B85 = "([^"]*)";', r"const VOLUME = (\d+);")]
    if not all(found):
        raise ValueError("no page of this project in " + str(path))
    return [m[1] for m in found], raw

def fresh(args):
    """The same from the parts: emulator, start program, font, disk, a saved moment and its picture."""
    wasm, bios, cgrom, disk = (Path(args.wasm).read_bytes(), Path(args.bios).read_bytes(),
                               Path(args.cgrom).read_bytes(), Path(args.disk).read_bytes())
    state = Path(args.state).read_bytes()
    rgba = Path(args.rgba).read_bytes()
    w, h = args.width, args.height
    if len(rgba) != w * h * 4:
        raise ValueError(f"RGBA {len(rgba)} bytes, want {w*h*4}")
    palette, index = [], {}
    for i in range(w * h):
        rgb = tuple(rgba[i*4:i*4+3])
        if rgb not in index:
            index[rgb] = len(palette); palette.append(rgb)
    if len(palette) > 256:
        raise ValueError(f"{len(palette)} colours, over 256")
    print(f"picture {w}x{h}, {len(palette)} colours")

    static_b85 = b85encode(zlib.compress(container(wasm, bios, cgrom, disk), 9))
    state_b85 = b85encode(zlib.compress(state, 9))
    return [static_b85, state_b85, str(args.volume)], {
        "xl/styles.xml": styles_xml(palette).encode("utf-8"),
        "xl/worksheets/sheet1.xml": sheet1_xml(rgba, w, h, palette, index).encode("utf-8")}

def build(args):
    (static_b85, state_b85, volume), painted = kept(args.keep) if args.keep else fresh(args)
    head = Path(args.head).read_text(encoding="utf-8")
    script = Path(args.page_js).read_text(encoding="utf-8")
    # HEAD_HTML first: the page script carries a copy of the head markup so
    # that "Save and go home" can rebuild the whole page inside the saved
    # file (the script text itself comes from document.currentScript).
    for ph, val in [("__HEAD_HTML__", json.dumps(head, ensure_ascii=False)),
                    ("__STATIC_B85__", static_b85), ("__STATE_B85__", state_b85),
                    ("__VOLUME__", volume)]:
        if script.count(ph) != 1:
            raise ValueError(f"placeholder {ph} not exactly once in page.js")
        script = script.replace(ph, val)
    if "</script" in script.lower() or "<!--" in script or "-->" in script:
        raise ValueError("page.js contains a sequence that breaks the embedding")
    page_base = head + "<script>" + script + "</script>"
    if not page_base.startswith("<meta charset=utf-8>"):
        raise ValueError("page must start with <meta charset=utf-8>")

    parts = [
        ("[Content_Types].xml", CONTENT_TYPES),
        ("_rels/.rels", RELS),
        ("xl/workbook.xml", WORKBOOK),
        ("xl/_rels/workbook.xml.rels", WORKBOOK_RELS),
        ("xl/styles.xml", painted["xl/styles.xml"]),
        ("xl/worksheets/sheet1.xml", painted["xl/worksheets/sheet1.xml"]),
        ("xl/worksheets/sheet2.xml", sheet2_xml()),
    ]
    raw_parts = [(n, t if isinstance(t, bytes) else t.encode("utf-8")) for n, t in parts]

    # Pad the page so its local-header CRC/size fields contain no "<" / "&",
    # and retry compression settings until the tail (everything after the
    # unterminated comment opener) contains no comment terminator.
    # Level 9 is not always smallest for this XML (measured: level 7 beat
    # it by ~19 KB on sheet1), so try a shortlist and keep the smallest
    # tail-clean file; changing settings also re-rolls the tail bytes.
    attempts = [(7, zlib.Z_DEFAULT_STRATEGY), (6, zlib.Z_DEFAULT_STRATEGY),
                (5, zlib.Z_DEFAULT_STRATEGY), (9, zlib.Z_DEFAULT_STRATEGY),
                (7, zlib.Z_FILTERED), (6, zlib.Z_FILTERED),
                (8, zlib.Z_DEFAULT_STRATEGY), (4, zlib.Z_DEFAULT_STRATEGY),
                (9, zlib.Z_RLE), (1, zlib.Z_DEFAULT_STRATEGY)]
    best = None
    for level, strategy in attempts:
        for pad in range(0, 2000):
            page = (page_base + " " * pad + "<!--\n").encode("utf-8")
            crc = zlib.crc32(page) & 0xFFFFFFFF
            header_fields = struct.pack("<III", crc, len(page), len(page))
            if 0x3C in header_fields or 0x26 in header_fields:
                continue
            entries = [("page.html", page, 0, page)]
            for name, data in raw_parts:
                entries.append((name, data, 8, deflate(data, level, strategy)))
            blob = zip_bytes(entries)
            prefix = blob[:30 + len("page.html")]
            assert 0x3C not in prefix and 0x26 not in prefix, prefix
            comment_at = 30 + len("page.html") + len(page) - 5  # "<!--\n"
            tail = blob[comment_at + 4:]
            if b"-->" in tail or b"--!>" in tail:
                break  # try other compression settings
            if best is None or len(blob) < len(best[0]):
                best = (blob, entries, page, pad, level, strategy, tail)
            break
    if best is None:
        raise RuntimeError("could not avoid a comment terminator in the tail")
    blob, entries, page, pad, level, strategy, tail = best
    print(f"page.html {len(page):,} bytes (pad {pad}), "
          f"deflate level {level} strategy {strategy}, "
          f"tail {len(tail):,} bytes, no comment terminator")
    for name, data, method, comp in entries:
        print(f"  {name:28s} raw {len(data):>10,}  stored {len(comp):>10,}")
    print(f"TOTAL {len(blob):,} bytes")
    if len(blob) > 2_000_000:
        print(f"WARNING over 2MB by {len(blob)-2_000_000:,}", file=sys.stderr)
    return blob

def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--keep", metavar="XLSX", help="take the machine, its moment and the painted "
                    "sheet out of this finished file; none of the parts below is needed then")
    parts = ("wasm", "bios", "cgrom", "disk", "state", "rgba")
    for name, text in zip(parts, ("the emulator", "the start program", "the font", "the disk",
                                  "snapshot at the title picture", "title picture RGBA32")):
        ap.add_argument("--" + name, help=text)
    ap.add_argument("--width", type=int, default=256)
    ap.add_argument("--height", type=int, default=256)
    ap.add_argument("--volume", type=int, default=3)
    ap.add_argument("--out", default="deeper.xlsx")
    ap.add_argument("--html-out", default="deeper.html")
    ap.add_argument("--page-js", default=str(HERE / "page.js"))
    ap.add_argument("--head", default=str(HERE / "head.html"))
    args = ap.parse_args()
    if not args.keep and not all(getattr(args, name) for name in parts):
        ap.error("either --keep, or all of --" + ", --".join(parts))
    blob = build(args)
    Path(args.out).write_bytes(blob)
    print(f"wrote {args.out} ({len(blob):,} bytes)")
    if args.html_out:
        Path(args.html_out).write_bytes(blob)
        print(f"wrote {args.html_out} (identical bytes)")

if __name__ == "__main__":
    main()
