#!/usr/bin/env node
/* Test "Save and go home" end to end, in Node, from the finished file:
     - extract page.html from deeper.xlsx, run its script in a stub,
       start the game and steer, tracking the colour count every frame
     - buildXlsx() -> file1; verify file1 in full with
       tools/verify_embedded.mjs as a subprocess (ZIP CRCs, prefix,
       comment tail, 256x256 cells == picture, title runs, button
       starts, arrows steer) and with tools/test_xlsx.py (openpyxl)
     - cells of file1 == the picture at the save moment, dot for dot;
       spreadsheet parts that should not change are byte-identical;
       the second sheet of deeper.xlsx speaks of the title, that of a
       saved file of the screen of the game
     - a machine that is saved without letting go of a held key goes on
       as if it were held; that is why the page lets go before it saves
     - saveAndGoHome() download path (Blob + anchor) in the stub
     - continuation: file1's page, run with the same inputs, matches the
       uninterrupted run frame for frame (audio hash and framebuffer
       hash; snapshot bytes are not canonical across restore paths)
     - save again from file1 -> file2, and repeat every check on file2
     - a save built with no CompressionStream (bundled deflate fallback)
       is verified the same way
     - paletteFor() quantizes a synthetic >256-colour picture
       deterministically to at most 256 colours
   Usage: node tools/test_save.mjs [deeper.xlsx]
   This is a Node stub test: no browser and no spreadsheet program
   (other than openpyxl reading the file) is involved. */
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import vm from "node:vm";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const input = resolve(process.argv[2] || join(ROOT, "deeper.xlsx"));
const outDir = mkdtempSync(join(tmpdir(), "x68k-xlsx-save-test-"));
const sha = b => createHash("sha256").update(b).digest("hex");
function assert(cond, msg) { if (!cond) throw new Error("ASSERT: " + msg); }
function log(...a) { console.log(...a); }

