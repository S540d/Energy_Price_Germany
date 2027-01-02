import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  useColorScheme,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useLanguageContext } from '../context/LanguageContext';
import { getThemeColors } from '../utils/theme';
import { useSettingsContext } from '../context/SettingsContext';
import {
  dayStringFromTimestamp,
  historicalDataStoreForCountry,
} from '../services/historicalDataStore';
import { addDays } from '../utils/calendarDays';
import { correlationPoints, linearFit, MIN_CORRELATION } from '../utils/correlation';
import { aggregateEnergyData } from '../utils/dataAggregation';
import {
  computeHistoricalStats,
  computePeriodComparison,
  type SeriesStat,
  type SeriesComparison,
} from '../utils/historicalStats';
import type { EnergyData } from '../utils/metrics';
import { COUNTRIES, type CountryCode } from '../utils/countries';
import { DayPicker } from './DayPicker';
import { CorrelationScatterChart } from './charts/CorrelationScatterChart';
import { PriceBarChart } from './charts/PriceBarChart';
import { RenewableBarChart } from './charts/RenewableBarChart';

type TimeRange = 'day' | '48h' | '7d' | '30d' | '90d' | '1y';

const SCREEN_PADDING = 16;
const ACTIVE_RANGE_TEXT_COLOR = '#fff';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const RANGE_WINDOW_MS: Record<Exclude<TimeRange, 'day'>, number> = {
  '48h': 2 * DAY_MS,
  '7d': 7 * DAY_MS,
  '30d': 30 * DAY_MS,
  '90d': 90 * DAY_MS,
  '1y': 365 * DAY_MS,
};

// Aggregations-Bucket je Zeitbereich (0 = volle 15-min-Auflösung)
const RANGE_BUCKET_MS: Record<TimeRange, number> = {
  day: 0,
  '48h': HOUR_MS,
  '7d': HOUR_MS,
  '30d': DAY_MS,
  '90d': DAY_MS,
  '1y': 7 * DAY_MS,
};

/** Diese Zeiträume kommen als Tagesmittel aus einer einzigen Datei. */
const isLongRange = (range: TimeRange) => range === '90d' || range === '1y';
/** Darunter wäre der Vergleich mit der Vorperiode irreführend. */
const MIN_PREVIOUS_COVERAGE = 0.8;

interface HistoricalDataViewProps {
  visible: boolean;
  onClose: () => void;
  /** Aktuelle (Live-)Daten aus dem Hauptscreen für den jüngsten Zeitraum. */
  liveData: EnergyData[];
  gridFees: number;
  /** Aktives Land – steuert, aus welchem länder-namespaced Store gelesen wird. */
  country: CountryCode;
}

/**
 * Vollbild-Ansicht für historische Daten (Issues #1, #3, #307).
 * Zeitbereich-Auswahl + Preis-/Erneuerbaren-Chart aus dem Gerätecache
 * (mit Server-Fallback) + Statistik-Übersicht.
 */
