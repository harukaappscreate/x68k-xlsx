# x68k-xlsx — "this graph paper boots when you work late"

**A spreadsheet that is also a game. `deeper.xlsx` opens as the DEEPER
title picture painted cell by cell — Excel graph paper. Rename it to
`.html`, open it in a browser, press "Work late", and the X68000 in the
picture starts, with sound.** ([日本語](README.ja.md))

![In a spreadsheet program, from the painted cells out to the whole title picture. The file is renamed to deeper.html and opened in a browser; "Work late" starts the game; "Save and go home" makes a new spreadsheet with that screen painted on it](images/demo.gif)

You can try it on [the page](https://harukaappscreate.github.io/x68k-xlsx/) without renaming anything.

> An **unofficial hobby project** by one person. It is not connected with,
> endorsed or sponsored by Microsoft or Sharp.
> X68000 is a product name of Sharp, Excel a product name of Microsoft.
> No warranty.
> There is **no ROM and no system software of Sharp** in it.

- File: `deeper.xlsx`, 1,086,711 bytes
  (SHA-256: `8e42eeb25e90093019c9325c1762bb3c22f9d534a994d47f6e62ab411c771ab2`)
  `deeper.html` is the same bytes.
- The first sheet is 256 columns × 256 rows, 65,536 filled cells,
  32 colours, shown at 25% so the whole picture is visible. No pasted
  image, no macros, no formulas, no external links. The second sheet,
  「遊び方」, explains how to play in Japanese and English.
- Checked by hand by haruka_apps on December 30, 2026, with the version
  before the present corrections (its SHA-256 begins with `fd00f9a4`):
  - Excel installed on Windows opened deeper.xlsx, and the picture appeared
  - renamed to .html, the game ran in Chrome
  - "Save and go home" made a new .xlsx, and Excel showed its picture
  - renamed to .html, that spreadsheet went on from where it was saved

  The present version, with the corrections, was tried in Excel on Windows
  and in Chrome on the same day, too, and it worked.

  Excel for the Mac, Numbers, Google Sheets, other browsers and phones
  have not been tried yet. [CHECKED.md](CHECKED.md) says what was
  corrected in the present version, and what programs checked.

## How to play it

1. Take the file itself, unchanged.
2. Rename the end of the name from `.xlsx` to `.html`. Change nothing
   else. On Windows, first turn on "File name extensions" (View → Show),
   or the file may end up named `….html.xlsx` and stay a spreadsheet.
3. Open the renamed file in a browser. It first shows the same
   graph-paper picture as the sheet. Press "残業する / Work late": the
   graph-paper lines fade away and the X68000 in the picture starts from
   the title screen, with sound. Press a button at the title to start
   the game.

If it does not work, check the name is deeper.html (with the dot);
without it, it opens as a spreadsheet.

| Key | What it does |
|---|---|
| Cursor keys | move |
| Z or Space | button A |
| X | button B |
| Gamepad | D-pad or left stick to move, button 0 (A) and button 1 (B) |
| Touch pad | on-screen D-pad and A/B buttons |
| Buttons under the picture | Work late / Pause, Graph paper (lines on and off while you play), Save and go home (saves a new .xlsx whose cells paint the current screen; rename that one to `.html` to continue from there), Sound on/off, Touch pad, Back to where this sheet starts (the moment that is painted on the first sheet; in a saved spreadsheet, the moment of saving) |

## Why renaming? It looks suspicious

It does look suspicious, and it is right to be careful with a file like
this. Browsers decide what a file is by its name. Opened as `.xlsx`, the
file is only a spreadsheet, and nothing in it runs — it has no macros.
Opened as `.html`, the browser reads the same bytes as a web page, and
the page inside starts. The rename is the switch that says "run this".

So treat the renamed file as what it is: a program. Only open a copy you
got from this repository, and check it against the SHA-256 above if you
want to be sure it is the same file. Do not rename a spreadsheet from
someone you do not know to `.html` and open it. And do not send this
file to people at work without explaining what it is.

## What is inside

An xlsx is a ZIP. The first entry is `page.html` (stored, uncompressed),
holding a small web page with:

- An X68000 emulator (WebAssembly) written for this family of projects,
  following [esp32-x68k](https://github.com/harukaappscreate/esp32-x68k)
  by the same author, including the FM sound chip (YM2151) and the
  ADPCM sound chip. The picture is 256×256.
- [DEEPER](https://github.com/harukaappscreate/esp32-x68k/tree/main/games/deeper),
  a 3D shooting game for the X68000 by the same author, in the version
  that speaks Japanese with the FM sound chip. There is no recording
  in it.
- A small start program (`bios.bin`) written for this family of
  projects, instead of the program inside a real X68000.
- A character font made from the Shinonome font (public domain), not
  Sharp's character ROM.
- A snapshot of the machine at the title picture, so the sheet's cells,
  the page's first picture and the machine's screen are the same
  picture, dot for dot.

The rest of the ZIP entries are the spreadsheet itself. The emulator,
page and checks are based on
[x68k-png](https://github.com/harukaappscreate/x68k-png) by the same
author, at commit `e129010960371fba14d9c72a8681cfd76455a466`; the wasm,
bios, cgrom and disk inside are byte-identical to the ones inside that
commit's `deeper.png`. [THIRD_PARTY.md](THIRD_PARTY.md) names where each
part came from and its license.

## It does not talk to the outside

The page inside makes no connection to anywhere: no script, font or
other file is loaded from the network, and nothing you do in it is sent
out. The page contains no outside address, and it gives the browser a
rule (Content-Security-Policy, `connect-src 'none'`) that forbids
connections. In Chrome for Linux, three kinds of connections to the
outside were tried from inside the page, and all were refused.

What is in the file can be looked at without running it:

```
python3 tools/extract_disk.py deeper.xlsx
```

It takes the disk of the X68000 out of the spreadsheet and compares it
with the public one.

## Re-saving removes the inside

Re-saving in a spreadsheet program will probably remove the page
inside; what comes back is only the graph paper. Renaming that copy to
`.html` will not start anything. To pass the game on, pass the original
file itself, unchanged.

## Earlier work of this kind

Games inside office files, and one file that is several formats, are not
new ideas. These are some of the ones this project learned from; no code
was taken from them. [THIRD_PARTY.md](THIRD_PARTY.md) has the same list
with thanks.

- **Dope OS** by ProgrammingAllar — <https://os.allar.lol/> — a PNG (and
  a GIF) picture of Doom that is also a web page: rename it to `.html`
  and a small Linux system starts in the browser, with Doom in it.
- **vba-gb** by KatrinaJames — <https://github.com/KatrinaJames/vba-gb> —
  a Game Boy emulator written in VBA, running inside Excel itself, with
  the game drawn over the cells. This file does the opposite: nothing
  runs in the spreadsheet; the game starts only after renaming.
- **doom-docm** by wojciech-graj —
  <https://github.com/wojciech-graj/doom-docm> — DOOM inside a Word
  document, by way of a VBA macro that extracts and loads a library.
  This file has no macros at all.
- **One file, six formats** by PortalRunner —
  <https://www.youtube.com/watch?v=o7qx-wgl3jo> — a single file that is a
  PNG, an MP4, a PDF, a ZIP, a PowerPoint presentation and an HTML page,
  depending on its name.

## Building and checking

Tools are in `tools/`: `make_xlsx.py` builds the file,
`verify_embedded.mjs` checks it using only what is inside it,
`test_xlsx.py` opens it with openpyxl and LibreOffice, and
`test_save.mjs` plays, saves with "Save and go home", opens the saved
file, continues, and saves again. [CHECKED.md](CHECKED.md) says what
was checked, how, and what was not. It was not compared with a real
X68000.

After a change of the page or the words only,
`python3 tools/make_xlsx.py --keep deeper.xlsx` builds the file again. It
takes the painted sheet and the X68000 out of the finished file as they
are.

## How AI was used

haruka_apps thought of making an Office-format one, chose the Excel
graph paper from the AI's proposals, tried the result by hand, and
decided to publish. The AI made the tools, the page, the checks and the
writing.

After that, an AI (Claude) audited everything (December 30, 2026). It ran
the tests again, corrected what haruka_apps had listed and the mistakes
that the audit found, ran the file in a real Chrome for Linux, and added
the tool that takes the disk out and the page of the project.
[CHECKED.md](CHECKED.md) lists the corrections. The game and the emulator
are earlier works of haruka_apps, made with the help of AI, too, and the
voice comes from a voice made with AI.

## License

The parts written for this project are [MIT](LICENSE). The font is in
the public domain. [THIRD_PARTY.md](THIRD_PARTY.md) names everything
that comes from others.