function readZip(buf) {
  const entries = [];
  for (let pos = 0; pos < buf.length;) {
    const sig = buf.readUInt32LE(pos);
    if (sig === 0x02014b50) break;
    assert(sig === 0x04034b50, "bad local header at " + pos);
    const method = buf.readUInt16LE(pos + 8);
    const compLen = buf.readUInt32LE(pos + 18);
    const nameLen = buf.readUInt16LE(pos + 26), extraLen = buf.readUInt16LE(pos + 28);
    const name = buf.toString("utf8", pos + 30, pos + 30 + nameLen);
    const comp = buf.subarray(pos + 30 + nameLen + extraLen,
                               pos + 30 + nameLen + extraLen + compLen);
    const data = method === 0 ? Buffer.from(comp) : inflateRawSync(comp);
    entries.push({ name, method, data });
    pos += 30 + nameLen + extraLen + compLen;
  }
  return entries;
}
function loadPage(buf, opts) {
  opts = opts || {};
  const entries = readZip(buf);
  assert(entries[0].name === "page.html" && entries[0].method === 0,
         "first entry is not stored page.html");
  const page = entries[0].data.toString("utf8");
  const s0 = page.indexOf("<script>") + 8, s1 = page.lastIndexOf("</scr" + "ipt>");
  assert(s0 >= 8 && s1 > s0, "no script in page");
  const script = page.slice(s0, s1);
  const sandbox = { console, TextEncoder, TextDecoder, Blob, URL, setTimeout,
    DecompressionStream,
    document: { currentScript: { textContent: script },
                createElement: () => ({}),
                head: { appended: [], append(el) { this.appended.push(el); } },
                getElementById: () => null,
                body: { childNodes: [], append() {} } } };
  if (!opts.noCompressionStream) sandbox.CompressionStream = CompressionStream;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  assert(sandbox.__x68xlsx, "page script did not expose its test API");
  assert(sandbox.__x68xlsx.buildXlsx, "page script has no buildXlsx");
  return { api: sandbox.__x68xlsx, sandbox, page, script, entries };
}
function cellColours(entries) {
  const styles = entries.find(e => e.name === "xl/styles.xml").data.toString("utf8");
  const fills = [...styles.matchAll(/<fill>(.*?)<\/fill>/g)].map(m => {
    const c = m[1].match(/<fgColor rgb="FF([0-9A-Fa-f]{6})"/);
    return c ? c[1].toUpperCase() : null; });
  const xfs = styles.match(/<cellXfs[^>]*>(.*?)<\/cellXfs>/s)[1];
  const xfFill = [...xfs.matchAll(/<xf [^>]*fillId="(\d+)"/g)].map(m => Number(m[1]));
  const sheet = entries.find(e => e.name === "xl/worksheets/sheet1.xml").data.toString("utf8");
  return [...sheet.matchAll(/<c r="[A-Z]+\d+" s="(\d+)"\/>/g)]
    .map(m => fills[xfFill[Number(m[1])]]);
}
function checkCells(buf, expectedRgba, label) {
  const colours = cellColours(readZip(buf));
  assert(colours.length === 256 * 256, label + ": " + colours.length + " cells");
  for (let i = 0; i < 256 * 256; i++) {
    const want = [expectedRgba[i * 4], expectedRgba[i * 4 + 1], expectedRgba[i * 4 + 2]]
      .map(v => v.toString(16).padStart(2, "0")).join("").toUpperCase();
    assert(colours[i] === want, `${label}: cell ${i} ${colours[i]} != picture ${want}`);
  }
  log(`  ${label}: all 65,536 cell colours == saved picture, ` +
      `${new Set(colours).size} colours`);
}
function checkHelp(entries, ja, en, label) { /* what the second sheet says about the first one */
  const text = entries.find(e => e.name === "xl/worksheets/sheet2.xml").data.toString("utf8");
  assert(text.includes(ja) && text.includes(en), label + ": second sheet does not say " + ja);
  if (label !== "deeper.xlsx")
    assert(!text.includes("題名") && !/title/i.test(text), label + ": second sheet speaks of the title");
  log(`  ${label}: second sheet says 「${ja}」`);
}
function verifySubprocess(path, label, withOpenpyxl) {
  const out = execFileSync("node",
    [join(HERE, "verify_embedded.mjs"), path, "--json"],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 24 });
  const report = JSON.parse(out);
  log(`  ${label}: verify_embedded.mjs ok (${report.bytes} bytes, ` +
      `sha256 ${report.sha256.slice(0, 16)}…, sheet: ${report.checks.sheet})`);
  if (withOpenpyxl) {
    const py = execFileSync("python3", [join(HERE, "test_xlsx.py"), path],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 24 });
    log(`  ${label}: test_xlsx.py ok (${py.trim().split("\n").pop()})`);
  }
  return report;
}
function colourCount(rgba) {
  const s = new Set();
  for (let i = 0; i < rgba.length; i += 4)
    s.add((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]);
  return s.size;
}
/* Run n frames with scripted joy bits; hash the audio; track colours. */
function runFrames(api, n, joyAt, track) {
  const core = api.core, audio = createHash("sha256");
  let maxColours = 0;
  for (let i = 0; i < n; i++) {
    core.joy(joyAt(i));
    core.run_frame();
    const ptr = core.audio_ptr(), len = core.audio_len();
    if (len) audio.update(Buffer.from(
      new Uint8Array(core.memory.buffer).slice(ptr, ptr + len * 2)));
    if (track) maxColours = Math.max(maxColours, colourCount(api.fbToRgba().rgba));
  }
  core.joy(0);
  return { audio: audio.digest("hex"), maxColours,
           snap: sha(api.snapshotBytes()), fb: sha(Buffer.from(api.fbToRgba().rgba)) };
}
function assertSameRun(a, b, label) {
  /* Audio and picture must match frame for frame. Snapshot bytes are
     not compared: they are not canonical across restore paths (the
     same machine state serialises differently after a restore), so
     their hashes are only reported. */
  for (const k of ["audio", "fb"])
    assert(a[k] === b[k], `${label}: ${k} hash differs\n  ${a[k]}\n  ${b[k]}`);
  log(`  ${label}: audio and framebuffer hashes match ` +
      `(audio ${a.audio.slice(0, 16)}…, fb ${a.fb.slice(0, 16)}…; ` +
      `snapshot bytes ${a.snap === b.snap ? "identical" : "differ, non-canonical"})`);
}

const original = readFileSync(input);
log(`input ${input}: ${original.length} bytes, sha256 ${sha(original)}`);
log(`saved files will be written to ${outDir}`);

