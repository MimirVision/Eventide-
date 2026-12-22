/**
 * Where every day sits on the endless timeline. Positions grow outward from
 * today, so loading more past or future never moves what is on screen.
 */
import type { Day } from '../core/cal.ts';

export class Strip {
  private ahead: number[] = [0]; // ahead[i] = top of today + i
  private behind: number[] = []; // behind[i] = top of today - 1 - i (negative)
  readonly today: Day;
  readonly gap: number;
  private measure: (d: Day) => number;
  constructor(today: Day, gap: number, measure: (d: Day) => number) {
    this.today = today;
    /** Room for the sky, between yesterday and today. */
    this.gap = gap;
    this.measure = measure;
  }
  top(d: Day): number {
    const i = d - this.today;
    if (i >= 0) {
      while (this.ahead.length <= i) this.ahead.push(this.ahead[this.ahead.length - 1] + this.measure(this.today + this.ahead.length - 1));
      return this.ahead[i];
    }
    const j = -i - 1;
    while (this.behind.length <= j) {
      const n = this.behind.length;
      this.behind.push((n ? this.behind[n - 1] : -this.gap) - this.measure(this.today - 1 - n));
    }
    return this.behind[j];
  }
  height(d: Day): number {
    return d === this.today - 1 ? -this.gap - this.top(d) : this.top(d + 1) - this.top(d);
  }
  /** The day at a height, or null over the sky. */
  at(y: number): Day | null {
    if (y >= 0) {
      while (this.ahead[this.ahead.length - 1] <= y) this.top(this.today + this.ahead.length);
      let lo = 0;
      let hi = this.ahead.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (this.ahead[mid] <= y) lo = mid;
        else hi = mid;
      }
      return this.today + lo;
    }
    if (y >= -this.gap) return null;
    while (!this.behind.length || this.behind[this.behind.length - 1] > y) this.top(this.today - 1 - this.behind.length);
    let lo = 0;
    let hi = this.behind.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.behind[mid] <= y) hi = mid;
      else lo = mid + 1;
    }
    return this.today - 1 - lo;
  }
}
