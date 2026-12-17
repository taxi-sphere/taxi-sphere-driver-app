/**
 * @file: src/components/order/BiddingOrderCard.test.ts
 * @description:
 *   Рендер-тесты компонента BiddingOrderCard (HQ-025):
 *   - маршрут, дистанция, цена клиента, ориентир тарифа и таймер актуальности;
 *   - 1-тап кнопка «Принять за <цена>» (#FACC15 / #0F172A) и шаги встречной цены;
 *   - состояние активной ставки водителя (статус, таймер, «Изменить» / «Отозвать»);
 *   - подсветка «Новая цена клиента», вывод ошибок, поддержка RUB / KZT / USD;
 *   - светлая и тёмная темы + инварианты Anti-AI-Slop (§5A).
 * @dependencies: vitest, react, react-dom/server, ./BiddingOrderCard
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BiddingOrder } from '@/types/order';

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
      numberOfLines: _numberOfLines,
      accessibilityRole: _ar,
      accessibilityState: _as,
      hitSlop: _hs,
      onPress: _op,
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

  const View = host('div');
  const Text = host('span');
  const Pressable = ({
    children,
    style,
    disabled,
    accessibilityLabel,
    testID,
  }: Record<string, unknown>) => {
    const resolved =
      typeof style === 'function' ? style({ pressed: false }) : style;
    return ReactSync.createElement(
      'button',
      {
        disabled: Boolean(disabled),
        'aria-label': accessibilityLabel,
        'data-testid': testID,
        'data-style': resolved ? JSON.stringify(resolved) : undefined,
      },
      children as React.ReactNode,
    );
  };

  return {
    ActivityIndicator: ({ color }: { color?: string }) =>
      ReactSync.createElement('span', { 'data-testid': 'spinner', 'data-color': color }),
    Platform: { OS: 'android', Version: 34, select: (m: Record<string, unknown>) => m.android },
    Pressable,
    StyleSheet: {
      create: <T extends Record<string, unknown>>(s: T) => s,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s),
      hairlineWidth: 1,
    },
    Text,
    TextInput: ({ placeholder, value, testID }: Record<string, unknown>) =>
      ReactSync.createElement('input', {
        placeholder,
        defaultValue: value,
        'data-testid': testID,
      }),
    View,
    Vibration: { vibrate: () => {}, cancel: () => {} },
    useColorScheme: () => 'light',
  };
});

vi.mock('@/stores/settings.store', () => ({
  useSettingsStore: Object.assign(
    (selector: (s: { themeMode: 'light' | 'dark' | 'system'; vibrationEnabled: boolean }) => unknown) =>
      selector({ themeMode: mockState.themeMode, vibrationEnabled: false }),
    {
      getState: () => ({ themeMode: mockState.themeMode, vibrationEnabled: false }),
    },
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
    },
    useSharedValue: (v: unknown) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withTiming: (v: unknown) => v,
    withRepeat: (v: unknown) => v,
    withSequence: (v: unknown) => v,
    withSpring: (v: unknown) => v,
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

vi.mock('react-native-gesture-handler', () => ({
  Gesture: { Pan: () => ({ onStart: () => ({ onUpdate: () => ({ onEnd: () => ({}) }) }) }) },
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));

// eslint-disable-next-line import/first
import {
  BiddingOrderCard,
  type BiddingOrderCardProps,
} from '@/components/order/BiddingOrderCard';

function makeOrder(overrides: Partial<BiddingOrder> = {}): BiddingOrder {
  return {
    id: 'ord-1',
    orderNumber: 10452,
    isBidding: true,
    biddingStatus: 'bidding_open',
    tariffId: 'tar-1',
    tariffName: 'Эконом',
    serviceName: 'Такси',
    cityLabel: null,
    pickupAddress: 'ул. Ленина, 15',
    pickupLat: 55.751,
    pickupLng: 37.618,
    pickupNote: null,
    dropoffAddress: 'пр. Мира, 88',
    dropoffLat: 55.792,
    dropoffLng: 37.634,
    dropoffNote: null,
    stopsCount: 0,
    stops: [],
    distanceToPickupKm: 1.2,
    estimatedPickupMin: 4,
    estimatedKm: 6.4,
    estimatedMin: 15,
    paymentMethod: 'cash',
    comment: 'Без сдачи с 1000',
    carOptions: ['Детское кресло'],
    options: [],
    clientPrice: 280,
    clientOfferedPrice: 280,
    tariffEstimatedPrice: 340,
    agreedPrice: null,
    currency: 'RUB',
    currencySymbol: '₽',
    minorUnitDecimals: 0,
    priceVersion: 1,
    biddingExpiresAt: '2026-12-17T10:02:14.000Z',
    counterStepPresets: [20, 50, 100],
    counterSteps: [20, 50, 100],
    allowFreePriceInput: true,
    minCounterPrice: 240,
    maxCounterPrice: 1360,
    myBid: null,
    myActiveBid: null,
    ...overrides,
  };
}

function makeProps(overrides: Partial<BiddingOrderCardProps> = {}): BiddingOrderCardProps {
  return {
    order: makeOrder(),
    nowMs: Date.parse('2026-12-17T10:00:00.000Z'),
    clockOffsetMs: 0,
    onPlaceBid: vi.fn(),
    onWithdrawBid: vi.fn(),
    ...overrides,
  };
}

describe('BiddingOrderCard', () => {
  beforeEach(() => {
    mockState.themeMode = 'light';
  });

  it('рендерит маршрут, цену клиента, ориентир тарифа, таймер и 1-тап кнопки в RUB', () => {
    const html = renderToStaticMarkup(React.createElement(BiddingOrderCard, makeProps()));

    expect(html).toContain('280 ₽');
    expect(html).toContain('Тариф: 340 ₽');
    expect(html).toContain('02:14');
    expect(html).toContain('ул. Ленина, 15');
    expect(html).toContain('пр. Мира, 88');
    expect(html).toContain('1.2 км');
    expect(html).toContain('6.4 км');
    expect(html).toContain('Принять за 280 ₽');
    expect(html).toContain('+20');
    expect(html).toContain('300 ₽');
    expect(html).toContain('+50');
    expect(html).toContain('330 ₽');
    expect(html).toContain('+100');
    expect(html).toContain('380 ₽');
    expect(html).toContain('Своя цена');
    // Anti-AI-Slop (§5A): жёлтая CTA с контрастным #0F172A и без горчичного текста
    expect(html).toContain('#FACC15');
    expect(html).toContain('#0F172A');
    expect(html.toUpperCase()).not.toContain('#854D0E');
    expect(html.toUpperCase()).not.toContain('#A16207');
  });

  it('форматирует цены и шаги в KZT (₸) и USD ($ с 2 знаками)', () => {
    const kztHtml = renderToStaticMarkup(
      React.createElement(
        BiddingOrderCard,
        makeProps({
          order: makeOrder({
            currency: 'KZT',
            currencySymbol: '₸',
            minorUnitDecimals: 0,
            clientPrice: 1500,
            clientOfferedPrice: 1500,
            tariffEstimatedPrice: 1800,
            counterStepPresets: [200, 500, 1000],
            counterSteps: [200, 500, 1000],
          }),
        }),
      ),
    );
    expect(kztHtml).toContain('1500 ₸');
    expect(kztHtml).toContain('Тариф: 1800 ₸');
    expect(kztHtml).toContain('Принять за 1500 ₸');
    expect(kztHtml).toContain('1700 ₸');

    const usdHtml = renderToStaticMarkup(
      React.createElement(
        BiddingOrderCard,
        makeProps({
          order: makeOrder({
            currency: 'USD',
            currencySymbol: '$',
            minorUnitDecimals: 2,
            clientPrice: 12.5,
            clientOfferedPrice: 12.5,
            tariffEstimatedPrice: 15,
            counterStepPresets: [2, 5, 10],
            counterSteps: [2, 5, 10],
          }),
        }),
      ),
    );
    expect(usdHtml).toContain('12.50 $');
    expect(usdHtml).toContain('Тариф: 15.00 $');
    expect(usdHtml).toContain('Принять за 12.50 $');
    expect(usdHtml).toContain('14.50 $');
  });

  it('при активной ставке показывает статус, таймер, кнопки Изменить и Отозвать', () => {
    const myBid = {
      id: 'bid-1',
      bidType: 'counter_offer' as const,
      price: 330,
      revision: 1,
      expiresAt: '2026-12-17T10:00:54.000Z',
      orderPriceVersion: 1,
    };
    const html = renderToStaticMarkup(
      React.createElement(
        BiddingOrderCard,
        makeProps({
          order: makeOrder({ myBid, myActiveBid: myBid }),
        }),
      ),
    );

    expect(html).toContain('Ваша ставка: 330 ₽');
    expect(html).toContain('00:54');
    expect(html).toContain('Изменить');
    expect(html).toContain('Отозвать');
  });

  it('подсвечивает повышение цены клиентом, ошибку и рендерится в тёмной теме', () => {
    mockState.themeMode = 'dark';
    const html = renderToStaticMarkup(
      React.createElement(
        BiddingOrderCard,
        makeProps({
          order: makeOrder({ clientPrice: 310, clientOfferedPrice: 310, priceVersion: 2 }),
          previousClientPrice: 280,
          errorMessage: 'Достигнут лимит активных ставок. Отзовите одну из текущих.',
        }),
      ),
    );

    expect(html).toContain('Новая цена клиента: 310 ₽');
    expect(html).toContain('было 280 ₽');
    expect(html).toContain('Достигнут лимит активных ставок');
    expect(html).toContain('#141c2e');
  });
});
