import { words } from './words';
/** A file that can't be opened. The message is for the person. */
export class Refused extends Error {}
const MOST = 400e6, FILES = 5000; // bytes once unpacked, all together: a small file can unpack to an enormous one

/** Unpacks the files that are asked for. The sizes that a zip claims aren't believed. */
export class Unzip {
  private view: DataView;
  private files = new Map<string, { how: number; at: number; size: number }>();
  private room = MOST;
  constructor(private bytes: Uint8Array) {
    const v = this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = bytes.length;
    if (n > 8 && v.getUint32(0) === 0xD0CF11E0) throw new Refused(words.old);
    let end = n - 22;
    while (end >= 0 && end > n - 22 - 65536 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0 || v.getUint32(end, true) !== 0x06054b50) throw new Refused(words.notExcel);
    let at = v.getUint32(end + 16, true); const count = v.getUint16(end + 10, true);
    if (at === 0xffffffff || count > FILES) throw new Refused(words.tooBig);
    try {
      for (let i = 0; i < count; i++) {
        if (v.getUint32(at, true) !== 0x02014b50) throw 0;
        const name = v.getUint16(at + 28, true), head = v.getUint32(at + 42, true);
        this.files.set(clean(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name))), { how: v.getUint16(at + 10, true), size: v.getUint32(at + 20, true), at: head });
        at += 46 + name + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
      }
    } catch { throw new Refused(words.damaged); }
  }
  names() { return [...this.files.keys()]; }
  async text(path: string): Promise<string | null> {
    const f = this.files.get(clean(path)); if (!f) return null;
    const parts: Uint8Array[] = []; let size = 0;
    try {
      const from = f.at + 30 + this.view.getUint16(f.at + 26, true) + this.view.getUint16(f.at + 28, true), raw = this.bytes.subarray(from, from + f.size);
      if (raw.length < f.size || f.how !== 0 && f.how !== 8) throw 0;
      const flow = new Blob([raw as BufferSource]).stream(), reader = (f.how ? flow.pipeThrough(new DecompressionStream('deflate-raw')) : flow).getReader();
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.length; if ((this.room -= value.length) < 0) { void reader.cancel(); throw new Refused(words.tooBig); }
        parts.push(value);
      }
    } catch (e) { throw e instanceof Refused ? e : new Refused(words.damaged); }
    const all = new Uint8Array(size); let to = 0; for (const p of parts) { all.set(p, to); to += p.length; }
    return new TextDecoder(all[0] === 0xff && all[1] === 0xfe ? 'utf-16le' : all[0] === 0xfe && all[1] === 0xff ? 'utf-16be' : 'utf-8').decode(all);
  }
}
const clean = (p: string) => p.replace(/\\/g, '/').replace(/^\//, '').toLowerCase();

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; });
const crc = (b: Uint8Array) => { let c = ~0; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]!) & 255]! ^ c >>> 8; return ~c >>> 0; };
export async function zip(files: [name: string, text: string][]): Promise<Uint8Array> {
  const parts: Uint8Array[] = [], index: Uint8Array[] = []; let at = 0;
  for (const [name, text] of files) {
    const label = new TextEncoder().encode(name), raw = new TextEncoder().encode(text);
    const small = new Uint8Array(await new Response(new Blob([raw as BufferSource]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    // What both headers share: version, flags, how, time, date, checksum, sizes, lengths.
    const head = (central: boolean) => {
      const b = new Uint8Array((central ? 46 : 30) + label.length), v = new DataView(b.buffer); let p = 0;
      const u16 = (...n: number[]) => { for (const x of n) { v.setUint16(p, x, true); p += 2; } }, u32 = (...n: number[]) => { for (const x of n) { v.setUint32(p, x, true); p += 4; } };
      u32(central ? 0x02014b50 : 0x04034b50); if (central) u16(20); u16(20, 0x800, 8, 0, 0x5a21); u32(crc(raw), small.length, raw.length); u16(label.length, 0);
      if (central) { u16(0, 0, 0); u32(0, at); }
      b.set(label, p); return b;
    };
    const h = head(false); index.push(head(true)); parts.push(h, small); at += h.length + small.length;
  }
  const size = index.reduce((n, b) => n + b.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true);
  return new Uint8Array(await new Blob([...parts, ...index, end] as BlobPart[]).arrayBuffer());
}
