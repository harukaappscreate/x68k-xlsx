#!/usr/bin/env node
/* Verify deeper.xlsx using only what is inside that file:
     - ZIP structure: page.html first and stored, size+CRC in local headers
       (no data descriptors), every entry CRC matches, central directory
       agrees, walk ends at EOF
     - no "<" / "&" in the bytes before page.html; page starts with
       <meta charset=utf-8>, ends with an unterminated comment, and the
       whole tail contains no "-->" / "--!>"
     - no outside reference; CSP is put into document.head by the script
     - sheet1 has 256x256 filled cells whose colours are exactly the
       framebuffer of the embedded snapshot (dot for dot)
     - embedded wasm/bios/cgrom/disk hashes (compare with x68k-png)
     - title runs; button A starts the game (diverges from no-input);
       Left and Right then steer differently
   Usage: node tools/verify_embedded.mjs [deeper.xlsx] [--json]
   Exit 0 only if every check passes. */
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";

const path = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "deeper.xlsx";
const asJson = process.argv.includes("--json");
const buf = readFileSync(path);
const sha = b => createHash("sha256").update(b).digest("hex");
const checks = {};
const fail = m => { console.log(JSON.stringify({ file: path, bytes: buf.length,
  sha256: sha(buf), checks, error: m }, null, 1)); process.exit(1); };

