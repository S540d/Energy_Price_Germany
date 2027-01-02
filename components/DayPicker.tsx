import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useLanguageContext } from '../context/LanguageContext';
import type { ThemeColors } from '../utils/theme';
import {
  addDays,
  addMonths,
  formatDay,
  formatMonth,
  monthCells,
  weekdayNames,
} from '../utils/calendarDays';

const SELECTED_TEXT_COLOR = '#fff';

interface DayPickerProps {
  /** Selected day, YYYY-MM-DD. */
  day: string;
  today: string;
  /** Days with data, ascending; empty while still loading. */
  availableDays: string[];
  onChange: (day: string) => void;
  colors: ThemeColors;
}

/** ‹ date › – arrows go to the neighbouring day with data, the date opens a month calendar. */
export function DayPicker({ day, today, availableDays, onChange, colors }: DayPickerProps) {
  const { t, language } = useLanguageContext();
  /** Month shown in the calendar; null = closed. */
  const [month, setMonth] = useState<string | null>(null);

  const earlier = availableDays.filter(d => d < day);
  const previous = availableDays.length ? earlier[earlier.length - 1] : addDays(day, -1);
  const next = availableDays.find(d => d > day) ?? (day < today ? today : undefined);
  const firstMonth = (availableDays[0] ?? today).slice(0, 7);

  const select = (selected: string) => {
    setMonth(null);
    onChange(selected);
  };

  const arrow = (symbol: string, label: string, onPress: (() => void) | undefined) => (
    <TouchableOpacity
      onPress={onPress}
      disabled={!onPress}
      style={[styles.arrow, !onPress && styles.disabled]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !onPress }}
    >
      <Text style={[styles.arrowText, { color: colors.text }]}>{symbol}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={[styles.card, { backgroundColor: colors.surface }]}>
      <View style={styles.row}>
        {arrow('‹', t.historyPreviousDay, previous ? () => select(previous) : undefined)}
        <TouchableOpacity
          onPress={() => setMonth(month ? null : day.slice(0, 7))}
          style={styles.date}
          accessibilityRole="button"
          accessibilityHint={t.historyPickDay}
          accessibilityState={{ expanded: month !== null }}
        >
          <Text style={[styles.dateText, { color: colors.text }]}>{formatDay(day, language)}</Text>
          <Text style={{ color: colors.textSecondary }}>{month ? '▴' : '▾'}</Text>
        </TouchableOpacity>
        {arrow('›', t.historyNextDay, next ? () => select(next) : undefined)}
      </View>

      {month && (
        <View style={styles.calendar}>
          <View style={styles.row}>
            {arrow(
              '‹',
              t.historyPreviousMonth,
              month > firstMonth ? () => setMonth(addMonths(month, -1)) : undefined
            )}
            <Text style={[styles.monthText, { color: colors.text }]}>
              {formatMonth(month, language)}
            </Text>
            {arrow(
              '›',
              t.historyNextMonth,
              month < today.slice(0, 7) ? () => setMonth(addMonths(month, 1)) : undefined
            )}
          </View>
          <View style={styles.grid}>
            {weekdayNames(language).map(name => (
              <Text key={name} style={[styles.weekday, { color: colors.textSecondary }]}>
                {name}
              </Text>
            ))}
            {monthCells(month).map((cell, i) => {
              if (!cell) return <View key={`empty-${i}`} style={styles.cell} />;
              const enabled = cell === today || availableDays.includes(cell);
              const selected = cell === day;
              return (
                <TouchableOpacity
                  key={cell}
                  onPress={() => select(cell)}
                  disabled={!enabled}
                  style={[
                    styles.cell,
                    selected && { backgroundColor: colors.primary },
                    !enabled && styles.disabled,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={formatDay(cell, language)}
                  accessibilityState={{ disabled: !enabled, selected }}
                >
                  <Text
                    style={[
                      styles.cellText,
                      { color: selected ? SELECTED_TEXT_COLOR : colors.text },
                      cell === today && styles.today,
                    ]}
                  >
                    {Number(cell.slice(8))}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    paddingHorizontal: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  arrow: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowText: {
    fontSize: 26,
    lineHeight: 30,
  },
  disabled: {
    opacity: 0.3,
  },
  date: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateText: {
    fontSize: 15,
    fontWeight: '600',
  },
  calendar: {
    paddingBottom: 8,
  },
  monthText: {
    flex: 1,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '600',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  weekday: {
    width: `${100 / 7}%`,
    textAlign: 'center',
    fontSize: 12,
    paddingBottom: 4,
  },
  cell: {
    width: `${100 / 7}%`,
    height: 44,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellText: {
    fontSize: 15,
  },
  today: {
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
});
