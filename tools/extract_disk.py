#!/usr/bin/env python3
"""Take the X68000 disk (XDF) out of deeper.xlsx, or out of a sheet saved with it, and save it.

    python3 tools/extract_disk.py deeper.xlsx                 writes DEEPER-from-sheet.xdf
    python3 tools/extract_disk.py deeper.html other-name.xdf
    python3 tools/extract_disk.py deeper.xlsx --parts folder  writes the other parts, too

It needs nothing but Python 3, and it does not start anything that is in the sheet: it only reads
the text of the page and unpacks it. Then it compares the disk with DEEPER-VOICE.XDF, the disk of
pyxel-x68k that is public:
https://github.com/harukaappscreate/pyxel-x68k/blob/main/src/DEEPER-VOICE.XDF
With --with <file> it is compared byte by byte with a copy that you have downloaded yourself.
"""
import argparse
import hashlib
import pathlib
import re
import struct
import sys
import zipfile
import zlib

# SHA-256 of src/DEEPER-VOICE.XDF in https://github.com/harukaappscreate/pyxel-x68k
PUBLIC = "e645f94e2ff067ba963054312f0fc98a071601957449409358866ff6a5a32179"
DIGITS = [c for c in range(33, 127) if chr(c) not in "\"'<>\\"][:85]


def page(book: str) -> str:
    """The web page: an xlsx is a ZIP, and page.html is the first file in it."""
    if not zipfile.is_zipfile(book):
        sys.exit("this file is not an xlsx")
    with zipfile.ZipFile(book) as z:
        if "page.html" not in z.namelist():
            sys.exit("there is no page in this file. A spreadsheet program that saved it again may have left it out")
        return z.read("page.html").decode("utf-8")


def base85(text: str) -> bytes:
    value = {c: i for i, c in enumerate(DIGITS)}
    out = bytearray()
    for i in range(0, len(text), 5):
        part = text[i:i + 5]
        n = 0
        for c in part.ljust(5, chr(DIGITS[84])):
            n = n * 85 + value[ord(c)]
        out += n.to_bytes(5, "big")[1:1 + len(part) - 1]
    return bytes(out)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("sheet")
    ap.add_argument("disk", nargs="?", default="DEEPER-from-sheet.xdf")
    ap.add_argument("--with", dest="other", help="compare byte by byte with this XDF")
    ap.add_argument("--parts", help="folder for the emulator, bios.bin, cgrom.dat and the saved moment")
    args = ap.parse_args()

    text = page(args.sheet)
    found = {name: re.search(r'const %s_B85 = "([^"]*)";' % name, text) for name in ("STATIC", "STATE")}
    if not all(found.values()):
        sys.exit("the page in this sheet is another one")
    box = zlib.decompress(base85(found["STATIC"][1]))
    if box[:5] != b"X68P1":
        sys.exit("the parts in this sheet are packed in another way")
    parts, at = {}, 21
    for name, size in zip(("x68k_wasm.wasm", "bios.bin", "cgrom.dat", "disk"), struct.unpack_from("<4I", box, 5)):
        parts[name] = box[at:at + size]
        at += size

    disk = parts.pop("disk")
    pathlib.Path(args.disk).write_bytes(disk)
    digest = hashlib.sha256(disk).hexdigest()
    print(f"{args.disk}: {len(disk):,} bytes, SHA-256 {digest}")
    if args.parts:
        folder = pathlib.Path(args.parts)
        folder.mkdir(parents=True, exist_ok=True)
        parts["moment.bin"] = zlib.decompress(base85(found["STATE"][1]))
        for name, data in parts.items():
            (folder / name).write_bytes(data)
            print(f"{folder / name}: {len(data):,} bytes, SHA-256 {hashlib.sha256(data).hexdigest()}")
    if args.other:
        same = pathlib.Path(args.other).read_bytes() == disk
        print(f"{'the same in every byte as' if same else 'DIFFERENT from'} {args.other}")
    else:
        same = digest == PUBLIC
        print("the same disk as the public DEEPER-VOICE.XDF" if same else "NOT the public DEEPER-VOICE.XDF")
    return 0 if same else 1


if __name__ == "__main__":
    sys.exit(main())
