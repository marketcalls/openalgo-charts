/**
 * The Bollinger Bands basis follows the chosen moving average, as the
 * reference's "Basis MA Type" does. The bands stay the source's own standard
 * deviation over the window, around whichever basis is drawn. Every expectation
 * is worked out from the formula, not read back from the descriptor.
 */
import { describe, it, expect } from 'vitest';
import { indicatorDefaults } from '../src/model/indicator-registry';
import type { IndicatorSettings } from '../src/model/indicator-registry';
import type { Bar } from '../src/model/bar';
import { BOLLINGER } from '../src/indicators/trend';

const settingsOf = (over: Record<string, unknown> = {}): IndicatorSettings =>
  ({ ...indicatorDefaults(BOLLINGER), ...over }) as IndicatorSettings;

const bars = (closes: readonly number[], volumes: readonly number[] = closes.map(() => 1)): Bar[] =>
  closes.map((c, i) => ({ time: 1700000000 + i * 60, open: c, high: c, low: c, close: c, volume: volumes[i] }));

// length 3 over [1, 2, 3, 10, 5]. The last window [3, 10, 5] has mean 6 and
// population variance (9 + 16 + 1) / 3, so the deviation is sqrt(26 / 3).
const closes = [1, 2, 3, 10, 5];
const dev = Math.sqrt(26 / 3);

describe('Bollinger Bands basis MA type', () => {
  it('offers the five reference averages and defaults to SMA', () => {
    const input = BOLLINGER.inputs.find((i) => i.key === 'maType');
    expect(input?.label).toBe('Basis MA Type');
    expect(input?.default).toBe('SMA');
    expect(input?.type === 'select' ? input.options.map((o) => o.value) : []).toEqual(
      ['SMA', 'EMA', 'SMMA (RMA)', 'WMA', 'VWMA'],
    );
  });

  it.each([
    // (3 + 10 + 5) / 3
    ['SMA', 6],
    // SMA seed (1 + 2 + 3) / 3 = 2, then alpha 1/2: 6, 5.5
    ['EMA', 5.5],
    // SMA seed 2, then alpha 1/3: 2 + 8/3 = 14/3, then 14/3 + (5 - 14/3) / 3
    ['SMMA (RMA)', 43 / 9],
    // (1*3 + 2*10 + 3*5) / 6
    ['WMA', 38 / 6],
  ])('draws a %s basis with the bands one deviation either side', (maType, basis) => {
    const out = BOLLINGER.calc(bars(closes), settingsOf({ length: 3, stdDev: 1, maType }), {});
    expect(out.basis[2]).not.toBeNull();
    expect(out.basis[4]).toBeCloseTo(basis, 12);
    expect(out.upper[4]).toBeCloseTo(basis + dev, 12);
    expect(out.lower[4]).toBeCloseTo(basis - dev, 12);
  });

  it('weights a VWMA basis by volume', () => {
    // (3*1 + 10*1 + 5*3) / (1 + 1 + 3)
    const out = BOLLINGER.calc(bars(closes, [1, 1, 1, 1, 3]), settingsOf({ length: 3, stdDev: 1, maType: 'VWMA' }), {});
    expect(out.basis[4]).toBeCloseTo(28 / 5, 12);
    expect(out.upper[4]).toBeCloseTo(28 / 5 + dev, 12);
  });

  it('keeps the SMA basis when the setting is absent, as saved charts have it', () => {
    const { maType: _omit, ...older } = settingsOf({ length: 3, stdDev: 1 });
    const out = BOLLINGER.calc(bars(closes), older as IndicatorSettings, {});
    expect(out.basis[4]).toBeCloseTo(6, 12);
  });

  const live = (maType: string) => {
    const data = bars(Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 3) * 5 + i * 0.1));
    const s = settingsOf({ maType });
    const store = {};
    const held = BOLLINGER.calc(data, s, store);
    const next = data.slice();
    next[59] = { ...data[59], close: data[59].close * 1.02, high: data[59].close * 1.02 };
    return { held, full: BOLLINGER.calc(next, s, {}), tail: BOLLINGER.calcTail!(next, s, 59, held, store) };
  };

  it.each(['SMA', 'WMA', 'VWMA'])('agrees with a full calc when a live tick reruns one %s window', (maType) => {
    const { held, full, tail } = live(maType);
    expect(tail).not.toBeNull();
    for (const key of Object.keys(full)) expect([...held[key].slice(0, 59), ...tail![key]]).toEqual(full[key]);
  });

  it.each(['EMA', 'SMMA (RMA)'])('computes a %s basis again in full, since it carries every bar before it', (maType) => {
    expect(live(maType).tail).toBeNull();
  });
});
