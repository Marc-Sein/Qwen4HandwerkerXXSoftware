// Liest alle Content-Streams eines PDFs, entpackt sie und listet
// Textparameter (Position + Text) sowie Bild-Objekte — zur Pruefung des
// Briefkopf-Layouts ohne PDF-Viewer.
import fs from "node:fs";
import zlib from "node:zlib";

const pfad = process.argv[2];
const buf = fs.readFileSync(pfad);
const s = buf.toString("latin1");
const texts = [];
let images = 0;
let rects = 0;
const streamRe = /stream\r?\n/g;
let m;
while ((m = streamRe.exec(s)) !== null) {
  const start = m.index + m[0].length;
  const end = s.indexOf("endstream", start);
  if (end < 0) break;
  let data;
  try {
    data = zlib.inflateSync(buf.subarray(start, end));
  } catch {
    data = buf.subarray(start, end); // unkomprimierter Stream
  }
  const t = data.toString("latin1");
  images += (t.match(/\/Subtype \/Image/g) || []).length;
  rects += (t.match(/ re\s+f$/gm) || []).length;
  // Textzeilen: pdfkit setzt pro Textblock (BT..ET) eine Position per
  // Td oder Tm, danach (Text) Tj.
  const blocks = t.match(/BT([\s\S]{0,600}?)ET/g) || [];
  for (const b of blocks) {
    const pos = b.match(/((?:[-+]?[\d.]+\s+){2,6})((?:Td|TD|Tm)\b)/g);
    const textM = b.match(/\(((?:[^()\\]|\\.)*)\)\s*Tj/);
    if (!pos || !textM) continue;
    const nums = pos[pos.length - 1].trim().split(/\s+/).map(Number);
    texts.push({ x: nums[nums.length - 2], y: nums[nums.length - 1], text: textM[1] });
  }
  streamRe.lastIndex = end;
}
const umlaut = (t) =>
  t.replace(/\\374/g, "ü").replace(/\\364/g, "ö").replace(/\\334/g, "Ü").replace(/\\366/g, "Ö").replace(/\\344/g, "ä").replace(/\\344/g, "ä");
console.log("BILDER:", images, "GEFUELLTE_RECHECKE:", rects);
for (const e of texts) console.log(`x=${e.x.toFixed(1)} y=${e.y.toFixed(1)}  ${umlaut(e.text)}`);