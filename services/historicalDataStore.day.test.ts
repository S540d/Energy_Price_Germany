import { HistoricalDataStore } from './historicalDataStore';
import { Storage } from '../utils/platform';

jest.mock('../utils/platform');

const QUARTER_MS = 15 * 60 * 1000;
const HOUR_MS = 4 * QUARTER_MS;
const NOW = Date.parse('2027-01-02T12:00:00+01:00');

/** Server file as fetch.yml writes it: one UTC day. */
const serverFile = (date: string, step: number, price = 50) => ({
  source: 'test',
  data: Array.from({ length: (24 * HOUR_MS) / step }, (_, i) => {
    const start = Date.parse(`${date}T00:00:00Z`) + i * step;
    return {
      start_timestamp: start,
      end_timestamp: start + step,
      marketprice: price,
      renewable_share: 60,
      unit: 'Eur/MWh',
    };
  }),
});

let server: Record<string, unknown>;
let store: HistoricalDataStore;
const requested = () =>
  (global.fetch as jest.Mock).mock.calls.map(([url]) => url.replace(/^.*history\/|\?.*$/g, ''));

beforeEach(() => {
  const map = new Map<string, string>();
  (Storage.getItem as jest.Mock).mockImplementation(async (k: string) => map.get(k) ?? null);
  (Storage.setItem as jest.Mock).mockImplementation(async (k: string, v: string) => {
    map.set(k, v);
  });
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  server = {};
  global.fetch = jest.fn(async (url: string) => {
    const body = server[url.replace(/^.*history\/|\?.*$/g, '')];
    return { ok: body !== undefined, status: body ? 200 : 404, json: async () => body };
  }) as unknown as typeof fetch;
  store = new HistoricalDataStore();
});

afterEach(() => jest.restoreAllMocks());

describe('getDay', () => {
  it('returns the full local day although server files cover UTC days', async () => {
    server['2026-12-19.json'] = serverFile('2026-12-19', QUARTER_MS);
    server['2026-12-20.json'] = serverFile('2026-12-20', QUARTER_MS);

    const day = await store.getDay('2026-12-20');

    expect(day).toHaveLength(96);
    expect(day[0].timestamp).toBe(Date.parse('2026-12-20T00:00:00+01:00'));
    expect(day[95].timestamp).toBe(Date.parse('2026-12-20T23:45:00+01:00'));
  });

  it('uses hourly values once the 15-minute files have expired', async () => {
    server['2026-05-09-hourly.json'] = serverFile('2026-05-09', HOUR_MS);
    server['2026-05-10-hourly.json'] = serverFile('2026-05-10', HOUR_MS);

    const day = await store.getDay('2026-05-10');

    expect(day).toHaveLength(24);
    expect(day[0].timestamp).toBe(Date.parse('2026-05-10T00:00:00+02:00'));
  });

  it('upgrades days the 30-day view has cached hourly', async () => {
    for (const d of ['2026-12-19', '2026-12-20']) {
      server[`${d}-hourly.json`] = serverFile(d, HOUR_MS);
      server[`${d}.json`] = serverFile(d, QUARTER_MS);
    }
    await store.getRange(
      Date.parse('2026-12-19T12:00:00Z'),
      Date.parse('2026-12-20T12:00:00Z'),
      true,
      'hourly'
    );

    expect(await store.getDay('2026-12-20')).toHaveLength(96);
  });

  it('serves a loaded day from the device cache', async () => {
    server['2026-12-19.json'] = serverFile('2026-12-19', QUARTER_MS);
    server['2026-12-20.json'] = serverFile('2026-12-20', QUARTER_MS);
    await store.getDay('2026-12-20');
    const count = requested().length;

    const offline = new HistoricalDataStore();
    expect(await offline.getDay('2026-12-20')).toHaveLength(96);
    expect(requested()).toHaveLength(count);
  });

  it('tries again after a network error', async () => {
    (global.fetch as jest.Mock).mockRejectedValue(new Error('offline'));
    expect(await store.getDay('2026-12-20')).toEqual([]);

    (global.fetch as jest.Mock).mockImplementation(async () => ({
      ok: true,
      json: async () => serverFile('2026-12-20', QUARTER_MS),
    }));
    expect((await store.getDay('2026-12-20')).length).toBeGreaterThan(90);
  });

  it('does not ask the server for files that cannot exist yet', async () => {
    await store.getDay('2027-01-02');
    expect(requested().filter(f => f.startsWith('2027-01-02'))).toEqual([]);
  });
});

describe('listDays', () => {
  it('lists server days, cached days and today, but no future ones', async () => {
    server['daily.json'] = {
      days: [
        ['2025-11-17', 80, 50],
        ['2026-12-31', 90, 60],
      ],
    };
    await store.recordSnapshot(
      ['2027-01-01', '2027-01-03'].map(d => ({
        timestamp: Date.parse(`${d}T12:00:00Z`),
        marketPrice: 1,
        renewableShare: 1,
      }))
    );
    expect(await store.listDays()).toEqual([
      '2025-11-17',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  it('offers the last 90 days while the server has no list yet', async () => {
    const days = await store.listDays();
    expect(days).toHaveLength(90);
    expect(days[0]).toBe('2026-10-05');
  });

  it('offers only cached days and today without a connection', async () => {
    (global.fetch as jest.Mock).mockRejectedValue(new Error('offline'));
    expect(await store.listDays()).toEqual(['2027-01-02']);
  });
});

describe('getDailyAverages', () => {
  it('returns one point per day, dated on that day in every European time zone', async () => {
    server['daily.json'] = {
      days: [
        ['2026-12-30', 80, 50],
        ['2026-12-31', 0, null],
      ],
    };
    const days = await store.getDailyAverages();
    expect(days.map(d => [d.marketPrice, d.renewableShare])).toEqual([
      [80, 50],
      [0, null],
    ]);
    expect(days[1].timestamp).toBe(Date.parse('2026-12-31T12:00:00Z'));
  });

  it('downloads the list only once', async () => {
    server['daily.json'] = { days: [] };
    await store.listDays();
    await store.getDailyAverages();
    expect(requested()).toEqual(['daily.json']);
  });

  it('is empty without a connection and tries again later', async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    expect(await store.getDailyAverages()).toEqual([]);
    server['daily.json'] = { days: [['2026-12-31', 1, 2]] };
    expect(await store.getDailyAverages()).toHaveLength(1);
  });
});
