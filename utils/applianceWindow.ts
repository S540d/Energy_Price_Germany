import { eurPerMwhToCtPerKwh } from './priceUnits';

export const HOUR_MS = 60 * 60 * 1000;

export interface PricePoint {
  start_timestamp: number;
  marketprice: number; // EUR/MWh
}

/** One concrete hour on the time axis. 20:00 today and 20:00 tomorrow are two slots. */
export interface HourSlot {
  startMs: number;
  /** Hour of day (0–23) in local time, for display only. */
  hour: number;
  avgPriceCtPerKwh: number;
}

export interface ApplianceWindow {
  startMs: number;
  /** Exclusive end. */
  endMs: number;
  avgPrice: number;
}

/** Epoch-based on purpose: `setMinutes(0)` would merge the repeated hour when DST ends. */
export function startOfHour(ms: number): number {
  return Math.floor(ms / HOUR_MS) * HOUR_MS;
}

export function isSameLocalDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/**
 * Averages prices per concrete hour, in chronological order, starting with the
 * hour that begins at `fromHourMs`. Keyed by timestamp rather than hour of day,
 * so prices of different days are never mixed.
 */
export function buildHourSlots(
  priceData: PricePoint[],
  gridFees: number,
  fromHourMs: number
): HourSlot[] {
  const pricesByHour = new Map<number, number[]>();

  for (const item of priceData) {
    if (item.start_timestamp < fromHourMs) continue;
    const startMs = startOfHour(item.start_timestamp);
    const prices = pricesByHour.get(startMs) ?? [];
    prices.push(eurPerMwhToCtPerKwh(item.marketprice) + gridFees);
    pricesByHour.set(startMs, prices);
  }

  return [...pricesByHour.entries()]
    .sort(([a], [b]) => a - b)
    .map(([startMs, prices]) => ({
      startMs,
      hour: new Date(startMs).getHours(),
      avgPriceCtPerKwh: prices.reduce((sum, p) => sum + p, 0) / prices.length,
    }));
}

/** Average price of the `durationHours` slots from `index`, or null if the hours have a gap. */
function averageFrom(slots: HourSlot[], index: number, durationHours: number): number | null {
  const runWindow = slots.slice(index, index + durationHours);
  if (runWindow.length < durationHours) return null;
  if (runWindow.some((slot, i) => slot.startMs !== runWindow[0].startMs + i * HOUR_MS)) return null;
  return runWindow.reduce((sum, slot) => sum + slot.avgPriceCtPerKwh, 0) / durationHours;
}

/**
 * Cheapest gapless window of `durationHours` hours; may run past midnight.
 * On a tie the earliest window wins. Null if no such window exists in the known prices.
 */
export function findBestWindow(slots: HourSlot[], durationHours: number): ApplianceWindow | null {
  let best: ApplianceWindow | null = null;

  slots.forEach((slot, index) => {
    const avgPrice = averageFrom(slots, index, durationHours);
    if (avgPrice === null || (best && avgPrice >= best.avgPrice)) return;
    best = { startMs: slot.startMs, endMs: slot.startMs + durationHours * HOUR_MS, avgPrice };
  });

  return best;
}

/** Average price when starting in the hour `nowHourMs`, or null if those prices are not known. */
export function priceWhenStartingNow(
  slots: HourSlot[],
  durationHours: number,
  nowHourMs: number
): number | null {
  return slots[0]?.startMs === nowHourMs ? averageFrom(slots, 0, durationHours) : null;
}

/**
 * A rendered column is either a single hour or a collapsed gap block
 * representing multiple consecutive "uninteresting" hours of one day.
 */
export type Column = { type: 'hour'; slot: HourSlot } | { type: 'gap'; slots: HourSlot[] };

export const columnSlots = (column: Column): HourSlot[] =>
  column.type === 'hour' ? [column.slot] : column.slots;

export const isInWindow = (slot: HourSlot, runWindow: ApplianceWindow | null): boolean =>
  runWindow !== null && slot.startMs >= runWindow.startMs && slot.startMs < runWindow.endMs;

/**
 * Collapses runs of two or more hours outside every window into one gap column.
 * A gap never spans midnight, so every column belongs to exactly one day.
 */
export function buildColumns(slots: HourSlot[], windows: (ApplianceWindow | null)[]): Column[] {
  const columns: Column[] = [];
  let gap: HourSlot[] = [];

  const flush = () => {
    if (gap.length >= 2) columns.push({ type: 'gap', slots: gap });
    else gap.forEach(slot => columns.push({ type: 'hour', slot }));
    gap = [];
  };

  for (const slot of slots) {
    if (windows.some(runWindow => isInWindow(slot, runWindow))) {
      flush();
      columns.push({ type: 'hour', slot });
      continue;
    }
    if (gap.length > 0 && !isSameLocalDay(gap[0].startMs, slot.startMs)) flush();
    gap.push(slot);
  }
  flush();

  return columns;
}
