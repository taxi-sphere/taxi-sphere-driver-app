/**
 * @file: src/components/order/OrderCard.test.ts
 * @description:
 *   Рендер-тесты карточки заказа Биржи в `OrderCard` (HQ-024 Этап 3):
 *   - нейтральная строка «Слепой биржи» без названия чужой службы;
 *   - разбивка доплаты, чистая выплата после агентских и ставка за км;
 *   - отсутствие грязно-жёлтых оттенков (#854D0E / #A16207) по §5A.
 * @dependencies: vitest, react, react-dom/server, ./OrderCard
 * @created: 2026-12-19
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AvailableOrder } from '@/types/order';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderToStaticMarkup } = require('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

const mockState = vi.hoisted(() => ({
  themeMode: 'light' as 'light' | 'dark' | 'system',
}));

vi.mock('react-native', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactSync = require('react') as typeof import('react');
  const host =
    (tag: string) =>
    ({
      children,
      style,
      testID,
      accessibilityLabel,
      numberOfLines: _n,
      accessibilityRole: _ar,
      accessibilityState: _as,
      ...rest
    }: Record<string, unknown>) =>
      ReactSync.createElement(
        tag,
        {
          ...rest,
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          'data-style': style ? JSON.stringify(style) : undefined,
        },
        children as React.ReactNode,
      );

  return {
    Platform: { OS: 'android', Version: 34, select: (m: Record<string, unknown>) => m.android },
    Pressable: host('button'),
    StyleSheet: {
      create: <T extends Record<string, unknown>>(s: T) => s,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s),
      hairlineWidth: 1,
    },
    Text: host('span'),
    View: host('div'),
    Vibration: { vibrate: () => {}, cancel: () => {} },
    useColorScheme: () => 'light',
  };
});

vi.mock('@/stores/settings.store', () => ({
  useSettingsStore: Object.assign(
    (selector: (s: { themeMode: 'light' | 'dark' | 'system'; vibrationEnabled: boolean }) => unknown) =>
      selector({ themeMode: mockState.themeMode, vibrationEnabled: false }),
    { getState: () => ({ themeMode: mockState.themeMode, vibrationEnabled: false }) },
  ),
}));

vi.mock('@expo/vector-icons', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactSync = require('react') as typeof import('react');
  return {
    Ionicons: ({ name }: { name: string }) =>
      ReactSync.createElement('span', { 'data-icon': name }),
  };
});

vi.mock('react-native-reanimated', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactSync = require('react') as typeof import('react');
  return {
    default: {
      View: ({ children, style }: Record<string, unknown>) =>
        ReactSync.createElement(
          'div',
          { 'data-style': style ? JSON.stringify(style) : undefined },
          children as React.ReactNode,
        ),
      createAnimatedComponent: (c: unknown) => c,
    },
    useSharedValue: (v: unknown) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withSpring: (v: unknown) => v,
    withTiming: (v: unknown) => v,
    withDelay: (_d: number, v: unknown) => v,
    FadeIn: { duration: () => ({ delay: () => ({}) }) },
    FadeInDown: { duration: () => ({ delay: () => ({}) }) },
    FadeInUp: { duration: () => ({ delay: () => ({}) }) },
    SlideInDown: { duration: () => ({}) },
    SlideInUp: { duration: () => ({}) },
    LinearTransition: {},
    Easing: { bezier: () => ({}), out: () => ({}) },
  };
});

vi.mock('react-native-svg', () => ({
  default: 'svg',
  Defs: 'defs',
  LinearGradient: 'linearGradient',
  Rect: 'rect',
  Stop: 'stop',
}));

vi.mock('react-native-safe-area-context', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactSync = require('react') as typeof import('react');
  return {
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaView: ({ children }: { children: React.ReactNode }) =>
      ReactSync.createElement('div', null, children),
  };
});

vi.mock('react-native-gesture-handler', () => ({
  Gesture: { Pan: () => ({ onStart: () => ({ onUpdate: () => ({ onEnd: () => ({}) }) }) }) },
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));

// eslint-disable-next-line import/first
import { OrderCard } from '@/components/order/OrderCard';

function makeExchangeOrder(overrides: Partial<AvailableOrder> = {}): AvailableOrder {
  return {
    id: 'exch-1',
    orderNumber: 501,
    pickupAddress: 'ул. Ленина, 12',
    pickupLat: 55.75,
    pickupLng: 37.61,
    dropoffAddress: 'Аэропорт',
    dropoffLat: 55.97,
    dropoffLng: 37.41,
    estimatedPrice: 225,
    estimatedKm: 6,
    paymentMethod: 'cash',
    comment: null,
    scheduledAt: null,
    serviceName: 'СекретнаяСлужбаТакси',
    tariffName: null,
    stopsCount: 0,
    stops: [],
    distanceToPickup: 1.8,
    options: [],
    isHot: false,
    isExchangeOrder: true,
    exchangeBlindLabel: '★4.9',
    exchangeSenderTrust: 98,
    exchangeBaseFare: 250,
    exchangeDriverSubsidy: 150,
    exchangeCashToCollect: 100,
    exchangeAgentFee: 25,
    exchangeNetPayout: 225,
    effectivePerKm: 41.7,
    exchangeMaskedContact: true,
    exchangePaymentMethod: 'cash',
    currency: 'RUB',
    currencySymbol: '₽',
    minorUnitDecimals: 0,
    ...overrides,
  };
}

describe('OrderCard — Биржа заказов (HQ-024)', () => {
  beforeEach(() => {
    mockState.themeMode = 'light';
  });

  it('показывает слепую метку, разбивку доплаты, чистую выплату и ₽/км без имени чужой службы', () => {
    const html = renderToStaticMarkup(
      React.createElement(OrderCard, {
        order: makeExchangeOrder(),
        onPress: vi.fn(),
      }),
    );

    expect(html).toContain('Биржа · ★4.9 · Наличные');
    expect(html).toContain('250 ₽ · 100 ₽ клиент + 150 ₽ доплата');
    expect(html).toContain('Чистыми 225 ₽ (агент -25 ₽) · 41.7 ₽/км');
    expect(html).not.toContain('СекретнаяСлужбаТакси');
    expect(html.toUpperCase()).not.toContain('#854D0E');
    expect(html.toUpperCase()).not.toContain('#A16207');
  });

  it('для безнала Биржи показывает метку «Безнал Биржи»', () => {
    const html = renderToStaticMarkup(
      React.createElement(OrderCard, {
        order: makeExchangeOrder({
          exchangePaymentMethod: 'card_sender',
          paymentMethod: 'card',
          exchangeDriverSubsidy: 0,
          exchangeCashToCollect: 0,
        }),
        onPress: vi.fn(),
      }),
    );

    expect(html).toContain('Биржа · ★4.9 · Безнал Биржи');
  });

  it('рендерится в тёмной теме и не ломает обычные заказы своей службы', () => {
    mockState.themeMode = 'dark';
    const html = renderToStaticMarkup(
      React.createElement(OrderCard, {
        order: makeExchangeOrder({
          isExchangeOrder: false,
          exchangeBlindLabel: null,
          exchangeDriverSubsidy: null,
          exchangeAgentFee: null,
          exchangeNetPayout: null,
          effectivePerKm: null,
          tariffName: 'Эконом',
          paymentMethod: 'cash',
          estimatedPrice: 300,
        }),
        onPress: vi.fn(),
      }),
    );

    expect(html).toContain('300 ₽');
    expect(html).toContain('Эконом');
    expect(html).not.toContain('Биржа ·');
    expect(html).toContain('#141c2e');
  });
});
