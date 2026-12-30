# What was checked, and what was not

`deeper.xlsx`: 1,086,711 bytes,
SHA-256 `8e42eeb25e90093019c9325c1762bb3c22f9d534a994d47f6e62ab411c771ab2`.
`deeper.html` is the same bytes. Under the 2 MB aim.

The pictured moment is the title screen. The snapshot inside was taken
168 frames after the title head (cold-boot frame 600), so the sheet's
cells, the page's first picture and the machine's framebuffer are the
same picture, dot for dot, and a button press starts the game at once.
The trade-off: the title song is already about 2.8 seconds in when
"Work late" is pressed, instead of starting at its head.

The base is x68k-png at commit
`e129010960371fba14d9c72a8681cfd76455a466`, fetched from GitHub for
this build; a local copy was not used as the base.

Checked on 2026-12-30 from the finished `deeper.xlsx` itself, by programs
in Node.js and Python, LibreOffice, and Chrome for Linux, unless it says
otherwise. Excel is not available to those programs. haruka_apps tried
the version before this one, and then this one, by hand in Excel and
Chrome: see below.

## Checked by hand (author)

On 2026-12-30, haruka_apps checked the version before the corrections
below (SHA-256 beginning with `fd00f9a4`):

- Excel installed on Windows opened deeper.xlsx, and the picture appeared.
- Renamed to .html, the game ran in Chrome.
- "Save and go home" made a new .xlsx, and Excel showed its picture.
- Renamed to .html, that spreadsheet went on from where it was saved.

After the corrections, haruka_apps tried the present version in Excel and
in Chrome (11:04, Japan), and it worked. Which Excel it was, and which of
the steps above were done again, was not noted.

Before all that, on the same day, a prototype (the title picture painted into
65,536 cells, with `page.html` as the first ZIP entry) was opened in the
web version of Excel, and the picture appeared.

Not tried yet: Excel for the Mac, Numbers, Google Sheets, other browsers
and phones. The painted sheet, the styles and the ZIP parts other than
`page.html` are the same bytes, uncompressed, in both versions.

## What was corrected after that version

Listed by haruka_apps:

- In a saved spreadsheet, "Back to the title" led to the moment of
  saving, not to the title. The button is now called "Back to where this
  sheet starts", and so is the message after it.
- The second sheet of a saved spreadsheet said that the first one is the
  title picture. It says now that it is the screen of the game.
- "Good work today." stands in front of the message after saving.
- Words in README and THIRD_PARTY.md, a link, `.gitattributes`, and the
  page of the project.

Found in the audit:

- **A key that was held while "Save and go home" was pressed stayed held
  in the saved spreadsheet.** After opening it, the ship went on in that
  direction by itself until the same key was pressed again. The page lets
  go of all keys now before it saves.
- The second sheet of a saved spreadsheet also said that the X68000 starts
  from the title, and gave `deeper.html` as the new name, though a saved
  file is called otherwise. The text under the picture spoke of the title,
  too. Both are true for saved spreadsheets now.
- Before the start, any key, also Tab, Enter or a letter, started the
  game with its sound, and the buttons could not be reached with the
  keyboard. Now only the keys of the game start it, Tab goes from button
  to button, and Enter or Space presses the one that has the focus.
- Pause and continue, pressed within 1/60 second, started a second chain
  of frames beside the first. There is only one now.
- A comment gave a wrong frame rate (55.4; it is 60), two comments named
  files that do not exist, and `tools/make_xlsx.py` could not build the
  file again without parts that are not in this repository: it has
  `--keep` now.

## Checked

