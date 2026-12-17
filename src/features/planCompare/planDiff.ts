import type { GrayImage } from "../symbolCount/templateMatch";

/** A pixel darker than this (0 black, 255 paper) is ink. */
export const INK_THRESHOLD = 160;

export type Rgb = readonly [number, number, number];

export interface PlanDiffPalette {
  paper: Rgb;
  /** Ink in both versions. */
  common: Rgb;
  /** Ink only in the current version. */
  added: Rgb;
  /** Ink only in the other version. */
  removed: Rgb;
}

export interface PlanDiffImage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

/** Clip first: ink that moved off the current page must not match its border pixels. */
function inFrame(image: GrayImage, width: number, height: number, dx: number, dy: number) {
  if (dx === 0 && dy === 0 && image.width === width && image.height === height) return image.data;
  const frame = new Uint8Array(width * height).fill(255);
  const left = Math.max(0, dx);
  const right = Math.min(width, image.width + dx);
  if (left >= right) return frame;
  const top = Math.max(0, dy);
  const bottom = Math.min(height, image.height + dy);
  for (let y = top; y < bottom; y += 1) {
    const source = (y - dy) * image.width - dx;
    frame.set(image.data.subarray(source + left, source + right), y * width + left);
  }
  return frame;
}

/** Only mismatched pixels need the one-pixel tolerance, not whole dilated pages. */
function hasNearbyInk(data: Uint8Array, width: number, i: number, x: number) {
  const first = i >= width ? i - width : i;
  const last = i + width < data.length ? i + width : i;
  for (let row = first; row <= last; row += width) {
    if (
      data[row]! < INK_THRESHOLD ||
      (x > 0 && data[row - 1]! < INK_THRESHOLD) ||
      (x + 1 < width && data[row + 1]! < INK_THRESHOLD)
    )
      return true;
  }
  return false;
}

/**
 * Compares two grayscale renders of the same page. The result has the size of `current`; `other`
 * is moved by (`dx`, `dy`) pixels first and what falls outside it counts as blank paper. Ink
 * with ink of the other image within one pixel is common, so antialiasing and half-pixel shifts
 * are not changes.
 */
export function diffPlans(
  current: GrayImage,
  other: GrayImage,
  dx: number,
  dy: number,
  palette: PlanDiffPalette,
): PlanDiffImage {
  const { width, height } = current;
  const now = current.data;
  const before = inFrame(other, width, height, dx, dy);
  const rgba = new Uint8ClampedArray(width * height * 4);
  // Pack each RGBA colour once, using the same native byte order as the destination.
  const pixels = new Uint32Array(rgba.buffer);
  const pixel = (color: Rgb) => new Uint32Array(new Uint8ClampedArray([...color, 255]).buffer)[0]!;
  const paper = pixel(palette.paper);
  const common = pixel(palette.common);
  const added = pixel(palette.added);
  const removed = pixel(palette.removed);
  let i = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, i += 1) {
      const currentInk = now[i]! < INK_THRESHOLD;
      const otherInk = before[i]! < INK_THRESHOLD;
      if (currentInk === otherInk) pixels[i] = currentInk ? common : paper;
      else if (currentInk) pixels[i] = hasNearbyInk(before, width, i, x) ? common : added;
      else pixels[i] = hasNearbyInk(now, width, i, x) ? common : removed;
    }
  }
  return { width, height, rgba };
}
