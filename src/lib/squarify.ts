/** Squarified treemap (Bruls, Huizing, van Wijk). Sizes must be sorted largest first. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function worst(row: number[], sum: number, side: number): number {
  const max = row[0];
  const min = row[row.length - 1];
  const s2 = sum * sum;
  const side2 = side * side;
  return Math.max((side2 * max) / s2, s2 / (side2 * min));
}

export function squarify(sizes: number[], rect: Rect): Rect[] {
  const out: Rect[] = new Array(sizes.length);
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total <= 0 || rect.w <= 0 || rect.h <= 0) {
    for (let i = 0; i < sizes.length; i++) out[i] = { x: rect.x, y: rect.y, w: 0, h: 0 };
    return out;
  }
  const scale = (rect.w * rect.h) / total;
  let { x, y, w, h } = rect;
  let i = 0;
  while (i < sizes.length) {
    const side = Math.min(w, h);
    const row: number[] = [];
    let sum = 0;
    let j = i;
    while (j < sizes.length) {
      const area = Math.max(sizes[j] * scale, 1e-9);
      if (row.length > 0) {
        const before = worst(row, sum, side);
        const after = worst([...row, area].length === 1 ? row : rowWith(row, area), sum + area, side);
        if (after > before) break;
      }
      row.push(area);
      sum += area;
      j += 1;
    }
    const thick = side > 0 ? sum / side : 0;
    let offset = 0;
    for (let k = 0; k < row.length; k++) {
      const len = thick > 0 ? row[k] / thick : 0;
      out[i + k] = w >= h ? { x, y: y + offset, w: thick, h: len } : { x: x + offset, y, w: len, h: thick };
      offset += len;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
    i = j;
  }
  return out;
}

function rowWith(row: number[], area: number): number[] {
  // Sizes arrive sorted, so the new area is the smallest in the row.
  return [row[0], area];
}