| What | How | Result |
|---|---|---|
| ZIP structure | `tools/verify_embedded.mjs`: sequential local-header walk, every CRC, central directory vs local headers, end-of-central-directory | 8 entries: `page.html` first and stored, then `[Content_Types].xml`, `_rels/.rels`, `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, `xl/styles.xml`, `xl/worksheets/sheet1.xml`, `xl/worksheets/sheet2.xml`. Size and CRC are in every local header (no data descriptors). Walk ends exactly at EOF |
| Bytes before the page | Same tool: scan the 39 bytes before `page.html` content (30-byte local header + filename) | No `<` and no `&`. The builder pads the page with spaces until the CRC and size fields avoid both bytes (this build needed no padding) |
| The tail stays a comment | Same tool: page starts `<meta charset=utf-8>` at offset 39, ends with an unterminated `<!--`; scan all 155,309 tail bytes | No `-->` and no `--!>` anywhere in the tail. The builder tries several DEFLATE settings and keeps the smallest tail-clean file |
| Content types | Same tool: read `[Content_Types].xml` | `html` is declared as `text/html`, alongside the workbook, worksheet and styles overrides |
| The sheet | Same tool: parse styles + sheet1 XML from the file | 256×256 = 65,536 filled cells, 32 colours (under the 256 limit), zoom 25%, square cells (width 1.7109375, row height 9 pt), one shared hairline border (grey `808080`; a light thin border was tried first and washed the dark picture out in a LibreOffice PDF render, so it was made hairline and darker) |
| Cells == picture | Same tool: every cell colour compared with the framebuffer of the embedded snapshot before any frame runs | All 65,536 equal, dot for dot. Snapshot taken right after init is byte-identical to the embedded snapshot |
| openpyxl | `tools/test_xlsx.py`: open, read sheet sizes, zoom, column width, row height, all cell colours, second sheet text | Sheets `DEEPER` (256×256, zoom 25, width 1.7109375, height 9.0) and `遊び方`. All 65,536 colours match the raw XML |
| LibreOffice | Same tool with `--libreoffice`: headless convert to xlsx, read back with openpyxl | Converts with no repair/error; 65,536 filled cells read back. (Re-saving drops `page.html`, as expected.) It was also opened in a window of LibreOffice Calc on a virtual screen: at 25% the whole picture is visible, at 400% the cells are square, with their lines (`images/sheet.png` is from there) |
| The machine inside is x68k-png's | Same verify tool: extract wasm/bios/cgrom/disk from the page inside the file and hash them; the same extraction from `deeper.png` at x68k-png commit `e1290109` | wasm 201,688 bytes, SHA-256 `56c3c6ea5b574586fee6253e869afd0710f0818c6821803130fa654072428b4b`; bios 131,072, `82dbf68e3bf22b1b2a7819225661e12d2b46a486453135cc6e4df2c75362e3d8`; cgrom 786,432, `1749844a53971d780ce45f0828a9c942656ff348e14ee9a891bfab4cc26439dd`; disk 1,261,568, `e645f94e2ff067ba963054312f0fc98a071601957449409358866ff6a5a32179` — identical in both files |
| The game runs and can be played | Same tool, embedded parts only: 600 frames no-input vs button A at frames 30–45; 900 frames with Left / Right / no input after starting | Button A diverges from the attract demo (the game starts); Left, Right and no-input all end in different states, so the arrows steer. Playing through by hand has not been done; see below |
| Save and go home, twice | `tools/test_save.mjs`: play 900 frames from the finished file, save with the page's own builder, then fully verify the saved file (verify tool as a subprocess, openpyxl, all 65,536 cell colours against the saved screen); open it, continue 600 frames against an uninterrupted run; save again from it and verify the second file the same way, including its continuation | First save 1,107,554 bytes, 69 colours; second save 1,115,790 bytes, 76 colours. Every cell matched the screen at saving time. Both continuations matched the uninterrupted run in audio hash and framebuffer hash. (The snapshot bytes themselves change through a restore, so they are not compared; the sound and picture are.) The download path (Blob + anchor, stubbed) produced identical bytes, and a file saved in Chrome was also opened in LibreOffice: its first sheet shows the screen of the moment |
| The second sheet | Same test: the words in `xl/worksheets/sheet2.xml` | `deeper.xlsx` speaks of the title, both saved files of the screen of the game, and the word title is not in them |
| A key that is held while saving | Same test: a machine saved with the arrow held, and one saved after letting go, run for 120 frames | The first one goes another way, the second one goes on as it should. The page lets go before it saves |
| Save without CompressionStream | Same test with the native compressor removed, so the page's bundled deflate is used | Saved file 1,300,976 bytes, all cells matched, verify tool passed |
| Colours while playing | Same test: every frame tracked, plus twice 6,000 frames of play sampled every 10 frames | At most 90 colours on screen, under the 256-fill limit, so saved sheets paint the screen exactly. A deterministic median-cut quantizer exists for a screen over 256 colours (unit-checked on a synthetic 65,536-colour picture); it was never needed in play |
| It does not talk to the outside | Read the page inside the file: no outside address (the XML namespace strings in the save code are identifiers, never fetched), no `fetch`/WebSocket. The script's first action appends the CSP rule to `document.head` (a meta element in the body would be ignored, because the ZIP bytes in front of the page are text); the verify tool runs the script with a stub document | Exactly one CSP meta appended to the head, with `connect-src 'none'`; no CSP meta in the body. In a real Chrome, see the next lines |
| In a real browser, opened as a file | Chrome for Linux, `file://…/deeper.html`, by a test program (Puppeteer) | Ready after 0.4 seconds, the sheet's picture first, no sound, no strange letters. "Work late" takes the lines away and starts the X68000, a button at the title starts the game. 60 pictures in a second, the sound without a gap |
| Saving there | In the same Chrome, with an arrow held during "Save and go home" | The download works under the CSP rule. The saved file, renamed to `.html`, shows the same picture and goes on from it. "Back to where this sheet starts" brings that picture back, dot for dot |
| No connections | In the same Chrome, a fetch, a picture and a WebSocket to an outside address were tried from inside the page | All three were refused. The page asked for nothing but itself |
| Keyboard, touch, sizes | In the same Chrome | Letters, Enter and Tab before the start: no sound, Tab reaches the buttons, Enter presses "Work late". Button A of the touch pad starts it in four sizes from 360 × 740 to 844 × 390 and 768 × 1024; nothing is wider than the screen |
| The disk in the spreadsheet is the public one | `python3 tools/extract_disk.py deeper.xlsx`, which runs nothing in it | `DEEPER-VOICE.XDF` of [pyxel-x68k](https://github.com/harukaappscreate/pyxel-x68k), the same SHA-256 |
| The page of the project | Chrome for Linux, at the width of a desktop and of a phone, in English and Japanese | The button changes `.xlsx` to `.html`, and the game can be played there. Nothing is wider than the screen |
| Input guards | Read the page inside the file | Cmd/Ctrl/Option keydowns pass through untouched while keyup always releases held game keys; the gamepad is polled all the time (before starting and while paused, with a try/catch around `getGamepads`); "Work late" fades the graph-paper lines out and the graph-paper button toggles them; buttons blur after click. Checked by reading |
| Size | Counted | `deeper.xlsx` 1,086,711 bytes (page.html 931,364 stored + 155,347 for the spreadsheet and ZIP directory) |

## Not checked

- **Excel for the Mac, Numbers and Google Sheets.**
- **Other browsers than Chrome**: Firefox, Safari, Edge.
- **Phones**, including renaming the file there, and a real gamepad.
- Whether a spreadsheet program other than LibreOffice drops the page
  when it saves the file again. That is expected.
- Playing through by hand from the title.
- A real X68000: nothing here was compared with one.

## Checked by hand (author): spreadsheet programs

| Date | Program | Version | Result |
|---|---|---|---|
| 2026-12-30 | Excel, web version | a prototype | the picture appeared |
| 2026-12-30 | Excel, installed on Windows | `fd00f9a4…` | the picture of deeper.xlsx appeared, and the picture of a file made with "Save and go home" |
| 2026-12-30, 11:04 | Excel (which one was not noted) | the present one | it worked |
|  | Excel, installed on a Mac |  |  |
|  | Numbers |  |  |
|  | Google Sheets |  |  |

## Checked by hand (author): browsers

| Date | Browser | Version | Result |
|---|---|---|---|
| 2026-12-30 | Chrome | `fd00f9a4…` | renamed to .html, the game ran; "Save and go home" made a new .xlsx; renamed to .html, that one went on from there |
| 2026-12-30, 11:04 | Chrome | the present one | it worked |
|  | Firefox |  |  |
|  | Safari |  |  |
|  | Phone |  |  |
