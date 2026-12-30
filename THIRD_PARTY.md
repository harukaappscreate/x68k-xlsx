# What comes from others

| What | Where | License |
|---|---|---|
| The behaviour of the chips and the tables of the YM2151, which this emulator follows | [esp32-x68k](https://github.com/harukaappscreate/esp32-x68k) by haruka_apps | MIT |
| DEEPER, the game inside, in the version that speaks | [esp32-x68k](https://github.com/harukaappscreate/esp32-x68k/tree/main/games/deeper) by haruka_apps | MIT |
| `bios.bin`, the small start program | [retro-disk-525](https://github.com/harukaappscreate/retro-disk-525) by haruka_apps | MIT |
| Font for the character memory | [Shinonome font](http://openlab.ring.gr.jp/efont/) of the Electronic Font Open Laboratory: `shnmk16.bdf` and `shnm8x16r.bdf`, arranged by `tools/make_cgrom.py` of [esp32-x68k](https://github.com/harukaappscreate/esp32-x68k). It is **not** the character ROM of Sharp | public domain, as far as the law allows |
| The voice: numbers calculated from the voice table of [Pyxel Annai](https://github.com/harukaappscreate/pyxel-annai) | Voice: a fictional voice made with AI ([VoxCPM2](https://github.com/OpenBMB/VoxCPM) by OpenBMB, Apache-2.0). No recording is in here | MIT, same author |
| Lengths and pitches of the two sentences, which began with those of Pyxel Annai | learned from HTS Voice "Mei" ((c) 2009-2013 Nagoya Institute of Technology, Department of Computer Science, released by the MMDAgent Project Team), and then changed | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |

The emulator, the snapshot format, the page and the checks are based on
[x68k-png](https://github.com/harukaappscreate/x68k-png) by haruka_apps
(MIT), at commit `e129010960371fba14d9c72a8681cfd76455a466`. The wasm,
bios, cgrom and disk inside `deeper.xlsx` are byte-identical to the
ones inside that commit's `deeper.png` (hashes in
[CHECKED.md](CHECKED.md)).

Also inside the file, written for this project (MIT, see
[LICENSE](LICENSE)): the page script and its spreadsheet builder
(`tools/page.js`, `tools/head.html`), the builder
(`tools/make_xlsx.py`), the checks (`tools/verify_embedded.mjs`,
`tools/test_xlsx.py`, `tools/test_save.mjs`), and a snapshot of the
machine at the title picture, taken by running the game above.

Used for building, tests and pictures only, not inside the file: Node.js,
Python with openpyxl, LibreOffice, Chrome with Puppeteer, and ffmpeg.
`images/sheet.png`, and parts of `images/demo.gif` and `images/card.png`,
show the spreadsheet in a window of LibreOffice.

## Thanks to earlier work

No code was taken from these. They showed that an office file can hold
a game, and that one file can be several formats; this project follows
them.

- **Dope OS** by ProgrammingAllar — <https://os.allar.lol/> — a PNG (and
  a GIF) picture of Doom that is also a web page: rename it to `.html`
  and a small Linux system starts in the browser, with Doom in it.
- **vba-gb** by KatrinaJames — <https://github.com/KatrinaJames/vba-gb> —
  a Game Boy emulator written in VBA and Excel: open the workbook,
  enable macros, load a ROM, and the game is drawn over the cells.
  Thank you for showing that a spreadsheet can hold a whole machine.
- **doom-docm** by wojciech-graj —
  <https://github.com/wojciech-graj/doom-docm> — DOOM in Microsoft Word:
  the document carries a library and the game data encoded in base64,
  a VBA macro extracts and loads them, and each frame replaces the
  picture in the document.
- **One file, six formats** by PortalRunner —
  <https://www.youtube.com/watch?v=o7qx-wgl3jo> — one file that behaves as
  a PNG image, an MP4 video, a PDF document, a ZIP archive, a
  PowerPoint presentation and an HTML webpage, simply by changing the
  extension. This file is only two of those ideas at once: a
  spreadsheet and a web page.
- The earlier works in this series by haruka_apps (x68k-png, x68k-mp3,
  x68k-mp4, x68k-glb, dos-png), whose emulator, page and checks this
  one follows.

## Names

X68000 is a product name of Sharp. Excel is a product name of
Microsoft. They are only used here to say what this program is for.
This is an unofficial hobby project, not connected with, endorsed or
sponsored by Microsoft or Sharp. No warranty.
