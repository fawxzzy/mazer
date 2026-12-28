/**
 * Seeded page clock (emulation harness, DEV only). Shifts `Date` so the page starts at a fixed instant and keeps ticking
 * from there: the UTC day, streak day and daily-claim checks are reproducible, while animations (performance.now and
 * requestAnimationFrame are untouched) still run. `instanceof Date` keeps working because the prototype is shared.
 */

export interface ShiftedClock {
  readonly startIso: string;
  readonly offsetMs: number;
  restore(): void;
}

export const parseClockInstant = (value: string | null | undefined): number | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z)?$/.test(value.trim())) return null;
  const ms = Date.parse(value.trim().length === 10 ? `${value.trim()}T12:00:00Z` : value.trim());
  return Number.isFinite(ms) ? ms : null;
};

export const createShiftedDate = (RealDate: DateConstructor, offsetMs: number): DateConstructor => {
  function ShiftedDate(this: unknown, ...args: unknown[]): unknown {
    if (!new.target) return new RealDate(RealDate.now() + offsetMs).toString();
    return args.length === 0 ? new RealDate(RealDate.now() + offsetMs) : Reflect.construct(RealDate, args) as Date;
  }
  const shifted = ShiftedDate as unknown as DateConstructor & { now: () => number };
  Object.defineProperty(shifted, 'prototype', { value: RealDate.prototype });
  shifted.now = () => RealDate.now() + offsetMs;
  Object.defineProperty(shifted, 'parse', { value: RealDate.parse });
  Object.defineProperty(shifted, 'UTC', { value: RealDate.UTC });
  return shifted;
};

/** Installs the shifted clock on `target` (window). Returns null when the instant does not parse. */
export const installShiftedClock = (target: { Date: DateConstructor }, isoInstant: string | null | undefined): ShiftedClock | null => {
  const startMs = parseClockInstant(isoInstant);
  if (startMs === null) return null;
  const RealDate = target.Date;
  const offsetMs = startMs - RealDate.now();
  target.Date = createShiftedDate(RealDate, offsetMs);
  return {
    offsetMs,
    restore: () => {
      target.Date = RealDate;
    },
    startIso: new RealDate(startMs).toISOString()
  };
};
