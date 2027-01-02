import {
  buildColumns,
  buildHourSlots,
  columnSlots,
  findBestWindow,
  HOUR_MS,
  priceWhenStartingNow,
} from '../applianceWindow';

const at = (day: number, hour: number) => new Date(2027, 0, day, hour).getTime();

/** Hourly prices in ct/kWh, starting at `startMs`. */
const hourly = (startMs: number, prices: number[]) =>
  prices.map((ct, i) => ({ start_timestamp: startMs + i * HOUR_MS, marketprice: ct * 10 }));

describe('buildHourSlots', () => {
  it('does not mix the same hour of today and tomorrow (#594)', () => {
    const data = [...hourly(at(2, 20), [30]), ...hourly(at(3, 20), [10])];
    const slots = buildHourSlots(data, 0, at(2, 15));
    expect(slots.map(s => [s.startMs, s.avgPriceCtPerKwh])).toEqual([
      [at(2, 20), 30],
      [at(3, 20), 10],
    ]);
  });

  it('averages quarter hours, adds grid fees, sorts and drops past hours', () => {
    const quarter = HOUR_MS / 4;
    const data = [
      ...hourly(at(2, 16), [5]),
      ...[10, 20, 30, 40].map((ct, i) => ({
        start_timestamp: at(2, 15) + i * quarter,
        marketprice: ct * 10,
      })),
      ...hourly(at(2, 14), [1]),
    ];
    const slots = buildHourSlots(data, 2, at(2, 15));
    expect(slots.map(s => s.avgPriceCtPerKwh)).toEqual([27, 7]);
    expect(slots[0].hour).toBe(15);
  });

  it('keeps every hour of the DST change apart', () => {
    const start = Date.UTC(2026, 9, 24, 22);
    expect(buildHourSlots(hourly(start, Array(25).fill(10)), 0, start)).toHaveLength(25);
  });
});

describe('findBestWindow', () => {
  it('finds a window across midnight (#594)', () => {
    // 21:00 … 04:00, cheapest block is 23:00–02:00
    const slots = buildHourSlots(hourly(at(2, 21), [30, 30, 1, 1, 1, 10, 10]), 0, at(2, 21));
    expect(findBestWindow(slots, 3)).toEqual({
      startMs: at(2, 23),
      endMs: at(3, 2),
      avgPrice: 1,
    });
  });

  it('does not bridge missing hours and prefers the earliest on a tie', () => {
    const data = [...hourly(at(2, 10), [1]), ...hourly(at(2, 12), [1, 9, 9, 9])];
    const slots = buildHourSlots(data, 0, at(2, 10));
    expect(findBestWindow(slots, 2)?.startMs).toBe(at(2, 12));
    const flat = buildHourSlots(hourly(at(2, 10), [5, 5, 5]), 0, at(2, 10));
    expect(findBestWindow(flat, 2)?.startMs).toBe(at(2, 10));
  });

  it('returns null if too few hours are known', () => {
    expect(findBestWindow(buildHourSlots(hourly(at(2, 22), [5, 5]), 0, at(2, 22)), 4)).toBeNull();
  });
});

describe('priceWhenStartingNow', () => {
  it('uses the current hour and refuses to guess without it', () => {
    const slots = buildHourSlots(hourly(at(2, 15), [10, 20]), 0, at(2, 15));
    expect(priceWhenStartingNow(slots, 2, at(2, 15))).toBe(15);
    expect(priceWhenStartingNow(slots, 2, at(2, 14))).toBeNull();
    expect(priceWhenStartingNow(slots, 3, at(2, 15))).toBeNull();
  });
});

describe('buildColumns', () => {
  it('collapses gaps per day and keeps window hours', () => {
    const slots = buildHourSlots(hourly(at(2, 20), Array(10).fill(5)), 0, at(2, 20));
    const runWindow = { startMs: at(3, 3), endMs: at(3, 5), avgPrice: 5 };
    const columns = buildColumns(slots, [runWindow, null]);
    expect(columns.map(c => [c.type, columnSlots(c).map(s => s.hour)])).toEqual([
      ['gap', [20, 21, 22, 23]],
      ['gap', [0, 1, 2]],
      ['hour', [3]],
      ['hour', [4]],
      ['hour', [5]],
    ]);
  });
});
