"use strict";
/* Page script for the XLSX/HTML polyglot. This exact script text is embedded
   in the first (stored) ZIP entry, page.html, of deeper.xlsx. No fetch, no
   network: everything is in the strings below. */
const STATIC_B85 = "__STATIC_B85__"; /* zlib(container: wasm+bios+cgrom+disk), base85 */
const STATE_B85 = "__STATE_B85__";   /* zlib(snapshot), base85; "" = cold boot */
/* A copy of the page markup in front of this script (tools/head.html),
   embedded by the builder so that saving can rebuild the whole page.
   The script text itself is read back from the running page: */
const HEAD_HTML = __HEAD_HTML__;
const SELF_TEXT = (typeof document !== "undefined" && document.currentScript)
  ? document.currentScript.textContent : "";

/* No connections: a browser takes this rule only from the head of a page. The ZIP header bytes in
   front of the page are text, so that everything written in the page is already in its body, where
   the rule would be ignored. The script puts it into the head, before it does anything else. */
if (typeof document !== "undefined" && document.head) {
  const rule = document.createElement("meta");
  rule.httpEquiv = "Content-Security-Policy";
  rule.content = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; " +
    "img-src data: blob:; media-src blob:; connect-src 'none'; form-action 'none'";
  document.head.append(rule);
}

const VOLUME = __VOLUME__;    /* whole-number factor, as in x68k-mp3 */
const FPS = 60;               /* initial pacing guess; corrected from audio length */
const AUDIO_RATE = 44100;     /* fallback if the core has no audio_rate() export */

/* ---------- base85 over HTML-safe printable ASCII ----------
   Alphabet: printable ASCII except  " ' < > \  (so it can sit in a JS string
   in an HTML script element with no escaping and can never form a tag or a
   comment opener). 4 bytes -> 5 chars (+25%, vs base64's +33%). */
const B85 = (() => { let s = "";
  for (let c = 33; c < 127 && s.length < 85; c++)
    if (c !== 34 && c !== 39 && c !== 60 && c !== 62 && c !== 92)
      s += String.fromCharCode(c);
  return s; })();
const B85_REV = (() => { const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < 85; i++) t[B85.charCodeAt(i)] = i; return t; })();

function b85encode(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 4) {
    const n = Math.min(4, bytes.length - i);
    let v = 0;
    for (let j = 0; j < 4; j++) v = v * 256 + (j < n ? bytes[i + j] : 0);
    const chars = new Array(5);
    for (let j = 4; j >= 0; j--) { chars[j] = B85[v % 85]; v = Math.floor(v / 85); }
    out += chars.slice(0, n + 1).join("");
  }
  return out;
}
function b85decode(str) {
  const out = [];
  for (let i = 0; i < str.length; i += 5) {
    const n = Math.min(5, str.length - i);
    let v = 0;
    for (let j = 0; j < 5; j++)
      v = v * 85 + (j < n ? B85_REV[str.charCodeAt(i + j)] : 84);
    const b = [Math.floor(v / 16777216) % 256, Math.floor(v / 65536) % 256,
               Math.floor(v / 256) % 256, v % 256];
    for (let j = 0; j < n - 1; j++) out.push(b[j]);
  }
  return new Uint8Array(out);
}

/* ---------- inflate (RFC 1951), fallback for DecompressionStream ----------
   DecompressionStream('deflate') is Baseline since 2023 (Chrome/Edge 80+,
   Firefox 113+, Safari 16.4+), but older browsers and some file:// setups
   may lack it, so a self-written inflate is bundled and used on any failure.
   It only has to handle zlib streams we produced ourselves. */
const LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];