/* ---- play from the finished file, then save ---- */
const first = loadPage(original);
await first.api.loadCore();
const startJoy = i => i >= 200 && i < 215 ? 0x20
  : i >= 400 && i < 600 ? 0x04
  : i >= 600 && i < 800 ? 0x08 | 0x20
  : i >= 800 ? 0x01 : 0;
const played = runFrames(first.api, 900, startJoy, true);
log(`played 900 frames (button A at 200, steered): ` +
    `max ${played.maxColours} colours in any frame`);
assert(played.maxColours <= 256, "gameplay exceeded 256 colours");

const picture1 = first.api.fbToRgba();
const built1 = await first.api.buildXlsx();
assert(!built1.quantized, "file1 was quantized unexpectedly");
const file1 = join(outDir, "file1.xlsx");
writeFileSync(file1, built1.bytes);
log(`file1: ${built1.bytes.length} bytes, sha256 ${sha(built1.bytes)}, ` +
    `${built1.colours} colours, compression ${built1.compression}, pad ${built1.pad}`);
checkCells(Buffer.from(built1.bytes), picture1.rgba, "file1");
{
  const before = new Map(first.entries.map(e => [e.name, e.data]));
  const after = readZip(Buffer.from(built1.bytes));
  assert(after.map(e => e.name).join() === first.entries.map(e => e.name).join(),
         "file1 entry order differs from the builder's");
  for (const name of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml",
                      "xl/_rels/workbook.xml.rels"]) {
    const e = after.find(x => x.name === name);
    assert(e.data.equals(before.get(name)), "file1 " + name + " differs from builder's");
  }
  log("  file1: entry order and unchanged parts byte-identical to the builder's");
  checkHelp(first.entries, "題名の画面です。", "the title picture, painted", "deeper.xlsx");
  checkHelp(after, "ゲームの画面です。", "the screen of the game, painted", "file1");
}
verifySubprocess(file1, "file1", true);

/* ---- the Blob download path, at the same moment ---- */
{
  let blobUrl = null, blob = null, anchor = null, clicked = false;
  first.sandbox.URL = {
    createObjectURL(b) { blob = b; blobUrl = "blob:stub"; return blobUrl; },
    revokeObjectURL() {} };
  first.sandbox.document.createElement = tag => {
    assert(tag === "a", "download created a <" + tag + ">");
    anchor = { href: "", download: "", click() { clicked = true; }, remove() {} };
    return anchor; };
  first.sandbox.document.body.append = () => {};
  const saved = await first.api.saveAndGoHome();
  assert(/^deeper-\d{8}-\d{6}\.xlsx$/.test(saved.filename),
         "bad save filename " + saved.filename);
  assert(clicked && anchor.download === saved.filename && anchor.href === blobUrl,
         "anchor download was not clicked with the filename");
  const blobBytes = Buffer.from(await blob.arrayBuffer());
  log(`  download: ${saved.filename}, ${blobBytes.length} bytes via Blob + anchor click`);
  if (blobBytes.equals(Buffer.from(built1.bytes)))
    log("  download: bytes identical to file1 (already verified above)");
  else {
    const p = join(outDir, "file1-download.xlsx");
    writeFileSync(p, blobBytes);
    verifySubprocess(p, "file1-download", false);
  }
}

/* ---- continuation from file1 matches the uninterrupted run ---- */
const contJoy = i => i < 200 ? 0x04 : i < 400 ? 0x08 | 0x20 : 0x01 | 0x40;
const uninterrupted = runFrames(first.api, 600, contJoy, true);
const second = loadPage(readFileSync(file1));
await second.api.loadCore();
const continued = runFrames(second.api, 600, contJoy, true);
assertSameRun(uninterrupted, continued, "file1 continuation (600 frames)");

/* ---- save again from file1 -> file2, verify everything again ---- */
const picture2 = second.api.fbToRgba();
const built2 = await second.api.buildXlsx();
assert(!built2.quantized, "file2 was quantized unexpectedly");
const file2 = join(outDir, "file2.xlsx");
writeFileSync(file2, built2.bytes);
log(`file2: ${built2.bytes.length} bytes, sha256 ${sha(built2.bytes)}, ` +
    `${built2.colours} colours, compression ${built2.compression}, pad ${built2.pad}`);
