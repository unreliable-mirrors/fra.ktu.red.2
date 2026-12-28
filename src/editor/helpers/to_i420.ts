/** How many bytes a picture needs. Its width and height have to be even. */
export const i420Size = (width: number, height: number): number =>
  (width * height * 3) / 2;

/**
 * Turns RGBX pixels into I420: the brightness of every pixel, then both colours at half the size, each the average of
 * 2 x 2 pixels. The colours are BT.709 with the limited range, where brightness goes from 16 to 235 and both colours from 16
 * to 240.
 *
 * It runs for every frame of a video, so it goes through two rows at once, and makes nothing new. The numbers are those of
 * ITU-R BT.709 in 65536ths, and are written out where they are used: with names, Firefox took almost twice as long.
 */
export const toI420 = (
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  target: Uint8Array,
): void => {
  const row = width * 4;
  let u = width * height;
  let v = u + u / 4;
  for (let line = 0; line < height; line += 2) {
    let upper = line * width;
    let from = upper * 4;
    for (const end = upper + width; upper < end; upper += 2, from += 8) {
      const lower = upper + width;
      const below = from + row;
      const r0 = pixels[from];
      const g0 = pixels[from + 1];
      const b0 = pixels[from + 2];
      const r1 = pixels[from + 4];
      const g1 = pixels[from + 5];
      const b1 = pixels[from + 6];
      const r2 = pixels[below];
      const g2 = pixels[below + 1];
      const b2 = pixels[below + 2];
      const r3 = pixels[below + 4];
      const g3 = pixels[below + 5];
      const b3 = pixels[below + 6];
      // 16, and a half for rounding.
      target[upper] = (11966 * r0 + 40254 * g0 + 4064 * b0 + 1081344) >> 16;
      target[upper + 1] = (11966 * r1 + 40254 * g1 + 4064 * b1 + 1081344) >> 16;
      target[lower] = (11966 * r2 + 40254 * g2 + 4064 * b2 + 1081344) >> 16;
      target[lower + 1] = (11966 * r3 + 40254 * g3 + 4064 * b3 + 1081344) >> 16;
      // Of four pixels together, so a quarter of it: 128, and a half for rounding. Greys have no colour, as each row adds up to 0.
      const r = r0 + r1 + r2 + r3;
      const g = g0 + g1 + g2 + g3;
      const b = b0 + b1 + b2 + b3;
      target[u++] = (-6596 * r - 22189 * g + 28785 * b + 33685504) >> 18;
      target[v++] = (28785 * r - 26145 * g - 2640 * b + 33685504) >> 18;
    }
  }
};