function inflateRaw(data, start) {
  let pos = start, bitBuf = 0, bitCnt = 0;
  const out = [];
  function bits(n) {
    while (bitCnt < n) { bitBuf |= data[pos++] << bitCnt; bitCnt += 8; }
    const v = bitBuf & ((1 << n) - 1); bitBuf >>= n; bitCnt -= n; return v;
  }
  function huffman(lengths) { /* canonical code: counts + symbols by code order */
    const counts = new Array(16).fill(0);
    for (const l of lengths) if (l) counts[l]++;
    const offs = new Array(16).fill(0);
    for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
    const symbols = new Array(lengths.length);
    for (let s = 0; s < lengths.length; s++)
      if (lengths[s]) symbols[offs[lengths[s]]++] = s;
    return { counts, symbols };
  }
  function decode(h) {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const count = h.counts[len];
      if (code - first < count) return h.symbols[index + (code - first)];
      index += count; first = (first + count) << 1; code <<= 1;
    }
    throw new Error("inflate: bad code");
  }
  for (;;) {
    const last = bits(1), type = bits(2);
    if (type === 0) { /* stored */
      bitBuf = 0; bitCnt = 0;
      const len = data[pos] | (data[pos + 1] << 8); pos += 4; /* skip LEN+NLEN */
      for (let i = 0; i < len; i++) out.push(data[pos++]);
    } else {
      let lit, dist;
      if (type === 1) { /* fixed */
        const ll = new Array(288), dd = new Array(32).fill(5);
        for (let i = 0; i < 288; i++) ll[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
        lit = huffman(ll); dist = huffman(dd);
      } else if (type === 2) { /* dynamic */
        const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
        const order = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
        const cl = new Array(19).fill(0);
        for (let i = 0; i < hclen; i++) cl[order[i]] = bits(3);
        const ch = huffman(cl);
        const lengths = new Array(hlit + hdist).fill(0);
        for (let i = 0; i < lengths.length;) {
          const sym = decode(ch);
          if (sym < 16) lengths[i++] = sym;
          else if (sym === 16) { const r = 3 + bits(2), v = lengths[i - 1];
            for (let j = 0; j < r; j++) lengths[i++] = v; }
          else if (sym === 17) { const r = 3 + bits(3); i += r; }
          else { const r = 11 + bits(7); i += r; }
        }
        lit = huffman(lengths.slice(0, hlit));
        dist = huffman(lengths.slice(hlit));
      } else throw new Error("inflate: bad block type");
      for (;;) {
        const sym = decode(lit);
        if (sym < 256) out.push(sym);
        else if (sym === 256) break;
        else {
          const li = sym - 257;
          const len = LEN_BASE[li] + bits(LEN_EXTRA[li]);
          const dsym = decode(dist);
          const d = DIST_BASE[dsym] + bits(DIST_EXTRA[dsym]);
          let from = out.length - d;
          for (let i = 0; i < len; i++) out.push(out[from++]);
        }
      }
    }
    if (last) break;
  }
  return new Uint8Array(out);
}
function inflateZlib(data) { /* zlib wrapper: 2-byte header, adler32 trailer */
  if (data.length < 2 || ((data[0] << 8) + data[1]) % 31 !== 0)
    throw new Error("not a zlib stream");
  if (data[1] & 0x20) throw new Error("zlib preset dictionary not supported");
  return inflateRaw(data, 2);
}
function zlibStored(data) { /* valid zlib stream with stored blocks (no compression) */
  const parts = [new Uint8Array([0x78, 0x01])];
  let off = 0;
  do {
    const n = Math.min(65535, data.length - off);
    const head = new Uint8Array(5);
    head[0] = (off + n >= data.length) ? 1 : 0;
    head[1] = n & 255; head[2] = n >> 8;
    head[3] = (~n) & 255; head[4] = (~n >> 8) & 255;
    parts.push(head, data.subarray(off, off + n));
    off += n;
  } while (off < data.length);
  let a = 1, b = 0;
  for (let i = 0; i < data.length; i++) { a = (a + data[i]) % 65521; b = (b + a) % 65521; }
  const adler = (b << 16) | a;
  parts.push(new Uint8Array([(adler >>> 24) & 255, (adler >>> 16) & 255,
                             (adler >>> 8) & 255, adler & 255]));
  return concatBytes(parts);
}
function concatBytes(parts) {
  let total = 0; for (const p of parts) total += p.length;
  const out = new Uint8Array(total); let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
async function pipeThrough(transform, bytes) {
  const writer = transform.writable.getWriter();
  writer.write(bytes); writer.close();
  const reader = transform.readable.getReader();
  const chunks = [];
  for (;;) { const { done, value } = await reader.read();
    if (done) break; chunks.push(value); }
  return concatBytes(chunks);
}
async function unzlib(bytes) {
  if (typeof DecompressionStream !== "undefined") {
    try { return await pipeThrough(new DecompressionStream("deflate"), bytes); }
    catch (e) { /* fall through to bundled inflate */ }
  }
  return inflateZlib(bytes);
}
/* Self-written deflate (fixed Huffman, greedy LZ77) for browsers without
   CompressionStream, so payloads are not stored uncompressed.
   Only used as a fallback; native compression is preferred when present. */
function deflateFixed(data, maxTries) { /* maxTries: LZ chain length (default 8);
   other values give different, equally valid streams, which the save code
   uses to re-roll the ZIP tail bytes when it must avoid a comment end. */
  if (!maxTries) maxTries = 8;
  const out = [];
  let bitBuf = 0, bitCnt = 0;
  function bits(value, n) { /* LSB-first fields */
    bitBuf |= value << bitCnt; bitCnt += n;
    while (bitCnt >= 8) { out.push(bitBuf & 255); bitBuf >>= 8; bitCnt -= 8; }
  }
  function huff(code, n) { /* Huffman codes are written MSB-first */
    let rev = 0;
    for (let i = 0; i < n; i++) rev = (rev << 1) | ((code >> i) & 1);
    bits(rev, n);
  }
  function lit(sym) {
    if (sym < 144) huff(0x30 + sym, 8);
    else if (sym < 256) huff(0x190 + sym - 144, 9);
    else if (sym < 280) huff(sym - 256, 7);
    else huff(0xC0 + sym - 280, 8);
  }
  bits(1, 1); bits(1, 2); /* final block, fixed Huffman */
  const head = new Int32Array(1 << 15).fill(-1);
  const prev = new Int32Array(data.length).fill(-1);
  const hash = i => ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & 32767;
  let i = 0;
  while (i < data.length) {
    let bestLen = 0, bestDist = 0;
    if (i + 2 < data.length) {
      let cand = head[hash(i)];
      for (let tries = 0; cand >= 0 && i - cand <= 32768 && tries < maxTries; tries++) {
        let len = 0;
        while (len < 258 && i + len < data.length &&
               data[cand + len] === data[i + len]) len++;
        if (len > bestLen) { bestLen = len; bestDist = i - cand; if (len >= 258) break; }
        cand = prev[cand];
      }
    }
    if (bestLen >= 3) {
      let li = LEN_BASE.length - 1;
      while (LEN_BASE[li] > bestLen) li--;
      lit(257 + li);
      if (LEN_EXTRA[li]) bits(bestLen - LEN_BASE[li], LEN_EXTRA[li]);
      let di = DIST_BASE.length - 1;
      while (DIST_BASE[di] > bestDist) di--;
      huff(di, 5);
      if (DIST_EXTRA[di]) bits(bestDist - DIST_BASE[di], DIST_EXTRA[di]);
      for (let j = 0; j < bestLen; j++) {
        if (i + j + 2 < data.length) {
          const h = hash(i + j); prev[i + j] = head[h]; head[h] = i + j;
        }
      }
      i += bestLen;
    } else {
      lit(data[i]);
      if (i + 2 < data.length) { const h = hash(i); prev[i] = head[h]; head[h] = i; }
      i++;
    }
  }
  lit(256);
  if (bitCnt > 0) out.push(bitBuf & 255);
  return new Uint8Array(out);
}
function zlibDeflateFixed(data) {
  const body = deflateFixed(data);
  let a = 1, b = 0;
  for (let i = 0; i < data.length; i++) { a = (a + data[i]) % 65521; b = (b + a) % 65521; }
  const adler = (b << 16) | a;
  return concatBytes([new Uint8Array([0x78, 0x9C]), body,
    new Uint8Array([(adler >>> 24) & 255, (adler >>> 16) & 255,
                    (adler >>> 8) & 255, adler & 255])]);
}
async function zlibCompress(bytes) {
  if (typeof CompressionStream !== "undefined") {
    try { return await pipeThrough(new CompressionStream("deflate"), bytes); }
    catch (e) { /* fall through to bundled deflate */ }
  }
  const fixed = zlibDeflateFixed(bytes);
  const stored = zlibStored(bytes);
  return fixed.length < stored.length ? fixed : stored;
}

/* ---------- static payload container ----------
   "X68P1" + u32le lengths of wasm, bios, cgrom, disk + the four blobs. */
function parseContainer(buf) {
  const magic = "X68P1";
  for (let i = 0; i < 5; i++)
    if (buf[i] !== magic.charCodeAt(i)) throw new Error("bad payload container");
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const names = ["wasm", "bios", "cgrom", "disk"], out = {};
  let off = 5 + 16;
  for (let i = 0; i < 4; i++) {
    const len = dv.getUint32(5 + i * 4, true);
    out[names[i]] = buf.subarray(off, off + len); off += len;
  }
  return out;
}

/* ---------- WASM core ---------- */
let core = null;          /* wasm exports */
let originalState = null; /* the moment that is painted on the first sheet */
let playing = false, soundOn = true;
let audioCtx = null, audioGain = null, audioNext = 0;
let reserve = 0.05; /* seconds of sound that are booked ahead */

function memU8() { return new Uint8Array(core.memory.buffer); }
function passBytes(bytes) { /* alloc + copy; returns [ptr, len] */
  const ptr = core.alloc(Math.max(1, bytes.length));
  memU8().set(bytes, ptr);
  return [ptr, bytes.length];
}
/* THE framebuffer conversion point. Two core flavours are supported:
   the plain exports (RGBA32) and the x68k_* exports (RGB565,
   little-endian u16 per pixel, as the native renderer produces). The canvas
   and the cells of a saved sheet both take this function's RGBA output. */
function fbToRgba() {
  const w = core.fb_w(), h = core.fb_h(), ptr = core.fb_ptr();
  const rgba = new Uint8ClampedArray(w * h * 4);
  if (core.fbFormat === "rgb565") {
    const src = new Uint16Array(core.memory.buffer, ptr, w * h);
    for (let i = 0; i < w * h; i++) {
      const v = src[i], r = (v >> 11) & 31, g = (v >> 5) & 63, b = v & 31;
      rgba[i * 4] = (r << 3) | (r >> 2);
      rgba[i * 4 + 1] = (g << 2) | (g >> 4);
      rgba[i * 4 + 2] = (b << 3) | (b >> 2);
      rgba[i * 4 + 3] = 255;
    }
  } else {
    rgba.set(memU8().subarray(ptr, ptr + w * h * 4));
  }
  return { w, h, rgba };
}
/* Adapt the x68k_* exports to the page's internal core shape. */
function adaptCore(x) {
  if (x.init) return x; /* plain-export flavour */
  if (!x.x68k_init) throw new Error("core exports neither init nor x68k_init");
  let snapLen = 0;
  const check = rc => { if (rc !== 0) throw new Error("core returned " + rc); };
  return {
    memory: x.memory, fbFormat: "rgb565",
    alloc: x.x68k_alloc, dealloc: x.x68k_free,
    init: (...a) => check(x.x68k_init(...a)),
    run_frame: () => x.x68k_run_frame(),
    fb_ptr: x.x68k_framebuffer, fb_w: x.x68k_width, fb_h: x.x68k_height,
    key: x.x68k_key, joy: x.x68k_joy,
    audio_ptr: x.x68k_audio_ptr, audio_len: x.x68k_audio_len,
    audio_rate: x.x68k_audio_rate,
    snapshot_ptr: () => { snapLen = x.x68k_snapshot(); return x.x68k_snapshot_ptr(); },
    snapshot_len: () => snapLen,
    restore: (p, l) => check(x.x68k_restore(p, l)),
  };
}
async function loadCore() {
  const parts = parseContainer(await unzlib(b85decode(STATIC_B85)));
  const state = STATE_B85 ? await unzlib(b85decode(STATE_B85)) : new Uint8Array(0);
  originalState = state;
  const { instance } = await WebAssembly.instantiate(parts.wasm, {});
  core = adaptCore(instance.exports);
  const args = [];
  for (const name of ["bios", "cgrom", "disk"]) args.push(...passBytes(parts[name]));
  args.push(...passBytes(state));
  core.init(...args); /* core must copy what it keeps; buffers freed below */
  for (let i = 0; i < args.length; i += 2) core.dealloc(args[i], Math.max(1, args[i + 1]));
  return core;
}
function snapshotBytes() {
  const ptr = core.snapshot_ptr(), len = core.snapshot_len();
  return memU8().slice(ptr, ptr + len);
}

/* ---------- save and go home ----------
   Build a brand-new .xlsx, in the page, with the same structure the
   builder (tools/make_xlsx.py) writes: page.html stored first, then the
   spreadsheet parts deflated. Sheet 1 paints the current picture cell by
   cell; the page inside carries a fresh STATE_B85 snapshot, so renaming
   the saved file to .html continues from this moment, and saving again
   from that file works the same way (HEAD_HTML and SELF_TEXT travel
   with it). The page ends with an unterminated comment opener, so the
   ZIP tail after it must contain no comment terminator; if one turns
   up, other compression choices re-roll those bytes. The page is padded
   with spaces so the CRC/size bytes of its ZIP local header (the bytes
   in front of the HTML) contain no "<" and no "&". */
const CRC_TABLE = (() => { const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0; }
  return t; })();
