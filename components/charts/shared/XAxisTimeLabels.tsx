import React from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import { useLanguageContext } from '../../../context/LanguageContext';
import { scaleToX } from './chartScale';

interface XAxisTimeLabelsProps {
  minTime: number;
  maxTime: number;
  timeRange: number;
  chartWidth: number;
  chartHeight: number;
  leftPadding: number;
  rightPadding: number;
  bottomPadding: number;
  textColor: string;
  /** Chart-specific base style (font size/weight) */
  labelStyle: StyleProp<TextStyle>;
}

const LABEL_INTERVAL_HOURS = 6;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Longer periods get dates instead of hours. */
const MAX_HOUR_LABEL_DAYS = 3;
const MAX_DATE_LABELS = 5;

/** X-axis labels: every 6 hours ("6h") or, for longer periods, a few dates ("27.12."). */
export function XAxisTimeLabels({
  minTime,
  maxTime,
  timeRange,
  chartWidth,
  chartHeight,
  leftPadding,
  rightPadding,
  bottomPadding,
  textColor,
  labelStyle,
}: XAxisTimeLabelsProps) {
  const { language } = useLanguageContext();
  const days = (maxTime - minTime) / DAY_MS;
  const showDates = days > MAX_HOUR_LABEL_DAYS;
  const stepDays = Math.ceil(days / MAX_DATE_LABELS);

  const labels: React.ReactElement[] = [];
  const current = new Date(minTime);
  if (showDates) {
    current.setHours(24, 0, 0, 0);
  } else {
    current.setHours(
      Math.ceil(current.getHours() / LABEL_INTERVAL_HOURS) * LABEL_INTERVAL_HOURS,
      0,
      0,
      0
    );
  }

  while (current.getTime() <= maxTime) {
    const timestamp = current.getTime();
    const x = scaleToX(timestamp, {
      domainMin: minTime,
      domainRange: timeRange,
      chartWidth,
      leftPadding,
      rightPadding,
    });

    labels.push(
      <Text
        key={`xlabel-${timestamp}`}
        style={[
          labelStyle,
          { left: x - 10, top: chartHeight - bottomPadding + 5, color: textColor },
        ]}
      >
        {showDates
          ? current.toLocaleDateString(language === 'de' ? 'de-DE' : 'en-US', {
              day: '2-digit',
              month: '2-digit',
            })
          : `${current.getHours()}h`}
      </Text>
    );

    if (showDates) current.setDate(current.getDate() + stepDays);
    else current.setHours(current.getHours() + LABEL_INTERVAL_HOURS);
  }

  return <>{labels}</>;
}
