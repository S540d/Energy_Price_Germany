import React from 'react';
import { render } from '@testing-library/react-native';
import { XAxisTimeLabels } from '../shared';
import { LanguageProvider } from '../../../context/LanguageContext';

const DAY = 24 * 60 * 60 * 1000;
const START = new Date(2026, 9, 1).getTime();

const labels = (days: number) => {
  const view = render(
    <LanguageProvider>
      <XAxisTimeLabels
        minTime={START}
        maxTime={START + days * DAY}
        timeRange={days * DAY}
        chartWidth={360}
        chartHeight={200}
        leftPadding={35}
        rightPadding={20}
        bottomPadding={35}
        textColor="#000"
        labelStyle={{}}
      />
    </LanguageProvider>
  );
  return view.UNSAFE_root.findAll(n => (n.type as unknown) === 'Text').map(n =>
    [n.props.children].flat().join('')
  );
};

it('labels hours for up to two days', () => {
  expect(labels(1)).toEqual(['0h', '6h', '12h', '18h', '0h']);
});

it.each([7, 30, 90, 365])('shows a few dates instead of hours for %i days', days => {
  const result = labels(days);
  expect(result.length).toBeGreaterThanOrEqual(3);
  expect(result.length).toBeLessThanOrEqual(6);
  result.forEach(label => expect(label).toMatch(/^\d{2}\/\d{2}$/));
});