function crc32(bytes) { let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++)
    c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0; }
function containsSeq(bytes, seq, from) {
  outer: for (let i = from || 0; i + seq.length <= bytes.length; i++) {
    for (let j = 0; j < seq.length; j++) if (bytes[i + j] !== seq[j]) continue outer;
    return i;
  }
  return -1;
}
const COMMENT_END = [45, 45, 62], COMMENT_END_BANG = [45, 45, 33, 62];

function colName(n) { /* 1-based */
  let s = "";
  while (n) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26); }
  return s;
}
function xmlEscape(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
/* Palette for the picture. Exact while there are at most 256 colours
   (measured gameplay stays far below that: title 32, at most 87 seen
   over 6,000 steered frames). Above 256, a deterministic median cut
   (weighted by pixel count, fixed tie-breaking) reduces to 256 and
   each pixel takes its box's average colour; the sheet is then an
   approximation, which buildXlsx reports as quantized: true. */
function paletteFor(rgba, w, h) {
  const byKey = new Map();
  for (let i = 0; i < w * h; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    const key = (r << 16) | (g << 8) | b;
    const e = byKey.get(key);
    if (e) e.count++; else byKey.set(key, { r, g, b, count: 1 });
  }
  const originalColours = byKey.size;
  let palette, keyToIndex;
  if (originalColours <= 256) {
    palette = []; keyToIndex = new Map();
    for (const [key, e] of byKey) {
      keyToIndex.set(key, palette.length); palette.push([e.r, e.g, e.b]); }
  } else {
    const boxes = [[...byKey.entries()].map(([key, e]) => ({ key, ...e }))];
    const rangeOf = box => { const lo = [255, 255, 255], hi = [0, 0, 0];
      for (const e of box) { const v = [e.r, e.g, e.b];
        for (let c = 0; c < 3; c++) { if (v[c] < lo[c]) lo[c] = v[c];
          if (v[c] > hi[c]) hi[c] = v[c]; } }
      return hi.map((v, c) => v - lo[c]); };
    while (boxes.length < 256) {
      let pick = -1, pickRange = -1, pickCount = -1, pickRanges = null;
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].length < 2) continue;
        const ranges = rangeOf(boxes[i]);
        const range = Math.max(...ranges);
        const count = boxes[i].reduce((a, e) => a + e.count, 0);
        if (range > pickRange || (range === pickRange && count > pickCount)) {
          pick = i; pickRange = range; pickCount = count; pickRanges = ranges; }
      }
      if (pick < 0) break;
      const ch = pickRanges.indexOf(Math.max(...pickRanges));
      const chan = ["r", "g", "b"][ch];
      const box = boxes[pick].sort((a, b2) =>
        a[chan] - b2[chan] || a.r - b2.r || a.g - b2.g || a.b - b2.b);
      const total = box.reduce((a, e) => a + e.count, 0);
      let acc = 0, cut = 1;
      for (let i = 0; i < box.length - 1; i++) {
        acc += box[i].count; cut = i + 1;
        if (acc >= total / 2) break;
      }
      boxes.splice(pick, 1, box.slice(0, cut), box.slice(cut));
    }
    palette = []; keyToIndex = new Map();
    for (const box of boxes) {
      let n = 0, sr = 0, sg = 0, sb = 0;
      for (const e of box) { n += e.count; sr += e.r * e.count;
        sg += e.g * e.count; sb += e.b * e.count; }
      const rgb = [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)];
      let idx = palette.findIndex(p =>
        p[0] === rgb[0] && p[1] === rgb[1] && p[2] === rgb[2]);
      if (idx < 0) { idx = palette.length; palette.push(rgb); }
      for (const e of box) keyToIndex.set(e.key, idx);
    }
  }
  const pixelIndex = new Uint16Array(w * h);
  for (let i = 0; i < w * h; i++)
    pixelIndex[i] = keyToIndex.get(
      (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]);
  return { palette, pixelIndex, originalColours,
           quantized: originalColours > 256 };
}
function sheet1Xml(w, h, pixelIndex) {
  const cols = [];
  for (let x = 1; x <= w; x++) cols.push(colName(x));
  const rows = [];
  for (let y = 0; y < h; y++) {
    const cells = new Array(w);
    for (let x = 0; x < w; x++)
      cells[x] = `<c r="${cols[x]}${y + 1}" s="${pixelIndex[y * w + x] + 1}"/>`;
    rows.push(`<row r="${y + 1}" ht="9" customHeight="1">` + cells.join("") + "</row>");
  }
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<dimension ref="A1:${colName(w)}${h}"/>` +
    '<sheetViews><sheetView workbookViewId="0" zoomScale="25" showGridLines="0">' +
    '<selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="9" customHeight="1"/>' +
    `<cols><col min="1" max="${w}" width="1.7109375" customWidth="1"/></cols>` +
    '<sheetData>' + rows.join("") + '</sheetData></worksheet>';
}
/* The second sheet of a saved file. The one of deeper.xlsx itself is in
   tools/make_xlsx.py: that file begins at the title, a saved one does not. */
const HELP_LINES = [
 "DEEPER — 遊び方 / How to play",
 "",
 "1枚目のシートは、セルを1つずつ塗って描いたゲームの画面です。",
 "The first sheet is the screen of the game, painted cell by cell.",
 "",
 "このファイルの名前の終わりを .xlsx から .html に変えてブラウザで開き、",
 "「残業する」を押すと、絵のX68000が、この画面の続きから音付きで動きだします。",
 "Change the end of the name of this file from .xlsx to .html, open it in a browser,",
 "and press \"Work late\": the X68000 in the picture goes on from this screen, with sound.",
 "",
 "うまくいかない時：名前の終わりが .html になっているか見てください。",
 "「.」がないと、表のまま開きます。",
 "If it does not work, check that the name ends with .html (with the dot).",
 "",
 "操作：矢印キー／Z／X／スペース、ゲームパッド、タッチボタン。",
 "Keys: arrow keys / Z / X / Space, a gamepad, or the touch pad.",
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
];
function sheet2Xml() {
  const rows = HELP_LINES.map((line, i) => line
    ? `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is>` +
      `<t xml:space="preserve">${xmlEscape(line)}</t></is></c></row>`
    : `<row r="${i + 1}"/>`);
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0" zoomScale="100">' +
    '<selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    '<cols><col min="1" max="1" width="110" customWidth="1"/></cols>' +
    '<sheetData>' + rows.join("") + '</sheetData></worksheet>';
}
function stylesXml(palette) {
  const fills = ['<fill><patternFill patternType="none"/></fill>',
                 '<fill><patternFill patternType="gray125"/></fill>'];
  for (const [r, g, b] of palette) {
    const argb = "FF" + [r, g, b].map(v =>
      v.toString(16).padStart(2, "0")).join("").toUpperCase();
    fills.push('<fill><patternFill patternType="solid">' +
      `<fgColor rgb="${argb}"/><bgColor rgb="${argb}"/></patternFill></fill>`);
  }
  const border = '<border>' + ["left", "right", "top", "bottom"].map(s =>
    `<${s} style="hair"><color rgb="FF808080"/></${s}>`).join("") +
    '<diagonal/></border>';
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  for (let i = 0; i < palette.length; i++)
    xfs.push(`<xf numFmtId="0" fontId="0" fillId="${i + 2}" borderId="1" xfId="0" ` +
             'applyFill="1" applyBorder="1"/>');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
    `<fills count="${fills.length}">` + fills.join("") + '</fills>' +
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
    border + '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${xfs.length}">` + xfs.join("") + '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';
}
const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
 '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
 '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
 '<Default Extension="xml" ContentType="application/xml"/>' +
 '<Default Extension="html" ContentType="text/html"/>' +
 '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
 '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
 '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
 '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
 '</Types>';
const RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
 '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
 '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
 '</Relationships>';
const WORKBOOK = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
 '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
 '<bookViews><workbookView activeTab="0"/></bookViews><sheets>' +
 '<sheet name="DEEPER" sheetId="1" r:id="rId1"/>' +
 '<sheet name="遊び方" sheetId="2" r:id="rId2"/>' +
 '</sheets></workbook>';
const WORKBOOK_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
 '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
 '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
 '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
 '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
 '</Relationships>';

/* ZIP writing, mirroring the builder: size and CRC in the local headers
   (no data descriptors), fixed DOS date. entries: {name, data, method,
   comp} with comp the stored/deflated bytes. Returns the file bytes and
   where the central directory starts. */
const DOS_TIME = 0, DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 30;
function zipBytes(entries) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const nameB = enc.encode(e.name), crc = crc32(e.data);
    const head = new Uint8Array(30), dv = new DataView(head.buffer);
    dv.setUint32(0, 0x04034B50, true); dv.setUint16(4, 20, true);
    dv.setUint16(6, 0, true); dv.setUint16(8, e.method, true);
    dv.setUint16(10, DOS_TIME, true); dv.setUint16(12, DOS_DATE, true);
    dv.setUint32(14, crc, true); dv.setUint32(18, e.comp.length, true);
    dv.setUint32(22, e.data.length, true); dv.setUint16(26, nameB.length, true);
    dv.setUint16(28, 0, true);
    parts.push(head, nameB, e.comp);
    const cen = new Uint8Array(46), cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014B50, true); cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true); cv.setUint16(8, 0, true);
    cv.setUint16(10, e.method, true); cv.setUint16(12, DOS_TIME, true);
    cv.setUint16(14, DOS_DATE, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, e.comp.length, true); cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, nameB.length, true); cv.setUint32(42, offset, true);
    central.push(cen, nameB);
    offset += 30 + nameB.length + e.comp.length;
  }
  const cdAt = offset;
  let cdLen = 0; for (const c of central) cdLen += c.length;
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054B50, true);
  ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdLen, true); ev.setUint32(16, cdAt, true);
  return { bytes: concatBytes([...parts, ...central, end]), cdAt };
}
async function deflateRawNative(bytes) {
  return pipeThrough(new CompressionStream("deflate-raw"), bytes);
}
function replaceStateB85(scriptText, newStateB85) {
  const marker = 'const STATE_B85 = "';
  const at = scriptText.indexOf(marker);
  if (at < 0) throw new Error("own script text has no STATE_B85 to replace");
  const start = at + marker.length;
  const end = scriptText.indexOf('";', start);
  if (end < 0) throw new Error("own script text STATE_B85 is unterminated");
  return scriptText.slice(0, start) + newStateB85 + scriptText.slice(end);
}
/* Build the saved file. With no options it snapshots the running core
   and its current picture, captured together before anything is awaited.
   Returns {bytes, colours, originalColours, quantized, pad, compression,
   width, height, pictureRgba}. */
