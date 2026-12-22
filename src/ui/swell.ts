/** A row of water: each point is pulled to its level and tugged by its neighbours. */
import { calm } from './motion.ts';

export class Swell {
  readonly x: Float32Array;
  private v: Float32Array;
  private goal: Float32Array;
  private row: number;
  private id = 0;
  private last = 0;
  private paint: () => void;
  constructor(n: number, row: number, paint: () => void) {
    this.x = new Float32Array(n);
    this.v = new Float32Array(n);
    this.goal = new Float32Array(n);
    this.row = row;
    this.paint = paint;
  }
  aim(levels: ArrayLike<number>, instant = false): void {
    for (let i = 0; i < this.goal.length; i++) this.goal[i] = levels[i] ?? 0;
    if (instant || calm.value) {
      this.x.set(this.goal);
      this.v.fill(0);
      this.paint();
      return;
    }
    if (!this.id) {
      this.last = 0;
      this.id = requestAnimationFrame(this.tick);
    }
  }
  /** A push at one point, as if something had been dropped there. */
  kick(i: number, force: number): void {
    if (calm.value || i < 0 || i >= this.v.length) return;
    this.v[i] += force;
    if (!this.id) {
      this.last = 0;
      this.id = requestAnimationFrame(this.tick);
    }
  }
  /** Draws again where it is, when something riding on it has changed. */
  redraw(): void {
    if (!this.id) this.paint();
  }
  stop(): void {
    cancelAnimationFrame(this.id);
    this.id = 0;
  }
  private tick = (t: number) => {
    let dt = this.last ? Math.min(0.04, (t - this.last) / 1000) : 0.016;
    this.last = t;
    const { x, v, goal, row } = this;
    let moving = false;
    while (dt > 0) {
      const h = Math.min(dt, 0.008);
      for (let i = 0; i < x.length; i++) {
        const c = i % row;
        const l = c > 0 ? x[i - 1] : x[i];
        const r = c < row - 1 ? x[i + 1] : x[i];
        const lg = c > 0 ? goal[i - 1] : goal[i];
        const rg = c < row - 1 ? goal[i + 1] : goal[i];
        // Only the disturbance spreads, never the resting shape.
        const pull = l - lg + (r - rg) - 2 * (x[i] - goal[i]);
        v[i] += (95 * (goal[i] - x[i]) + 70 * pull - 11 * v[i]) * h;
      }
      for (let i = 0; i < x.length; i++) x[i] += v[i] * h;
      dt -= h;
    }
    for (let i = 0; i < x.length && !moving; i++) moving = Math.abs(goal[i] - x[i]) > 0.002 || Math.abs(v[i]) > 0.02;
    if (!moving) x.set(goal);
    this.paint();
    this.id = moving ? requestAnimationFrame(this.tick) : 0;
  };
}
