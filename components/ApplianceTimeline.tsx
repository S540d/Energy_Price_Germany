import React, { useMemo } from 'react';
import { View, Text, ScrollView, StyleSheet, useColorScheme } from 'react-native';
import { useLanguageContext } from '../context/LanguageContext';
import { getThemeColors } from '../utils/theme';
import { useSettingsContext } from '../context/SettingsContext';
import type { Appliance } from './CostCalculator';
import {
  buildColumns,
  buildHourSlots,
  columnSlots,
  findBestWindow,
  HOUR_MS,
  isInWindow,
  isSameLocalDay,
  priceWhenStartingNow,
  startOfHour,
} from '../utils/applianceWindow';
import type { ApplianceWindow, Column, PricePoint } from '../utils/applianceWindow';

interface ApplianceTimelineProps {
  appliances: Appliance[];
  priceData: PricePoint[];
  gridFees: number; // ct/kWh
}

interface ApplianceResult {
  appliance: Appliance;
  /** Null if the known prices contain no gapless window of the required length. */
  runWindow: ApplianceWindow | null;
  savingsEuro: number;
  bestCost: number | null;
}

const HOUR_CELL_WIDTH = 36;
const GAP_CELL_WIDTH = 20;
const ROW_LABEL_WIDTH = 130;

const formatCost = (euro: number) =>
  euro < 0.1 ? `${(euro * 100).toFixed(0)}¢` : `${euro.toFixed(2)}€`;

const twoDigits = (hour: number) => hour.toString().padStart(2, '0');

const columnWidth = (column: Column) => (column.type === 'gap' ? GAP_CELL_WIDTH : HOUR_CELL_WIDTH);

const columnInWindow = (column: Column | undefined, runWindow: ApplianceWindow | null) =>
  column !== undefined && columnSlots(column).some(slot => isInWindow(slot, runWindow));

/** Consecutive columns of the same day, for the day header above the hours. */
function groupByDay(columns: Column[]): { startMs: number; width: number }[] {
  const days: { startMs: number; width: number }[] = [];
  for (const column of columns) {
    const { startMs } = columnSlots(column)[0];
    const day = days[days.length - 1];
    if (day && isSameLocalDay(day.startMs, startMs)) day.width += columnWidth(column);
    else days.push({ startMs, width: columnWidth(column) });
  }
  return days;
}

