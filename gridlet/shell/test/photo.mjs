// A picture as a phone's camera writes it: big, lying on its side with a note to turn it, and with words in it that nobody sees.
export const HIDDEN = 'SECRET-PLACE';
/** 3200 by 2400, red on the left, to be turned a quarter to the right: so red ends up on top. */
export async function camera(page, w = 3200, h = 2400) {
  const url = await page.evaluate(([w, h]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#00f'; g.fillRect(0, 0, w, h); g.fillStyle = '#f00'; g.fillRect(0, 0, w / 2, h);
    for (let i = 0; i < 60000; i++) { g.fillStyle = `hsl(${i * 7 % 360} 90% 50% / .5)`; g.fillRect(i * 7919 % w, i * 104729 % h, 9, 9); } return c.toDataURL('image/jpeg', .95);
  }, [w, h]);
  const jpeg = Buffer.from(url.split(',')[1], 'base64'), text = Buffer.from(HIDDEN + '\0'), tiff = Buffer.alloc(8 + 2 + 24 + 4);
  tiff.write('II*\0', 0, 'latin1'); tiff.writeUInt32LE(8, 4); tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x10e, 10); tiff.writeUInt16LE(2, 12); tiff.writeUInt32LE(text.length, 14); tiff.writeUInt32LE(tiff.length, 18); // a description
  tiff.writeUInt16LE(0x112, 22); tiff.writeUInt16LE(3, 24); tiff.writeUInt32LE(1, 26); tiff.writeUInt16LE(6, 30); // which way is up
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, text]), head = Buffer.from([0xff, 0xe1, 0, 0]); head.writeUInt16BE(exif.length + 2, 2);
  // Behind the header that canvases write, which would otherwise count first in some browsers.
  const skip = jpeg.readUInt16BE(2) === 0xffe0 ? 4 + jpeg.readUInt16BE(4) : 2; return Buffer.concat([jpeg.subarray(0, 2), head, exif, jpeg.subarray(skip)]);
}
/** Its size, and the colours at the top and at the bottom. */
export const seen = (page, base64) => page.evaluate(async b => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(b), c => c.charCodeAt(0))])), c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0);
  const mean = y => { const d = g.getImageData(0, y, i.width, 40).data; let r = 0, b = 0; for (let k = 0; k < d.length; k += 4) { r += d[k]; b += d[k + 2]; } return r > b ? 'red' : 'blue'; }; return [i.width, i.height, mean(10), mean(i.height - 60)]; }, base64);
