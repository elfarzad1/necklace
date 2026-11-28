export function detectBackChainMask(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8Array {
  const mask = new Uint8Array(width * height);
  const splits = new Int32Array(width).fill(-1);
  const minGap = Math.max(3, Math.floor(height * 0.12));
  let detected = 0;
  const start = Math.floor(width * 0.25);
  const end = Math.ceil(width * 0.75);

  for (let x = 0; x < width; x++) {
    let previousOpaque = -1;
    let bestGap = 0;
    let split = -1;
    for (let y = 0; y < height; y++) {
      if (rgba[(y * width + x) * 4 + 3] <= 30) continue;
      const gap = y - previousOpaque - 1;
      if (previousOpaque >= 0 && gap >= minGap && gap > bestGap) {
        bestGap = gap;
        split = Math.floor((previousOpaque + y) / 2);
      }
      previousOpaque = y;
    }
    splits[x] = split;
    if (x >= start && x < end && split >= 0) detected++;
  }

  if (detected < (end - start) * 0.45) return mask;

  const maxExtension = Math.max(1, Math.floor(width * 0.08));
  for (let x = 0; x < width; x++) {
    let split = splits[x];
    if (split < 0) {
      for (let distance = 1; distance <= maxExtension; distance++) {
        const left = x - distance >= 0 ? splits[x - distance] : -1;
        const right = x + distance < width ? splits[x + distance] : -1;
        if (left >= 0 || right >= 0) {
          split = left >= 0 ? left : right;
          break;
        }
      }
    }
    if (split >= 0) {
      for (let y = 0; y <= split; y++) mask[y * width + x] = 255;
    }
  }
  return mask;
}

export function applyBackChainMask(
  rgba: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  height: number,
  center: number,
  halfWidth: number
): Uint8ClampedArray {
  const result = new Uint8ClampedArray(rgba);
  const feather = Math.max(1 / width, halfWidth * 0.06);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (!mask[index]) continue;
      const distance = Math.abs((x + 0.5) / width - center);
      const visible = Math.max(0, Math.min(1, (distance - halfWidth + feather) / (2 * feather)));
      result[index * 4 + 3] *= visible;
    }
  }
  return result;
}
