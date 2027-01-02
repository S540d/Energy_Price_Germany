import { eurPerMwhToCtPerKwh } from './priceUnits';

/** Below this |r| no effect is claimed. */
export const MIN_CORRELATION = 0.3;

interface CorrelationItem {
  marketPrice: number | null;
  renewableShare: number | null;
  isMarketPriceInterpolated?: boolean;
  isRenewableShareInterpolated?: boolean;
}

/** Measured pairs only: x = renewable share in %, y = market price in ct/kWh. */
export function correlationPoints<T extends CorrelationItem>(
  data: T[]
): { x: number; y: number; item: T }[] {
  return data.flatMap(item =>
    item.marketPrice === null ||
    item.renewableShare === null ||
    item.isMarketPriceInterpolated ||
    item.isRenewableShareInterpolated
      ? []
      : [{ x: item.renewableShare, y: eurPerMwhToCtPerKwh(item.marketPrice), item }]
  );
}

/** Least-squares line and Pearson's r; null if x does not vary. */
export function linearFit(
  points: { x: number; y: number }[]
): { slope: number; intercept: number; r: number } | null {
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
  const meanX = mean(points.map(p => p.x));
  const meanY = mean(points.map(p => p.y));
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const { x, y } of points) {
    sxx += (x - meanX) ** 2;
    syy += (y - meanY) ** 2;
    sxy += (x - meanX) * (y - meanY);
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return { slope, intercept: meanY - slope * meanX, r: syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy) };
}