async function buildXlsx(opts) {
  opts = opts || {};
  const stateBytes = opts.stateBytes || snapshotBytes();
  const picture = opts.rgba
    ? { w: opts.width, h: opts.height, rgba: opts.rgba } : fbToRgba();
  const { w, h, rgba } = picture;
  const scriptText = opts.scriptText || SELF_TEXT;
  if (!scriptText) throw new Error("no own script text to rebuild the page from");
  const newStateB85 = b85encode(await zlibCompress(stateBytes));
  const pageBase = HEAD_HTML + "<script>" +
    replaceStateB85(scriptText, newStateB85) + "<" + "/script>";
  const pal = paletteFor(rgba, w, h);
  const enc = new TextEncoder();
  const rawParts = [
    ["[Content_Types].xml", CONTENT_TYPES],
    ["_rels/.rels", RELS],
    ["xl/workbook.xml", WORKBOOK],
    ["xl/_rels/workbook.xml.rels", WORKBOOK_RELS],
    ["xl/styles.xml", stylesXml(pal.palette)],
    ["xl/worksheets/sheet1.xml", sheet1Xml(w, h, pal.pixelIndex)],
    ["xl/worksheets/sheet2.xml", sheet2Xml()],
  ].map(([name, text]) => ({ name, data: enc.encode(text) }));

  /* Compression choices, in order. Native deflate-raw where the browser
     has it; the bundled fixed-Huffman deflate otherwise, and as re-rolls
     (different chain lengths give different bytes); stored last. */
  const choices = [];
  if (typeof CompressionStream !== "undefined") choices.push("native");
  choices.push("fixed8", "fixed1", "fixed32", "stored");
  for (const choice of choices) {
    const entries = [];
    for (const part of rawParts) {
      let method = 8, comp;
      try {
        if (choice === "native") comp = await deflateRawNative(part.data);
        else if (choice === "stored") { method = 0; comp = part.data; }
        else comp = deflateFixed(part.data, Number(choice.slice(5)));
      } catch (e) { comp = null; }
      if (!comp) { entries.length = 0; break; }
      entries.push({ name: part.name, data: part.data, method, comp });
    }
    if (!entries.length) continue;
    for (let pad = 0; pad < 2000; pad++) {
      const page = enc.encode(pageBase + " ".repeat(pad) + "<" + "!--\n");
      const crc = crc32(page);
      const fields = new Uint8Array(12), fv = new DataView(fields.buffer);
      fv.setUint32(0, crc, true); fv.setUint32(4, page.length, true);
      fv.setUint32(8, page.length, true);
      if (fields.includes(0x3C) || fields.includes(0x26)) continue;
      const { bytes, cdAt } = zipBytes(
        [{ name: "page.html", data: page, method: 0, comp: page }, ...entries]);
      const prefixLen = 30 + "page.html".length;
      if (bytes.subarray(0, prefixLen).includes(0x3C) ||
          bytes.subarray(0, prefixLen).includes(0x26)) continue;
      const tailAt = prefixLen + page.length - 1; /* the newline after the opener */
      const bads = [containsSeq(bytes, COMMENT_END, tailAt),
                    containsSeq(bytes, COMMENT_END_BANG, tailAt)]
                   .filter(i => i >= 0);
      if (!bads.length)
        return { bytes, colours: pal.palette.length,
                 originalColours: pal.originalColours,
                 quantized: pal.quantized, pad, compression: choice,
                 width: w, height: h, pictureRgba: rgba };
      if (bads.some(i => i < cdAt)) break; /* in compressed data: padding cannot move it,
                                try another compression choice */
      /* in the central directory: another pad shifts the offsets there */
    }
  }
  throw new Error("could not avoid a comment terminator in the saved file tail");
}
function saveFilename(now) {
  const p = n => String(n).padStart(2, "0");
  return `deeper-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}` +
         `-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.xlsx`;
}
/* Snapshot, build, and download through a Blob. The page CSP allows
   blob: for images/media and has no navigate-to rule, so an anchor
   download of a blob: URL is not blocked by it. */