export function HistoricalDataView({
  visible,
  onClose,
  liveData,
  gridFees,
  country,
}: HistoricalDataViewProps) {
  const { t, language } = useLanguageContext();
  const { theme } = useSettingsContext();
  const systemTheme = useColorScheme();
  const colors = useMemo(() => getThemeColors(theme, systemTheme || 'light'), [theme, systemTheme]);

  const [timeRange, setTimeRange] = useState<TimeRange>('day');
  /** Gewählter Kalendertag; null = heute. */
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [availableDays, setAvailableDays] = useState<string[]>([]);
  const [rangeData, setRangeData] = useState<EnergyData[]>([]);
  const [previousData, setPreviousData] = useState<EnergyData[]>([]);
  const [loading, setLoading] = useState(false);

  const { timezone } = COUNTRIES[country];
  const today = dayStringFromTimestamp(Date.now(), timezone);
  const day = pickedDay ?? today;

  // Beim Öffnen und bei Länderwechsel wieder mit heute beginnen
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setPickedDay(null);
    setAvailableDays([]);
    historicalDataStoreForCountry(country)
      .listDays()
      .then(days => {
        if (!cancelled) setAvailableDays(days);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, country]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;

    async function loadDay() {
      setLoading(true);
      const store = historicalDataStoreForCountry(country);
      const withLive = (stored: EnergyData[], date: string) => {
        const live = liveData.filter(d => dayStringFromTimestamp(d.timestamp, timezone) === date);
        return mergeByTimestamp(stored, live);
      };
      // Nacheinander: beide Tage teilen sich eine Server-Datei
      const current = withLive(await store.getDay(day), day);
      const dayBefore = addDays(day, -1);
      const previous = withLive(await store.getDay(dayBefore), dayBefore);
      if (cancelled) return;
      setRangeData(current);
      setPreviousData(previous);
      setLoading(false);
    }

    async function loadRange(range: Exclude<TimeRange, 'day'>) {
      setLoading(true);
      const now = Date.now();
      const window = RANGE_WINDOW_MS[range];
      const from = now - window;
      const prevFrom = from - window;

      // Aktuelle Periode (Cache + Server-Fallback) und Vorperiode parallel laden,
      // aus dem länder-namespaced Store des aktiven Landes.
      // 30d nutzt die vorab-aggregierte stündliche Server-Variante für neu
      // nachgeladene Tage, da dieser Bereich ohnehin auf Tages-Buckets
      // aggregiert dargestellt wird (#334) – spart Downloadvolumen.
      const resolution = range === '30d' ? 'hourly' : 'raw';
      const store = historicalDataStoreForCountry(country);
      const [historical, previousHistorical] = await Promise.all([
        store.getRange(from, now, true, resolution),
        store.getRange(prevFrom, from, true, resolution),
      ]);
      if (cancelled) return;

      // Cache + Live mergen (Live gewinnt per Timestamp), nur ab "from".
      const merged = mergeByTimestamp(historical, liveData).filter(d => d.timestamp >= from);

      // Vorperiode: [prevFrom, from) – Grenze "from" gehört zur aktuellen Periode
      const previous = previousHistorical
        .filter(d => d.timestamp >= prevFrom && d.timestamp < from)
        .sort((a, b) => a.timestamp - b.timestamp);

      setRangeData(merged);
      setPreviousData(previous);
      setLoading(false);
    }

    async function loadLongRange(range: '90d' | '1y') {
      setLoading(true);
      const days = await historicalDataStoreForCountry(country).getDailyAverages();
      if (cancelled) return;
      const window = RANGE_WINDOW_MS[range];
      const from = Date.now() - window;
      const current = days.filter(d => d.timestamp >= from);
      const previous = days.filter(d => d.timestamp >= from - window && d.timestamp < from);
      setRangeData(current);
      setPreviousData(previous.length >= current.length * MIN_PREVIOUS_COVERAGE ? previous : []);
      setLoading(false);
    }

    if (timeRange === 'day') loadDay();
    else if (timeRange === '90d' || timeRange === '1y') loadLongRange(timeRange);
    else loadRange(timeRange);
    return () => {
      cancelled = true;
    };
  }, [visible, timeRange, day, liveData, country, timezone]);

  const displayData = useMemo(() => {
    const bucket = RANGE_BUCKET_MS[timeRange];
    return bucket > 0 ? aggregateEnergyData(rangeData, bucket) : rangeData;
  }, [rangeData, timeRange]);

  const stats = useMemo(() => computeHistoricalStats(rangeData), [rangeData]);
  const comparison = useMemo(
    () => computePeriodComparison(rangeData, previousData),
    [rangeData, previousData]
  );

  const hasCorrelation = timeRange !== 'day' && timeRange !== '48h';
  // Auf Viertelstunden verteilte Stundenpreise (aWATTar) gelten als interpoliert,
  // Stunden- und Tagesmittel sind trotzdem exakt – sie sollen mitzählen.
  const correlationData = useMemo(
    () =>
      (isLongRange(timeRange) ? rangeData : displayData).map(d => ({
        ...d,
        isMarketPriceInterpolated: false,
      })),
    [timeRange, rangeData, displayData]
  );
  const correlationInsight = useMemo(() => {
    const fit = linearFit(correlationPoints(correlationData));
    if (!fit) return undefined;
    if (Math.abs(fit.r) < MIN_CORRELATION) return t.correlationNoEffect;
    return (fit.slope < 0 ? t.correlationEffectLess : t.correlationEffectMore).replace(
      '{amount}',
      Math.abs(fit.slope * 10).toLocaleString(language === 'de' ? 'de-DE' : 'en-US', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })
    );
  }, [correlationData, t, language]);

  const priceLabels = {
    yAxis: t.pricePerKwh,
    now: t.now,
    average: t.average,
    marketPrice: t.marketPrice,
    gridFeesAndTaxes: t.gridFeesAndTaxes,
    interpolated: t.interpolated,
    tooltipMarketPrice: t.tooltipMarketPrice,
    tooltipGridFees: t.tooltipGridFees,
    tooltipEndCustomer: t.tooltipEndCustomer,
  };

  const renewableLabels = {
    yAxis: t.renewablePercent,
    now: t.now,
    average: t.average,
  };

  const comparisonTitle = timeRange === 'day' ? t.historyStatVsPrevDay : t.historyStatVsPrev;

  if (!visible) return null;

  const ranges: TimeRange[] = ['day', '48h', '7d', '30d', '90d', '1y'];
  const rangeLabel: Record<TimeRange, string> = {
    day: t.historyRangeDay,
    '48h': t.historyRange48h,
    '7d': t.historyRange7d,
    '30d': t.historyRange30d,
    '90d': t.historyRange90d,
    '1y': t.historyRange1y,
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['top', 'bottom', 'left', 'right']}
    >
      <StatusBar style={colors.background === '#000000' ? 'light' : 'dark'} />

      {/* Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: colors.surface, borderBottomColor: colors.gridLine },
        ]}
      >
        <TouchableOpacity onPress={onClose} style={styles.backButton}>
          <Text style={[styles.backButtonText, { color: colors.text }]}>←</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>{t.historyViewTitle}</Text>
        <View style={styles.backButton} />
      </View>

      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollViewContent}>
        {/* Time range selector (#1) */}
        <View style={styles.rangeRow}>
          {ranges.map(r => (
            <TouchableOpacity
              key={r}
              style={[
                styles.rangeButton,
                { backgroundColor: timeRange === r ? colors.primary : colors.gridLine },
              ]}
              onPress={() => setTimeRange(r)}
              accessibilityRole="button"
            >
              <Text
                style={[
                  styles.rangeButtonText,
                  { color: timeRange === r ? ACTIVE_RANGE_TEXT_COLOR : colors.text },
                ]}
              >
                {rangeLabel[r]}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {timeRange === 'day' && (
          <DayPicker
            day={day}
            today={today}
            availableDays={availableDays}
            onChange={setPickedDay}
            colors={colors}
          />
        )}

        {loading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : displayData.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.surface }]}>
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              {isLongRange(timeRange)
                ? t.historyLongEmpty
                : timeRange === 'day'
                  ? t.historyDayEmpty
                  : t.historyEmpty}
            </Text>
          </View>
        ) : (
          <>
            {/* Statistics (#3) */}
            <View style={[styles.statsCard, { backgroundColor: colors.surface }]}>
              <Text style={[styles.statsTitle, { color: colors.text }]}>
                {t.historyStatsTitle}
                {isLongRange(timeRange) && ` (${t.historyDailyAverages})`}
              </Text>
              <StatBlock
                title={t.historyPriceSection}
                stat={stats.price}
                comparison={comparison.price}
                comparisonTitle={comparisonTitle}
                unit="¢"
                colors={colors}
                t={t}
              />
              <StatBlock
                title={t.historyRenewableSection}
                stat={stats.renewable}
                comparison={comparison.renewable}
                comparisonTitle={comparisonTitle}
                unit="%"
                colors={colors}
                t={t}
              />
            </View>

            {/* Charts */}
            <View style={styles.chartBlock}>
              <PriceBarChart
                title={t.priceTitle}
                data={displayData}
                backgroundColor={colors.surface}
                textColor={colors.text}
                gridColor={colors.gridLine}
                colors={colors}
                labels={priceLabels}
                gridFees={gridFees}
                showLegend={false}
                accentColor={colors.accentAmber}
              />
            </View>

            <View style={styles.chartBlock}>
              <RenewableBarChart
                title={t.renewableTitle}
                data={displayData}
                backgroundColor={colors.surface}
                textColor={colors.text}
                gridColor={colors.gridLine}
                colors={colors}
                labels={renewableLabels}
                dataKey="renewableShare"
                showLegend={false}
                accentColor={colors.accentGreen}
              />
            </View>

            {hasCorrelation && (
              <View style={styles.chartBlock}>
                <CorrelationScatterChart
                  title={t.correlationTitle}
                  subtitle={timeRange === '7d' ? undefined : t.correlationDailyPoints}
                  data={correlationData}
                  colorBy={
                    isLongRange(timeRange) ? 'age' : timeRange === '30d' ? 'none' : 'timeOfDay'
                  }
                  insightText={correlationInsight}
                  backgroundColor={colors.surface}
                  textColor={colors.text}
                  gridColor={colors.gridLine}
                  colors={colors}
                  labels={{
                    yAxisPrice: t.pricePerKwh,
                    xAxisRenewables: t.renewablePercent,
                    night: t.night,
                    morningEvening: t.morningEvening,
                    day: t.day,
                  }}
                />
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Führt beide Reihen zusammen, `newer` gewinnt je Zeitstempel. */
function mergeByTimestamp(older: EnergyData[], newer: EnergyData[]): EnergyData[] {
  const map = new Map([...older, ...newer].map(d => [d.timestamp, d]));
  return Array.from(map.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function trendLabel(stat: SeriesStat, t: Record<string, string>): string {
  if (stat.trend === 'up') return `↑ ${t.historyTrendUp}`;
  if (stat.trend === 'down') return `↓ ${t.historyTrendDown}`;
  return `→ ${t.historyTrendFlat}`;
}

/** "↑ +2.3 ¢ (+12.5%)" – Veränderung des Durchschnitts ggü. Vorperiode (#311). */
function comparisonLabel(c: SeriesComparison, unit: string): string {
  const arrow = c.direction === 'up' ? '↑' : c.direction === 'down' ? '↓' : '→';
  const absSign = c.deltaAbs >= 0 ? '+' : '-';
  const absStr = `${absSign}${Math.abs(c.deltaAbs).toFixed(1)} ${unit}`;
  if (c.deltaPct === null) return `${arrow} ${absStr}`;
  const pctSign = c.deltaPct >= 0 ? '+' : '-';
  return `${arrow} ${absStr} (${pctSign}${Math.abs(c.deltaPct).toFixed(1)}%)`;
}

interface StatBlockProps {
  title: string;
  stat: SeriesStat | null;
  comparison: SeriesComparison | null;
  comparisonTitle: string;
  unit: string;
  colors: ReturnType<typeof getThemeColors>;
  t: Record<string, string>;
}

function StatBlock({ title, stat, comparison, comparisonTitle, unit, colors, t }: StatBlockProps) {
  if (!stat) return null;
  const fmt = (v: number) => `${v.toFixed(1)} ${unit}`;
  const rows: Array<[string, string]> = [
    [t.metricAvg, fmt(stat.avg)],
    [t.metricMin, fmt(stat.min.value)],
    [t.metricMax, fmt(stat.max.value)],
    [t.historyStatMedian, fmt(stat.median)],
    [t.historyStatTrend, trendLabel(stat, t)],
  ];
  if (comparison) {
    rows.push([comparisonTitle, comparisonLabel(comparison, unit)]);
  }
  return (
    <View style={styles.statBlock}>
      <Text style={[styles.statBlockTitle, { color: colors.textSecondary }]}>{title}</Text>
      {rows.map(([label, value]) => (
        <View key={label} style={styles.statRow}>
          <Text style={[styles.statLabel, { color: colors.textTertiary }]}>{label}</Text>
          <Text style={[styles.statValue, { color: colors.text }]}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 2000,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    flex: 1,
    textAlign: 'center',
  },
  backButton: {
    padding: 8,
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  backButtonText: {
    fontSize: 24,
    fontWeight: '500',
  },
  scrollView: {
    flex: 1,
  },
  scrollViewContent: {
    padding: SCREEN_PADDING,
    gap: 16,
  },
  rangeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  rangeButton: {
    flexGrow: 1,
    flexBasis: 100,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  rangeButtonText: {
    fontSize: 13,
    fontWeight: '600',
  },
  centered: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  emptyCard: {
    padding: 20,
    borderRadius: 12,
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
  },
  statsCard: {
    padding: 16,
    borderRadius: 12,
    gap: 16,
  },
  statsTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  statBlock: {
    gap: 6,
  },
  statBlockTitle: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  statRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  statLabel: {
    fontSize: 13,
  },
  statValue: {
    fontSize: 13,
    fontWeight: '600',
  },
  // Charts rechnen mit der vollen Bildschirmbreite (useChartDimensions)
  chartBlock: {
    marginHorizontal: -SCREEN_PADDING,
  },
});
