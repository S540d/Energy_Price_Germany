/**
 * Tests für die UI-Bausteine Button, Badge, Chip und KpiCard (#546).
 */
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { Button } from '../Button';
import { Badge } from '../Badge';
import { Chip } from '../Chip';
import { KpiCard } from '../KpiCard';
import type { ThemeColors } from '../../../utils/theme';

const colors = {
  primary: '#007AFF',
  disabled: '#AAAAAA',
  surface: '#F5F5F5',
} as unknown as ThemeColors;

// jest.setup.js mockt StyleSheet.flatten als Identität – daher eigenes Abflachen.
function flatten(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
  return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

function styleOf(node: { props: { style?: unknown } }) {
  return flatten(node.props.style);
}

/** Nächster Vorfahr (inkl. Element selbst), dessen Style `match` erfüllt. */
function findStyledAncestor(
  start: unknown,
  match: (s: Record<string, unknown>) => boolean
): Record<string, unknown> | undefined {
  let node = start as { props: { style?: unknown }; parent: unknown } | null;
  while (node) {
    const s = styleOf(node);
    if (match(s)) return s;
    node = node.parent as typeof node;
  }
  return undefined;
}

describe('Button', () => {
  it('rendert das Label und ruft onPress auf', () => {
    const onPress = jest.fn();
    const { getByText } = render(
      <Button onPress={onPress} colors={colors}>
        Speichern
      </Button>
    );
    fireEvent.press(getByText('Speichern'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('reicht disabled an Pressable weiter', () => {
    // Pressable ist in jest.setup.js ein String-Host, der disabled nicht selbst
    // auswertet – geprüft wird deshalb die weitergereichte Prop.
    const { UNSAFE_getByType } = render(
      <Button onPress={jest.fn()} colors={colors} disabled>
        Speichern
      </Button>
    );
    expect(UNSAFE_getByType('Pressable' as never).props.disabled).toBe(true);
  });

  it('filled: weißer Text; outlined: Primärfarbe; disabled: Disabled-Farbe', () => {
    const { getByText, rerender } = render(
      <Button onPress={jest.fn()} colors={colors} variant="filled">
        A
      </Button>
    );
    expect(styleOf(getByText('A')).color).toBe('#FFFFFF');

    rerender(
      <Button onPress={jest.fn()} colors={colors} variant="outlined">
        A
      </Button>
    );
    expect(styleOf(getByText('A')).color).toBe(colors.primary);

    rerender(
      <Button onPress={jest.fn()} colors={colors} variant="ghost" disabled>
        A
      </Button>
    );
    expect(styleOf(getByText('A')).color).toBe(colors.disabled);
  });

  it('übernimmt Schriftgröße je size und eigenen textStyle', () => {
    const { getByText } = render(
      <Button onPress={jest.fn()} colors={colors} size="large" textStyle={{ letterSpacing: 2 }}>
        Groß
      </Button>
    );
    const style = styleOf(getByText('Groß'));
    expect(style.fontSize).toBe(16);
    expect(style.letterSpacing).toBe(2);
  });

  it('überträgt flex/width aus style auf die innere Fläche', () => {
    const { getByText } = render(
      <Button onPress={jest.fn()} colors={colors} style={{ flex: 1, width: 120 }}>
        Breit
      </Button>
    );
    // Innere Animated.View: trägt die Variant-Styles (borderRadius) plus Sizing
    const inner = findStyledAncestor(getByText('Breit').parent, s => s.borderRadius !== undefined);
    expect(inner).toMatchObject({ flex: 1, width: 120 });
  });

  it('reagiert auf pressIn/pressOut ohne Fehler (Scale-Animation)', () => {
    const { getByText } = render(
      <Button onPress={jest.fn()} colors={colors}>
        Tippen
      </Button>
    );
    expect(() => {
      fireEvent(getByText('Tippen'), 'pressIn');
      fireEvent(getByText('Tippen'), 'pressOut');
    }).not.toThrow();
  });
});

describe('Badge', () => {
  it('zeigt Label mit Standard-Textfarbe und Accessibility-Label', () => {
    const { getByText, getByLabelText } = render(
      <Badge label="Günstig" backgroundColor="#16A34A" accessibilityLabel="Preis ist günstig" />
    );
    expect(styleOf(getByText('Günstig')).color).toBe('#FFFFFF');
    expect(getByLabelText('Preis ist günstig')).toBeTruthy();
  });

  it('übernimmt eine eigene Textfarbe', () => {
    const { getByText } = render(<Badge label="X" backgroundColor="#000" textColor="#123456" />);
    expect(styleOf(getByText('X')).color).toBe('#123456');
  });

  it('räumt die Animation beim Unmount auf', () => {
    const { unmount } = render(<Badge label="X" backgroundColor="#000" />);
    expect(() => unmount()).not.toThrow();
  });
});

describe('Chip', () => {
  it('ohne onPress: nur Anzeige', () => {
    const { getByText } = render(<Chip label="12:00" backgroundColor="#eee" textColor="#111" />);
    expect(styleOf(getByText('12:00')).color).toBe('#111');
  });

  it('mit onPress: tippbar inkl. pressIn/pressOut', () => {
    const onPress = jest.fn();
    const { getByText } = render(
      <Chip label="Heute" backgroundColor="#eee" textColor="#111" onPress={onPress} />
    );
    fireEvent(getByText('Heute'), 'pressIn');
    fireEvent(getByText('Heute'), 'pressOut');
    fireEvent.press(getByText('Heute'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('KpiCard', () => {
  const base = {
    label: 'Jetzt',
    unit: ' ¢',
    avgLabel: 'Tages-Ø',
    accentColor: '#eab308',
    isDark: false,
    surfaceColor: '#fff',
    labelColor: '#666',
  };

  it('formatiert Wert und Mittelwert mit einer Nachkommastelle', () => {
    const { getByText } = render(<KpiCard {...base} value={12.345} avg={9.96} />);
    expect(getByText('12.3 ¢')).toBeTruthy();
    expect(getByText('Tages-Ø 10.0 ¢')).toBeTruthy();
  });

  it('zeigt „--“ ohne Wert und blendet Mittelwert ohne avg aus', () => {
    const { getByText, queryByText } = render(<KpiCard {...base} value={null} avg={undefined} />);
    expect(getByText('--')).toBeTruthy();
    expect(queryByText(/Tages-Ø/)).toBeNull();
  });

  it('zeigt eine optionale Notiz', () => {
    const { getByText } = render(<KpiCard {...base} value={1} avg={1} note="Ortswert" />);
    expect(getByText('Ortswert')).toBeTruthy();
  });

  it('Dark Mode nutzt halbtransparenten Hintergrund, Nicht-Hex-Akzent keinen Rand', () => {
    const { getByText } = render(
      <KpiCard {...base} value={1} avg={null} isDark accentColor="rgb(1,2,3)" />
    );
    const card = findStyledAncestor(getByText('Jetzt').parent, s => s.borderRadius === 20);
    expect(card).toMatchObject({
      backgroundColor: 'rgba(255,255,255,0.04)',
      borderColor: 'transparent',
    });
  });
});