async function saveAndGoHome() {
  const stateBytes = snapshotBytes();       /* captured together, before */
  const picture = fbToRgba();               /* anything is awaited */
  const built = await buildXlsx({ stateBytes, rgba: picture.rgba,
                                  width: picture.w, height: picture.h });
  const filename = saveFilename(new Date());
  const url = URL.createObjectURL(new Blob([built.bytes],
    { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { filename, ...built };
}

/* ---------- browser UI (skipped when there is no page, e.g. in tests) ---------- */
const KEYMAP = { /* KeyboardEvent.code -> X68000 scan code */
  Escape:0x01, Digit1:0x02, Digit2:0x03, Digit3:0x04, Digit4:0x05, Digit5:0x06,
  Digit6:0x07, Digit7:0x08, Digit8:0x09, Digit9:0x0A, Digit0:0x0B,
  Minus:0x0C, Equal:0x0D, Backslash:0x0E, Backspace:0x0F, Tab:0x10,
  KeyQ:0x11, KeyW:0x12, KeyE:0x13, KeyR:0x14, KeyT:0x15, KeyY:0x16, KeyU:0x17,
  KeyI:0x18, KeyO:0x19, KeyP:0x1A, BracketLeft:0x1C, Enter:0x1D, NumpadEnter:0x1D,
  KeyA:0x1E, KeyS:0x1F, KeyD:0x20, KeyF:0x21, KeyG:0x22, KeyH:0x23, KeyJ:0x24,
  KeyK:0x25, KeyL:0x26, Semicolon:0x27, Quote:0x28, BracketRight:0x29,
  KeyZ:0x2A, KeyX:0x2B, KeyC:0x2C, KeyV:0x2D, KeyB:0x2E, KeyN:0x2F, KeyM:0x30,
  Comma:0x31, Period:0x32, Slash:0x33, Space:0x35,
  ArrowLeft:0x3B, ArrowUp:0x3C, ArrowRight:0x3D, ArrowDown:0x3E,
  ShiftLeft:0x70, ShiftRight:0x70, ControlLeft:0x71, ControlRight:0x71
};
const JOYMAP = { ArrowUp:0x01, ArrowDown:0x02, ArrowLeft:0x04, ArrowRight:0x08,
                 KeyZ:0x20, Space:0x20, KeyX:0x40 }; /* core PPI joy bits */

function initUi() {
  const cv = document.getElementById("cv");
  if (!cv) return;
  const ctx = cv.getContext("2d");
  const msg = document.getElementById("msg");
  const btnWork = document.getElementById("btnWork");
  const grid = document.getElementById("grid");
  /* remove the stray ZIP-header text nodes that precede the HTML */
  for (const node of Array.from(document.body.childNodes))
    if (node.nodeType === 3) node.remove();

  let ready = false, lastTime = 0, acc = 0;
  let looping = false; /* one chain of frames, however quickly pause and continue are pressed */
  const joyHeld = new Set(); /* "k:ArrowUp" / "t:32" style entries */

  function setMsg(en, ja) { msg.textContent = en + " / " + ja; }
  function draw() {
    const { w, h, rgba } = fbToRgba();
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
  }
  function pushJoy() {
    let bits = 0;
    for (const id of joyHeld) bits |= Number(id.split(":")[1]);
    if (core) core.joy(bits);
  }
  function ensureAudio() { /* must be called from a user gesture */
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      audioGain = audioCtx.createGain();
      audioGain.gain.value = soundOn ? 1 : 0;
      audioGain.connect(audioCtx.destination);
      audioNext = 0;
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
  }
  function playAudioFrame() {
    if (!audioCtx || !soundOn) return;
    const ptr = core.audio_ptr(), len = core.audio_len(); /* i16 stereo samples */
    if (!len) return;
    const rate = core.audio_rate ? core.audio_rate() : AUDIO_RATE;
    const src = new Int16Array(core.memory.buffer, ptr, len);
    const frames = Math.floor(len / 2);
    const buf = audioCtx.createBuffer(2, frames, rate);
    for (let ch = 0; ch < 2; ch++) {
      const dst = buf.getChannelData(ch);
      for (let i = 0; i < frames; i++) dst[i] = src[i * 2 + ch] * VOLUME / 32768;
    }
    const node = audioCtx.createBufferSource();
    node.buffer = buf; node.connect(audioGain);
    const now = audioCtx.currentTime;
    if (audioNext < now + 0.005) { /* the first piece, or it came too late: a little more in reserve */
      if (audioNext) reserve = Math.min(0.12, reserve * 1.3);
      audioNext = now + reserve;
    }
    if (audioNext > now + reserve + 0.1) return; /* far ahead: leave a piece out */
    node.start(audioNext);
    audioNext += frames / rate;
  }
  let frameMs = 1000 / FPS, padBits = 0;
  function pollGamepad() {
    let pads = null;
    try { pads = navigator.getGamepads ? navigator.getGamepads() : null; }
    catch (e) { return; } /* some panels throw instead of returning pads */
    if (!pads) return;
    let bits = 0;
    for (const gp of pads) {
      if (!gp) continue;
      const b = i => gp.buttons[i] && gp.buttons[i].pressed;
      if (b(12) || gp.axes[1] < -0.5) bits |= 0x01;
      if (b(13) || gp.axes[1] > 0.5) bits |= 0x02;
      if (b(14) || gp.axes[0] < -0.5) bits |= 0x04;
      if (b(15) || gp.axes[0] > 0.5) bits |= 0x08;
      if (b(0)) bits |= 0x20; /* A */
      if (b(1)) bits |= 0x40; /* B */
    }
    if (bits !== padBits) {
      joyHeld.delete("g:" + padBits);
      padBits = bits;
      if (bits) joyHeld.add("g:" + bits);
      pushJoy();
      /* a pad button also works late / resumes, even before the first
         click and while paused (polling runs all the time, below) */
      if (bits && ready && !playing) setPlaying(true);
    }
  }
  function pollLoop() { pollGamepad(); requestAnimationFrame(pollLoop); }
  function frame(now) {
    if (!playing) { looping = false; return; }
    requestAnimationFrame(frame);
    pollGamepad();
    if (!lastTime) lastTime = now;
    acc += Math.min(250, now - lastTime); lastTime = now;
    let steps = 0;
    while (acc >= frameMs && steps < 4) {
      core.run_frame();
      /* pace by the core's own frame period: audio frames / sample rate
         (800 / 48000 = 1/60 second for the core in this file) */
      const alen = core.audio_len();
      if (alen > 0) {
        const rate = core.audio_rate ? core.audio_rate() : AUDIO_RATE;
        frameMs = Math.min(50, Math.max(5, (alen / 2) / rate * 1000));
      }
      playAudioFrame();
      acc -= frameMs; steps++;
    }
    if (steps === 4) acc = 0; /* drop backlog instead of spiralling */
    if (steps) draw();
  }
  let started = false;
  function setPlaying(on) {
    if (!ready) return;
    if (on && !started) { started = true; grid.classList.add("off"); }
    playing = on;
    btnWork.textContent = on ? "⏸ Pause / 一時停止"
      : (started ? "▶ Continue / 続き" : "残業する / Work late");
    if (on) {
      ensureAudio(); lastTime = 0; acc = 0; audioNext = 0;
      if (!looping) { looping = true; requestAnimationFrame(frame); }
      setMsg("Working late. Arrow keys / Z / X / Space; press a button at the title to start.",
             "残業中。矢印キー／Z／X／スペース。題名でボタンを押すと始まります。");
    } else setMsg("Paused. Click the picture to continue.", "一時停止中。絵をクリックすると続きから動きます。");
  }
  cv.addEventListener("click", () => setPlaying(!playing));
  btnWork.addEventListener("click", e => { e.currentTarget.blur(); setPlaying(!playing); });
  document.getElementById("btnGrid").addEventListener("click", e => {
    e.currentTarget.blur(); grid.classList.toggle("off");
  });

  const btnSound = document.getElementById("btnSound");
  btnSound.addEventListener("click", e => { e.currentTarget.blur();
    soundOn = !soundOn;
    if (audioGain) audioGain.gain.value = soundOn ? 1 : 0;
    btnSound.textContent = soundOn ? "🔊 Sound on / 音あり" : "🔇 Sound off / 音なし";
  });
  document.getElementById("btnPad").addEventListener("click", e => {
    e.currentTarget.blur();
    document.getElementById("pad").classList.toggle("show");
  });
  const btnSave = document.getElementById("btnSave");
  btnSave.addEventListener("click", async e => {
    e.currentTarget.blur();
    if (!ready || btnSave.disabled) return;
    btnSave.disabled = true;
    if (playing) setPlaying(false); /* going home: stop here */
    letGo(); /* a key that is held now would stay held in the saved machine */
    try {
      const saved = await saveAndGoHome();
      setMsg(`Good work today. Saved ${saved.filename}. Rename it to .html to continue from here.`,
             `お疲れさまでした。${saved.filename} を保存しました。名前を .html に変えると、ここから続きます。`);
    } catch (err) {
      setMsg("Saving failed: " + err.message, "保存に失敗しました: " + err.message);
    } finally { btnSave.disabled = false; }
  });
  document.getElementById("btnReset").addEventListener("click", e => {
    e.currentTarget.blur();
    if (!ready) return;
    const [ptr, len] = passBytes(originalState);
    core.restore(ptr, len);
    core.dealloc(ptr, Math.max(1, len));
    draw();
    setMsg("Back to where this sheet starts.", "この表の最初に戻りました。");
  });

  const down = new Set(); /* X68000 keys that are held */
  window.addEventListener("keydown", e => {
    /* never take browser shortcuts: Cmd/Ctrl/Option combinations pass
       through untouched (keyup below still releases held game keys) */
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    /* Tab goes from button to button, and Enter or Space presses the one it is on */
    if (e.code === "Tab" || (e.target.tagName === "BUTTON" && /^(Enter|NumpadEnter|Space)$/.test(e.code))) return;
    /* before the start and during a pause, only the keys of the game work: they start it, with sound */
    if (!playing && !JOYMAP[e.code]) return;
    if (!ready || e.repeat) { if (KEYMAP[e.code] !== undefined) e.preventDefault(); return; }
    if (!playing) setPlaying(true);
    const code = KEYMAP[e.code];
    if (code !== undefined) { e.preventDefault(); down.add(code); core.key(code, 1); }
    if (JOYMAP[e.code]) { joyHeld.add("k:" + JOYMAP[e.code]); pushJoy(); }
  });
  window.addEventListener("keyup", e => {
    if (!ready) return;
    const code = KEYMAP[e.code];
    if (code !== undefined) { down.delete(code); core.key(code, 0); }
    if (JOYMAP[e.code]) { joyHeld.delete("k:" + JOYMAP[e.code]); pushJoy(); }
  });
  function letGo() { /* of every key and button */
    joyHeld.clear(); pushJoy();
    for (const code of down) core.key(code, 0);
    down.clear();
  }
  window.addEventListener("blur", letGo); /* another window */

  const TOUCH_KEY = { 1:0x3C, 2:0x3E, 4:0x3B, 8:0x3D, 32:0x35 }; /* dpad/A also send keys */
  for (const btn of document.querySelectorAll("#pad button[data-joy]")) {
    const bit = Number(btn.dataset.joy);
    const press = e => { e.preventDefault(); if (!ready) return;
      if (!playing) setPlaying(true);
      joyHeld.add("t:" + bit); pushJoy();
      if (TOUCH_KEY[bit]) { down.add(TOUCH_KEY[bit]); core.key(TOUCH_KEY[bit], 1); } };
    const release = e => { e.preventDefault(); if (!ready) return;
      joyHeld.delete("t:" + bit); pushJoy();
      if (TOUCH_KEY[bit]) { down.delete(TOUCH_KEY[bit]); core.key(TOUCH_KEY[bit], 0); } };
    btn.addEventListener("pointerdown", press);
    btn.addEventListener("pointerup", release);
    btn.addEventListener("pointercancel", release);
    btn.addEventListener("pointerleave", release);
    btn.addEventListener("contextmenu", e => e.preventDefault());
  }

  requestAnimationFrame(pollLoop); /* gamepad is polled even before starting */
  loadCore().then(() => {
    ready = true;
    draw(); /* dot for dot the same as the cells of the first sheet */
    setMsg("Graph paper. Press Work late and the X68000 in the picture starts.",
           "方眼紙です。「残業する」を押すと、絵のX68000が動きだします。");
  }).catch(e => setMsg("Failed to load: " + e.message, "読み込みに失敗しました: " + e.message));
}
if (typeof document !== "undefined") initUi();

/* exposed for the tests (tools/verify_embedded.mjs, tools/test_save.mjs); harmless in the page */
globalThis.__x68xlsx = { B85, b85encode, b85decode, inflateZlib, zlibStored,
  zlibDeflateFixed, zlibCompress, parseContainer, adaptCore,
  loadCore, snapshotBytes, fbToRgba, buildXlsx, saveAndGoHome, saveFilename,
  paletteFor, crc32, HEAD_HTML,
  STATIC_B85, STATE_B85, SELF_TEXT, VOLUME,
  get core() { return core; } };
