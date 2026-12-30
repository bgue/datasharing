import { make } from '../grid/rows';
import { button } from '../script/parts';
import { words } from './words';

/** A photo is made small on the device, and only the small one is ever kept or sent. Drawing it anew also leaves out what cameras write into a file, such as the place. */
const MOST = 1_000_000;
export const PHOTO = /^photo-[0-9a-f]{32}\.jpg$/;
/** What the pictures of an entry may come to, as text. A service may take less. */
export const ROOM = 30 * 1024 * 1024;

const drawn = (from: ImageBitmap, side: number): HTMLCanvasElement => {
  const by = Math.min(1, side / Math.max(from.width, from.height)), c = make('canvas'), g = c.getContext('2d')!; c.width = Math.max(1, Math.round(from.width * by)); c.height = Math.max(1, Math.round(from.height * by));
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(from, 0, 0, c.width, c.height); return c;
};
/** Without the notes that some browsers write into it as well: Safari on a Mac does. Only what is needed to draw it stays. */
export function bare(b: Uint8Array): Blob {
  const parts = [b.slice(0, 2)]; let at = 2;
  while (b[at] === 0xff && b[at + 1] !== 0xda && at + 4 <= b.length) { const kind = b[at + 1]!, next = at + 2 + b[at + 2]! * 256 + b[at + 3]!; if (kind !== 0xfe && (kind <= 0xe0 || kind > 0xef || kind === 0xee)) parts.push(b.slice(at, next)); at = next; }
  return new Blob([...parts, b.slice(at)] as BlobPart[], { type: 'image/jpeg' });
}
/** Turned the way it was taken. Older browsers do that by themselves, and don't know the setting. */
const opened = (b: Blob) => createImageBitmap(b, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(b));
/** Its longest side becomes `side` pixels at most. Gives a JPEG as base64. */
export async function shrink(file: Blob, side: number): Promise<string> {
  const from = await opened(file);
  try {
    for (let quality = .8; ; quality > .5 ? quality -= .15 : side *= .75) {
      const small = await new Promise<Blob | null>(ok => drawn(from, side).toBlob(ok, 'image/jpeg', quality)); if (!small || small.type !== 'image/jpeg') throw Error('no JPEG');
      if (small.size <= MOST) { const clean = bare(new Uint8Array(await small.arrayBuffer())); return await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok((r.result as string).split(',')[1]!); r.onerror = () => no(r.error); r.readAsDataURL(clean); }); }
    }
  } finally { from.close(); }
}
/** Buttons and a small picture, which act as one input whose value is the photo's name. `take` gives a chosen file a name. */
export function photoInput(photos: Map<string, string>, take: (file: File, done: (name: string) => void) => Promise<void>): HTMLElement {
  const file = make('input', '', { type: 'file', accept: 'image/*' }), say = make('span', ''), pick = make('label', 'pick', {}, file, say), drop = button('quiet', words.removePhoto, () => { set(''); file.focus(); el.dispatchEvent(new Event('change')); }), look = make('div', 'look'), el = make('div', 'photo', { role: 'group' }, look, pick, drop); let kept = '';
  const set = (name: string) => {
    if (name === kept && say.textContent) return; kept = name; say.textContent = name ? words.otherPhoto : words.addPhoto; drop.hidden = !name; look.replaceChildren(); const data = photos.get(name); if (!data) return;
    void opened(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'image/jpeg' })).then(b => { if (kept === name) { const c = drawn(b, 640); c.setAttribute('role', 'img'); c.setAttribute('aria-label', words.yourPhoto); look.replaceChildren(c); } b.close(); }, () => {});
  };
  file.addEventListener('change', () => { const f = file.files?.[0]; if (!f) return; say.textContent = words.shrinking; void take(f, name => { file.value = ''; say.textContent = ''; set(name || kept); }); });
  Object.defineProperty(el, 'value', { get: () => kept, set }); el.focus = o => file.focus(o); set(''); return el;
}
