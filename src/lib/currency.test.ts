/**
 * @file: src/lib/currency.test.ts
 * @description:
 *   Тесты мультивалютного форматирования `formatMoney`, `formatCurrency` и
 *   `resolveCurrencyMeta` для RUB, KZT, USD и безопасного дефолта для старых
 *   ответов сервера без поля валюты (HQ-025).
 * @dependencies: vitest, @/lib/utils
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_MINOR_UNIT_DECIMALS,
  formatCurrency,
  formatMoney,
  resolveCurrencyMeta,
} from '@/lib/utils';

describe('formatMoney и resolveCurrencyMeta — RUB / KZT / USD', () => {
  it('форматирует RUB (0 знаков после запятой)', () => {
    expect(formatMoney(280, '₽', 0)).toBe('280 ₽');
    expect(formatMoney(280.6, '₽', 0)).toBe('281 ₽');
    expect(formatMoney(0, '₽', 0)).toBe('0 ₽');
  });

  it('форматирует KZT (₸, 0 знаков после запятой)', () => {
    expect(formatMoney(1500, '₸', 0)).toBe('1500 ₸');
    expect(formatMoney(1499.6, '₸', 0)).toBe('1500 ₸');
  });

  it('форматирует USD ($, 2 знака после запятой)', () => {
    expect(formatMoney(12.5, '$', 2)).toBe('12.50 $');
    expect(formatMoney(12.345, '$', 2)).toBe('12.35 $');
    expect(formatMoney(1.005, '$', 2)).toBe('1.01 $');
    expect(formatMoney(-4.2, '$', 2)).toBe('-4.20 $');
    expect(formatMoney(-0.001, '$', 2)).toBe('0.00 $');
  });

  it('безопасно подставляет ₽ и 0 знаков для старых ответов сервера без валюты', () => {
    expect(DEFAULT_CURRENCY_SYMBOL).toBe('₽');
    expect(DEFAULT_MINOR_UNIT_DECIMALS).toBe(0);
    expect(formatMoney(340)).toBe('340 ₽');
    expect(formatMoney(340, null, null)).toBe('340 ₽');
    expect(formatMoney(340, '   ', undefined)).toBe('340 ₽');
    expect(formatCurrency(340)).toBe('340 ₽');
    expect(formatCurrency(12.5, '$', 2)).toBe('12.50 $');
  });

  it('возвращает тире для null, undefined и NaN', () => {
    expect(formatMoney(null, '$', 2)).toBe('—');
    expect(formatMoney(undefined, '₸', 0)).toBe('—');
    expect(formatMoney(Number.NaN, '₽', 0)).toBe('—');
  });

  it('resolveCurrencyMeta выводит символ и точность по ISO-коду валюты', () => {
    expect(resolveCurrencyMeta()).toEqual({
      currency: 'RUB',
      currencySymbol: '₽',
      minorUnitDecimals: 0,
    });
    expect(resolveCurrencyMeta({ currency: 'KZT' })).toEqual({
      currency: 'KZT',
      currencySymbol: '₸',
      minorUnitDecimals: 0,
    });
    expect(resolveCurrencyMeta({ currency: 'usd' })).toEqual({
      currency: 'USD',
      currencySymbol: '$',
      minorUnitDecimals: 2,
    });
    expect(
      resolveCurrencyMeta({
        currency: 'USD',
        currencySymbol: 'US$',
        minorUnitDecimals: 2,
      }),
    ).toEqual({
      currency: 'USD',
      currencySymbol: 'US$',
      minorUnitDecimals: 2,
    });
  });
});
