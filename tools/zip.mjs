/* ai-done-notifier 폴더 → ai-done-notifier-<버전>.zip (의존성 없음, Windows·macOS·Linux 공통)
 * 파일 이름은 UTF-8 표시(bit 11)를 붙여 저장한다: '설명서.txt' 가 Windows 탐색기에서 깨지지 않게.
 * (Info-ZIP zip 은 이 표시를 붙이지 않아 한국어 Windows 에서 이름이 깨질 수 있다) */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'ai-done-notifier';
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, SRC, 'manifest.json'), 'utf8'));
const OUT = path.join(ROOT, `${SRC}-${version}.zip`);
const SKIP = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = zlib.crc32 || ((buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
});

function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

function walk(rel) {
  const out = [{ rel: `${rel}/`, dir: true, stat: fs.statSync(path.join(ROOT, rel)) }];
  const names = fs.readdirSync(path.join(ROOT, rel)).filter((n) => !SKIP.has(n)).sort();
  for (const name of names) {
    const r = `${rel}/${name}`;
    const stat = fs.statSync(path.join(ROOT, r));
    if (stat.isDirectory()) out.push(...walk(r));
    else if (stat.isFile()) out.push({ rel: r, dir: false, stat });
  }
  return out;
}

const locals = [];
const centrals = [];
let offset = 0;
for (const e of walk(SRC)) {
  const name = Buffer.from(e.rel, 'utf8');
  const raw = e.dir ? Buffer.alloc(0) : fs.readFileSync(path.join(ROOT, e.rel));
  const packed = e.dir ? raw : zlib.deflateRawSync(raw, { level: 9 });
  const deflate = !e.dir && packed.length < raw.length;
  const body = deflate ? packed : raw;
  const crc = crc32(raw);
  const { time, date } = dosTime(e.stat.mtime);

  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4); // 풀 때 필요한 버전 2.0
  lh.writeUInt16LE(0x0800, 6); // bit 11: 이름이 UTF-8
  lh.writeUInt16LE(deflate ? 8 : 0, 8);
  lh.writeUInt16LE(time, 10);
  lh.writeUInt16LE(date, 12);
  lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(body.length, 18);
  lh.writeUInt32LE(raw.length, 22);
  lh.writeUInt16LE(name.length, 26);
  locals.push(lh, name, body);

  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0);
  ch.writeUInt16LE((3 << 8) | 20, 4); // 만든 곳: Unix (권한 비트를 남기려고)
  ch.writeUInt16LE(20, 6);
  ch.writeUInt16LE(0x0800, 8);
  ch.writeUInt16LE(deflate ? 8 : 0, 10);
  ch.writeUInt16LE(time, 12);
  ch.writeUInt16LE(date, 14);
  ch.writeUInt32LE(crc, 16);
  ch.writeUInt32LE(body.length, 20);
  ch.writeUInt32LE(raw.length, 24);
  ch.writeUInt16LE(name.length, 28);
  ch.writeUInt32LE(e.dir ? ((0o40755 << 16) | 0x10) >>> 0 : (0o100644 << 16) >>> 0, 38);
  ch.writeUInt32LE(offset, 42);
  centrals.push(ch, name);

  offset += lh.length + name.length + body.length;
}

const cd = Buffer.concat(centrals);
const end = Buffer.alloc(22);
const count = centrals.length / 2;
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(count, 8);
end.writeUInt16LE(count, 10);
end.writeUInt32LE(cd.length, 12);
end.writeUInt32LE(offset, 16);

fs.writeFileSync(OUT, Buffer.concat([...locals, cd, end]));
console.log(`${path.basename(OUT)}: ${count} 항목, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