checkCells(Buffer.from(built2.bytes), picture2.rgba, "file2");
checkHelp(readZip(Buffer.from(built2.bytes)), "ゲームの画面です。", "the screen of the game, painted", "file2");
verifySubprocess(file2, "file2", true);

const cont2Joy = i => i < 200 ? 0x08 : i < 400 ? 0x02 | 0x20 : 0x04 | 0x40;
const uninterrupted2 = runFrames(second.api, 600, cont2Joy, true);
const third = loadPage(readFileSync(file2));
await third.api.loadCore();
const continued2 = runFrames(third.api, 600, cont2Joy, true);
assertSameRun(uninterrupted2, continued2, "file2 continuation (600 frames)");

/* ---- a key that is held while saving ---- */
{
  const page = loadPage(original);
  await page.api.loadCore();
  runFrames(page.api, 900, startJoy, false);
  const core = page.api.core;
  core.joy(0x04); core.key(0x3B, 1);
  for (let i = 0; i < 20; i++) core.run_frame();
  const held = page.api.snapshotBytes();
  core.joy(0); core.key(0x3B, 0); /* what letGo() in the page does before it saves */
  const free = page.api.snapshotBytes();
  const after = async state => {
    const other = loadPage(original);
    await other.api.loadCore();
    const c = other.api.core, p = c.alloc(state.length);
    new Uint8Array(c.memory.buffer).set(state, p);
    c.restore(p, state.length);
    for (let i = 0; i < 120; i++) c.run_frame();
    return sha(Buffer.from(other.api.fbToRgba().rgba));
  };
  for (let i = 0; i < 120; i++) core.run_frame();
  const wanted = sha(Buffer.from(page.api.fbToRgba().rgba));
  assert(await after(free) === wanted, "saved after letting go: goes another way");
  assert(await after(held) !== wanted, "a held key made no difference: this test tests nothing");
  assert(first.script.indexOf("letGo();") > 0 &&
         first.script.indexOf("letGo();") < first.script.indexOf("await saveAndGoHome()"),
         "the page does not let go of the keys before it saves");
  log("held key: the page lets go before saving; without that the saved machine would go on with it");
}

/* ---- fallback: no CompressionStream, bundled deflate ---- */
{
  const fb = loadPage(original, { noCompressionStream: true });
  await fb.api.loadCore();
  runFrames(fb.api, 900, startJoy, false);
  const pic = fb.api.fbToRgba();
  const built = await fb.api.buildXlsx();
  assert(built.compression.startsWith("fixed"),
         "fallback used " + built.compression);
  const p = join(outDir, "file-fallback.xlsx");
  writeFileSync(p, built.bytes);
  log(`fallback file: ${built.bytes.length} bytes, sha256 ${sha(built.bytes)}, ` +
      `compression ${built.compression}, pad ${built.pad}`);
  checkCells(Buffer.from(built.bytes), pic.rgba, "fallback file");
  verifySubprocess(p, "fallback file", false);
}

/* ---- quantization unit check (synthetic, >256 colours) ---- */
{
  const rgba = new Uint8ClampedArray(256 * 256 * 4);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const i = (y * 256 + x) * 4;
    rgba[i] = x; rgba[i + 1] = y; rgba[i + 2] = (x * 7 + y * 13) & 255; rgba[i + 3] = 255;
  }
  const a = first.api.paletteFor(rgba, 256, 256);
  const b = first.api.paletteFor(rgba, 256, 256);
  assert(a.originalColours > 256 && a.quantized, "synthetic picture not >256 colours");
  assert(a.palette.length <= 256, "quantized palette has " + a.palette.length);
  assert(JSON.stringify(a.palette) === JSON.stringify(b.palette) &&
         Buffer.from(a.pixelIndex.buffer).equals(Buffer.from(b.pixelIndex.buffer)),
         "quantization is not deterministic");
  log(`quantize: ${a.originalColours} colours -> ${a.palette.length}, deterministic`);
}

const maxColours = Math.max(played.maxColours, uninterrupted.maxColours,
                            continued.maxColours, uninterrupted2.maxColours,
                            continued2.maxColours);
log(`max colours in any tracked gameplay frame: ${maxColours} (exact, no quantization)`);
log("OK");