/* ---- ZIP walk ---- */
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0; });
const crc32 = b => { let c = 0xffffffff;
  for (const v of b) c = CRC_TABLE[(c ^ v) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0; };

const entries = [];
for (let pos = 0; pos < buf.length;) {
  const sig = buf.readUInt32LE(pos);
  if (sig === 0x02014b50) { /* central directory starts */
    let cd = pos, count = 0;
    while (cd < buf.length && buf.readUInt32LE(cd) === 0x02014b50) {
      const nameLen = buf.readUInt16LE(cd + 28), extraLen = buf.readUInt16LE(cd + 30),
            commentLen = buf.readUInt16LE(cd + 32);
      const name = buf.toString("utf8", cd + 46, cd + 46 + nameLen);
      const e = entries[count];
      if (!e || e.name !== name) fail("central directory name mismatch " + name);
      if (buf.readUInt32LE(cd + 16) !== e.crc ||
          buf.readUInt32LE(cd + 20) !== e.compLen ||
          buf.readUInt32LE(cd + 24) !== e.rawLen ||
          buf.readUInt32LE(cd + 42) !== e.offset ||
          buf.readUInt16LE(cd + 10) !== e.method)
        fail("central directory disagrees for " + name);
      count++; cd += 46 + nameLen + extraLen + commentLen;
    }
    if (count !== entries.length) fail("central directory count");
    if (buf.readUInt32LE(cd) !== 0x06054b50) fail("no end-of-central-directory");
    if (buf.readUInt16LE(cd + 8) !== entries.length ||
        buf.readUInt16LE(cd + 10) !== entries.length) fail("EOCD count");
    if (buf.readUInt32LE(cd + 12) !== cd - pos) fail("EOCD cd size");
    if (buf.readUInt32LE(cd + 16) !== pos) fail("EOCD cd offset");
    if (cd + 22 + buf.readUInt16LE(cd + 20) !== buf.length) fail("walk does not end at EOF");
    checks.zip = `${entries.length} entries, CRCs ok, central directory agrees, ends at EOF`;
    break;
  }
  if (sig !== 0x04034b50) fail("bad local header signature at " + pos);
  const flags = buf.readUInt16LE(pos + 6), method = buf.readUInt16LE(pos + 8);
  const crc = buf.readUInt32LE(pos + 14), compLen = buf.readUInt32LE(pos + 18),
        rawLen = buf.readUInt32LE(pos + 22);
  const nameLen = buf.readUInt16LE(pos + 26), extraLen = buf.readUInt16LE(pos + 28);
  const name = buf.toString("utf8", pos + 30, pos + 30 + nameLen);
  if (flags & 0x08) fail(name + ": data descriptor flag set");
  const comp = buf.subarray(pos + 30 + nameLen + extraLen,
                            pos + 30 + nameLen + extraLen + compLen);
  const data = method === 0 ? Buffer.from(comp)
             : method === 8 ? inflateRawSync(comp) : fail(name + ": method " + method);
  if (data.length !== rawLen) fail(name + ": raw length");
  if (crc32(data) !== crc) fail(name + ": CRC");
  entries.push({ name, method, crc, compLen, rawLen, offset: pos, data });
  pos += 30 + nameLen + extraLen + compLen;
  if (pos > buf.length) fail("entry overruns file");
}
const names = entries.map(e => e.name);
if (names[0] !== "page.html" || entries[0].method !== 0)
  fail("first entry is not stored page.html: " + names.join(","));
checks.entries = names.join(", ");
const prefix = buf.subarray(0, 30 + "page.html".length);
if (prefix.includes(0x3c) || prefix.includes(0x26))
  fail("prefix bytes contain < or &");
checks.prefix = `${prefix.length} bytes before page.html, no < and no &`;

const page = entries[0].data.toString("utf8");
if (!page.startsWith("<meta charset=utf-8>")) fail("page does not start with charset");
if (!page.endsWith("<!--\n")) fail("page does not end with unterminated comment");
const commentAt = prefix.length + entries[0].data.length - 5;
const tail = buf.subarray(commentAt + 4);
if (tail.includes(Buffer.from("-->")) || tail.includes(Buffer.from("--!>")))
  fail("comment terminator in tail");
checks.comment = `no --> or --!> in the ${tail.length}-byte tail`;
/* The save code carries the spreadsheet XML namespace names as strings;
   those are identifiers, never fetched (and connect-src is 'none').
   Remove exactly that namespace base, then any remaining address or
   network call is an outside reference. */
const pageNoNs = page.split("http://schemas.openxmlformats.org").join("");
if (/https?:\/\/|fetch\s*\(|WebSocket|XMLHttpRequest/.test(pageNoNs))
  fail("outside reference in page");
if (page.includes('<meta http-equiv="Content-Security-Policy"'))
  fail("CSP meta element in body (ignored by browsers)");
if (!page.includes("document.head.append(rule)") || !page.includes("connect-src 'none'"))
  fail("script does not put CSP with connect-src none into the head");
checks.page = "no outside address/reference; CSP put into the head by the script";
for (const needle of ["e.metaKey || e.ctrlKey || e.altKey",
                      "requestAnimationFrame(pollLoop)",
                      "grid.classList.add(\"off\")",
                      "e.currentTarget.blur()"])
  if (!page.includes(needle)) fail("page is missing: " + needle);
for (const needle of ['e.code === "Tab"', "if (!playing && !JOYMAP[e.code]) return;"])
  if (!page.includes(needle)) fail("page is missing: " + needle);
checks.inputGuards = "modifier shortcuts and Tab pass through, only the keys of the game start it, gamepad polled always, " +
  "grid fades on Work late, buttons blur after click (checked by reading the page)";
if (!page.includes('<button id="btnSave" type="button">保存して退勤 / Save and go home</button>'))
  fail("Save and go home button missing or disabled");
for (const needle of ["buildXlsx", "saveAndGoHome", "HEAD_HTML", "createObjectURL"])
  if (!page.includes(needle)) fail("page is missing save code: " + needle);
checks.save = "Save and go home button enabled; save builder present " +
  "(behaviour checked by tools/test_save.mjs)";

const ct = entries.find(e => e.name === "[Content_Types].xml")?.data.toString("utf8") ?? "";
if (!ct.includes('Extension="html"') || !ct.includes('ContentType="text/html"'))
  fail("[Content_Types].xml has no html type");
checks.contentTypes = "html declared as text/html";

/* The words: a saved sheet does not begin at the title */
for (const needle of ["↺ この表の最初に戻る / Back to where this sheet starts", "この表の最初に戻りました。",
                      "お疲れさまでした。", "Good work today. "])
  if (!page.includes(needle)) fail("page does not say: " + needle);
if (/題名(の絵)?に戻/.test(page) || /Back to the title/.test(page)) fail("page speaks of going back to the title");
const help = entries.find(e => e.name === "xl/worksheets/sheet2.xml")?.data.toString("utf8") ?? "";
if (help.includes("題名の画面です。") === help.includes("ゲームの画面です。"))
  fail("second sheet says neither, or both, of title and game");
checks.words = "button and message lead back to where this sheet starts; second sheet: " +
  (help.includes("題名の画面です。") ? "the title" : "the screen of the game");

/* ---- extract payloads ---- */
const s0 = page.indexOf("<script>") + 8, s1 = page.lastIndexOf("</scr" + "ipt>");
if (s0 < 8 || s1 <= s0) fail("no script in page");
const script = page.slice(s0, s1);
const sandbox = { console, TextEncoder, TextDecoder, Blob, URL, setTimeout,
  DecompressionStream, CompressionStream,
  document: { currentScript: { textContent: script },
              createElement: () => ({}),
              head: { appended: [], append(el) { this.appended.push(el); } },
              getElementById: () => null, body: { childNodes: [] } } };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(script, sandbox);
const api = sandbox.__x68xlsx;
if (!api) fail("page script did not expose its test API");
const appended = sandbox.document.head.appended;
if (appended.length !== 1 || appended[0].httpEquiv !== "Content-Security-Policy" ||
    !String(appended[0].content).includes("connect-src 'none'"))
  fail("running the script did not append exactly one CSP meta to head");
checks.cspRun = "script run in Node appends one CSP meta (connect-src 'none') to document.head";

const parts = api.parseContainer(api.inflateZlib(api.b85decode(api.STATIC_B85)));
const state = api.STATE_B85 ? api.inflateZlib(api.b85decode(api.STATE_B85)) : new Uint8Array(0);
if (!state.length) fail("no embedded snapshot");
const embedded = {};
for (const n of ["wasm", "bios", "cgrom", "disk"])
  embedded[n] = { bytes: parts[n].length, sha256: sha(parts[n]) };
embedded.state = { bytes: state.length, sha256: sha(state) };

async function boot(stateBytes) {
  const { instance } = await WebAssembly.instantiate(parts.wasm, {});
  const core = api.adaptCore(instance.exports);
  const pass = d => { const p = core.alloc(Math.max(1, d.length));
    new Uint8Array(core.memory.buffer).set(d, p); return [p, d.length]; };
  const args = [];
  for (const n of ["bios", "cgrom", "disk"]) args.push(...pass(parts[n]));
  args.push(...pass(stateBytes));
  core.init(...args);
  return core;
}
const fbOf = core => {
  const w = core.fb_w(), h = core.fb_h();
  if (core.fbFormat !== "rgb565")
    return Buffer.from(new Uint8Array(core.memory.buffer).slice(core.fb_ptr(), core.fb_ptr() + w * h * 4));
  const src = new Uint16Array(core.memory.buffer, core.fb_ptr(), w * h);
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = src[i], r = (v >> 11) & 31, g = (v >> 5) & 63, b = v & 31;
    rgba[i*4] = (r << 3) | (r >> 2); rgba[i*4+1] = (g << 2) | (g >> 4);
    rgba[i*4+2] = (b << 3) | (b >> 2); rgba[i*4+3] = 255; }
  return rgba;
};
const snapOf = core => { const p = core.snapshot_ptr();
  return Buffer.from(new Uint8Array(core.memory.buffer).slice(p, p + core.snapshot_len())); };

/* ---- sheet cells == title picture ---- */
const styles = entries.find(e => e.name === "xl/styles.xml").data.toString("utf8");
const fills = [...styles.matchAll(/<fill>(.*?)<\/fill>/g)].map(m => {
  const c = m[1].match(/<fgColor rgb="FF([0-9A-Fa-f]{6})"/);
  return c ? c[1].toUpperCase() : null; });
const xfsBlock = styles.match(/<cellXfs[^>]*>(.*?)<\/cellXfs>/s)[1];
const xfFill = [...xfsBlock.matchAll(/<xf [^>]*fillId="(\d+)"/g)].map(m => Number(m[1]));
const sheet = entries.find(e => e.name === "xl/worksheets/sheet1.xml").data.toString("utf8");
if (!sheet.includes('zoomScale="25"')) fail("sheet1 zoom is not 25");
const cellStyles = [...sheet.matchAll(/<c r="[A-Z]+\d+" s="(\d+)"\/>/g)].map(m => Number(m[1]));
if (cellStyles.length !== 256 * 256) fail(`sheet1 has ${cellStyles.length} filled cells`);
const colours = new Set(cellStyles.map(s => fills[xfFill[s]]));
if (colours.has(null) || colours.size > 256) fail("bad fill colours");
checks.sheet = `256x256 = 65,536 filled cells, ${colours.size} colours, zoom 25%`;

const core0 = await boot(state);
if (core0.fb_w() !== 256 || core0.fb_h() !== 256) fail("framebuffer is not 256x256");
const fb = fbOf(core0);
for (let i = 0; i < 256 * 256; i++) {
  const want = [fb[i*4], fb[i*4+1], fb[i*4+2]]
    .map(v => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  const got = fills[xfFill[cellStyles[i]]];
  if (got !== want) fail(`cell ${i} colour ${got} != picture ${want}`);
}
checks.picture = "every cell colour equals the embedded title picture, dot for dot";
if (!snapOf(core0).equals(Buffer.from(state)))
  fail("snapshot right after init != embedded snapshot");
checks.snapshotIdentity = "snapshot right after init is byte-identical to the embedded one";

/* ---- title runs, button starts, arrows steer ---- */
async function run(n, joyAt) {
  const core = await boot(state);
  const step = core.x68k_run_vsync_frame ?? core.run_frame;
  for (let i = 0; i < n; i++) { core.joy(joyAt ? joyAt(i) : 0); step(); }
  core.joy(0);
  return { fb: sha(fbOf(core)), snap: sha(snapOf(core)) };
}
const idle = await run(600, null);
const started = await run(600, i => (i >= 30 && i < 45) ? 0x20 : 0);
if (idle.snap === started.snap) fail("button A at the title did not start the game");
const left = await run(900, i => i >= 30 && i < 45 ? 0x20 : i >= 300 ? 0x04 : 0);
const right = await run(900, i => i >= 30 && i < 45 ? 0x20 : i >= 300 ? 0x08 : 0);
const straight = await run(900, i => (i >= 30 && i < 45) ? 0x20 : 0);
if (new Set([left.snap, right.snap, straight.snap]).size !== 3)
  fail("Left / Right / no-input did not diverge");
checks.play = "600 frames idle vs button A diverge (game starts); " +
  "900 frames Left / Right / no-input all end in different states";

const out = { file: path, bytes: buf.length, sha256: sha(buf), checks, embedded };
if (asJson) console.log(JSON.stringify(out, null, 1));
else {
  console.log(`${path}: ${buf.length} bytes, SHA-256 ${sha(buf)}`);
  for (const [k, v] of Object.entries(checks)) console.log(`  ${k}: ${v}`);
  for (const [k, v] of Object.entries(embedded)) console.log(`  ${k}: ${v.bytes} bytes ${v.sha256}`);
}
