/** Wave geometry. Every crest in the app is drawn from these two functions. */

/** Small deterministic hash, so a given day always gets the same water. */
export function seeded(n: number, salt = 0): number {
  let x = (n | 0) * 374761393 + salt * 668265263;
  x = (x ^ (x >>> 13)) * 1274126177;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/**
 * A crest that repeats every `period` px, drawn `repeats` periods wide so it can
 * slide sideways without showing a seam. Height runs 0..h, water fills below.
 */
export function crestPath(period: number, h: number, seed: number, repeats = 2): string {
  const p1 = seeded(seed, 1) * Math.PI * 2;
  const p2 = seeded(seed, 2) * Math.PI * 2;
  const n2 = seeded(seed, 3) > 0.5 ? 2 : 3;
  const step = period / 16;
  const total = period * repeats;
  const y = (x: number) => {
    const t = (x / period) * Math.PI * 2;
    const v = Math.sin(t + p1) * 0.62 + Math.sin(t * n2 + p2) * 0.38;
    return h / 2 - (v * h) / 2;
  };
  const pts: [number, number][] = [];
  for (let x = 0; x <= total + 0.01; x += step) pts.push([x, y(x)]);
  return smooth(pts) + `L${total} ${h + 2}L0 ${h + 2}Z`;
}

/** Catmull-Rom through the points as cubic Béziers. */
export function smooth(pts: [number, number][], tension = 1): string {
  if (!pts.length) return '';
  const f = (n: number) => +n.toFixed(2);
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const k = tension / 6;
    d += `C${f(p1[0] + (p2[0] - p0[0]) * k)} ${f(p1[1] + (p2[1] - p0[1]) * k)} ${f(p2[0] - (p3[0] - p1[0]) * k)} ${f(p2[1] - (p3[1] - p1[1]) * k)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}
