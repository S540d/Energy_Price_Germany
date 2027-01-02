import { correlationPoints, linearFit } from './correlation';

const point = (renewableShare: number | null, marketPrice: number | null, extra = {}) => ({
  timestamp: 0,
  renewableShare,
  marketPrice,
  ...extra,
});

describe('linearFit', () => {
  it('finds slope, intercept and correlation', () => {
    const fit = linearFit([0, 10, 20].map(x => ({ x, y: 20 - 0.5 * x })));
    expect(fit?.slope).toBeCloseTo(-0.5);
    expect(fit?.intercept).toBeCloseTo(20);
    expect(fit?.r).toBeCloseTo(-1);
  });

  it('has no result without variation in x', () => {
    expect(linearFit([])).toBeNull();
    expect(
      linearFit([
        { x: 5, y: 1 },
        { x: 5, y: 2 },
      ])
    ).toBeNull();
  });

  it('reports no correlation for a constant price', () => {
    expect(
      linearFit([
        { x: 1, y: 3 },
        { x: 2, y: 3 },
      ])?.r
    ).toBe(0);
  });
});

describe('correlationPoints', () => {
  it('uses only measured pairs and converts to ct/kWh', () => {
    const points = correlationPoints([
      point(50, 100),
      point(null, 100),
      point(50, null),
      point(50, 100, { isMarketPriceInterpolated: true }),
    ]);
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({ x: 50, y: 10 });
  });
});