function ApplianceTimelineComponent({ appliances, priceData, gridFees }: ApplianceTimelineProps) {
  const { t, language } = useLanguageContext();
  const { theme } = useSettingsContext();
  const systemTheme = useColorScheme();
  const colors = useMemo(() => getThemeColors(theme, systemTheme || 'light'), [theme, systemTheme]);

  // Start of the current hour in ms – used to filter out past timestamps correctly
  // across multi-day rolling data windows (prevents yesterday's 18:00 from being
  // treated as a future slot when currentHour is also 18).
  const currentHourStartMs = useMemo(() => startOfHour(Date.now()), []);

  const slots = useMemo(
    () => buildHourSlots(priceData, gridFees, currentHourStartMs),
    [priceData, gridFees, currentHourStartMs]
  );

  const results: ApplianceResult[] = useMemo(
    () =>
      appliances.map(appliance => {
        const runWindow = findBestWindow(slots, appliance.durationHours);
        const priceNow = priceWhenStartingNow(slots, appliance.durationHours, currentHourStartMs);
        const toEuro = (ctPerKwh: number) => (appliance.kwh * ctPerKwh) / 100;

        return {
          appliance,
          runWindow,
          bestCost: runWindow && toEuro(runWindow.avgPrice),
          savingsEuro: runWindow && priceNow !== null ? toEuro(priceNow - runWindow.avgPrice) : 0,
        };
      }),
    [slots, appliances, currentHourStartMs]
  );

  const columns = useMemo(
    () =>
      buildColumns(
        slots,
        results.map(r => r.runWindow)
      ),
    [slots, results]
  );
  const days = useMemo(() => groupByDay(columns), [columns]);

  const dayLabel = (ms: number) => {
    if (isSameLocalDay(ms, currentHourStartMs)) return t.costTimelineToday;
    const tomorrow = new Date(currentHourStartMs);
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (isSameLocalDay(ms, tomorrow.getTime())) return t.costTimelineTomorrow;
    return new Date(ms).toLocaleDateString(language === 'de' ? 'de-DE' : 'en-US', {
      weekday: 'short',
    });
  };

  const windowLabel = ({ startMs, endMs }: ApplianceWindow) => {
    const clock = (ms: number) => `${twoDigits(new Date(ms).getHours())}:00`;
    // Name the end day only if the window really runs into it (ending at 00:00 does not).
    const endDay = isSameLocalDay(startMs, endMs - HOUR_MS) ? '' : `${dayLabel(endMs - HOUR_MS)} `;
    return `${dayLabel(startMs)} ${clock(startMs)} – ${endDay}${clock(endMs)}`;
  };

  if (slots.length === 0) return null;

  return (
    <View style={[styles.container, { backgroundColor: colors.surface }]}>
      <Text style={[styles.title, { color: colors.text }]}>{t.costTimeline}</Text>

      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View>
          {/* Day header */}
          <View style={styles.dayRow}>
            <View style={{ width: ROW_LABEL_WIDTH }} />
            {days.map((day, di) => (
              <Text
                key={day.startMs}
                style={[
                  styles.dayLabel,
                  { width: day.width, color: colors.textSecondary },
                  di > 0 && styles.daySeparator,
                  di > 0 && { borderLeftColor: colors.textTertiary },
                ]}
                numberOfLines={1}
              >
                {dayLabel(day.startMs)}
              </Text>
            ))}
          </View>

          {/* Header row */}
          <View style={styles.headerRow}>
            <View style={{ width: ROW_LABEL_WIDTH }} />
            {columns.map(col => {
              if (col.type === 'gap') {
                const first = col.slots[0];
                const last = col.slots[col.slots.length - 1];
                return (
                  <View key={first.startMs} style={styles.gapCell}>
                    <Text style={[styles.gapLabel, { color: colors.textTertiary }]}>
                      {twoDigits(first.hour)}–{twoDigits(last.hour)}
                    </Text>
                  </View>
                );
              }
              return (
                <View key={col.slot.startMs} style={styles.hourCell}>
                  <Text style={[styles.hourLabel, { color: colors.textTertiary }]}>
                    {twoDigits(col.slot.hour)}
                  </Text>
                </View>
              );
            })}
            <View style={styles.costCell} />
          </View>

          {/* Appliance rows */}
          {results.map(result => {
            const { appliance, runWindow, savingsEuro, bestCost } = result;
            const name = language === 'de' ? appliance.nameDE : appliance.nameEN;

            return (
              <View key={appliance.id} style={styles.applianceRow}>
                {/* Label */}
                <View style={[styles.rowLabel, { width: ROW_LABEL_WIDTH }]}>
                  <Text style={[styles.rowName, { color: colors.text }]} numberOfLines={2}>
                    {name}
                  </Text>
                  {runWindow && (
                    <Text style={[styles.rowWindow, { color: colors.success }]}>
                      {windowLabel(runWindow)}
                    </Text>
                  )}
                </View>
                {/* Columns */}
                {columns.map((col, ci) => {
                  const key = columnSlots(col)[0].startMs;
                  // Gap columns only hold hours that are in no recommended window at all
                  if (col.type === 'gap') return <View key={key} style={styles.gapCell} />;

                  const inWindow = isInWindow(col.slot, runWindow);
                  const roundLeft = inWindow && !columnInWindow(columns[ci - 1], runWindow);
                  const roundRight = inWindow && !columnInWindow(columns[ci + 1], runWindow);

                  return (
                    <View
                      key={key}
                      style={[
                        styles.hourCell,
                        inWindow && styles.windowBorder,
                        inWindow && {
                          backgroundColor: `${colors.success}30`,
                          borderColor: colors.success,
                        },
                        roundLeft && styles.windowRoundLeft,
                        roundRight && styles.windowRoundRight,
                      ]}
                    />
                  );
                })}
                {/* Cost column */}
                <View style={styles.costCell}>
                  <Text style={[styles.costAmount, { color: colors.text }]}>
                    {bestCost === null ? '–' : formatCost(bestCost)}
                    {savingsEuro > 0.001 && (
                      <Text style={{ color: colors.success }}>
                        {` (-${formatCost(savingsEuro)})`}
                      </Text>
                    )}
                  </Text>
                </View>
              </View>
            );
          })}

          {/* Legend */}
          <View style={styles.legend}>
            <View
              style={[
                styles.legendDot,
                { backgroundColor: `${colors.success}30`, borderColor: colors.success },
              ]}
            />
            <Text style={[styles.legendText, { color: colors.textSecondary }]}>
              {t.costTimelineRecommended}
            </Text>
            <Text style={[styles.legendSep, { color: colors.textTertiary }]}>·</Text>
            <Text style={[styles.legendText, { color: colors.textTertiary }]}>
              {t.costTimelineSave}
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

export const ApplianceTimeline = React.memo(ApplianceTimelineComponent);

const styles = StyleSheet.create({
  container: {
    borderRadius: 16,
    padding: 16,
    marginVertical: 10,
    gap: 12,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  applianceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    marginVertical: 3,
  },
  dayRow: {
    flexDirection: 'row',
  },
  dayLabel: {
    fontSize: 11,
    fontWeight: '600',
    paddingLeft: 4,
  },
  daySeparator: {
    borderLeftWidth: 1,
  },
  rowLabel: {
    justifyContent: 'center',
    paddingRight: 8,
  },
  rowWindow: {
    fontSize: 11,
    marginTop: 2,
  },
  rowName: {
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1,
  },
  hourCell: {
    width: HOUR_CELL_WIDTH,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  gapCell: {
    width: GAP_CELL_WIDTH,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  windowBorder: {
    borderTopWidth: 2,
    borderBottomWidth: 2,
  },
  windowRoundLeft: {
    borderLeftWidth: 2,
    borderTopLeftRadius: 6,
    borderBottomLeftRadius: 6,
  },
  windowRoundRight: {
    borderRightWidth: 2,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
  },
  hourLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
  gapLabel: {
    fontSize: 9,
    textAlign: 'center',
    lineHeight: 12,
  },
  legend: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 6,
  },
  legendDot: {
    width: 14,
    height: 14,
    borderRadius: 3,
    borderWidth: 1.5,
  },
  legendText: {
    fontSize: 13,
  },
  legendSep: {
    fontSize: 13,
    marginHorizontal: 2,
  },
  costCell: {
    width: 64,
    paddingLeft: 8,
    justifyContent: 'center',
  },
  costAmount: {
    fontSize: 12,
    fontWeight: '600',
  },
});
