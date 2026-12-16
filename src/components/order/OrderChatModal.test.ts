/**
 * @file: src/components/order/OrderChatModal.test.ts
 * @description:
 *   Рендер-тесты компонента OrderChatModal (состояния загрузки, ошибки,
 *   пустого списка, сообщений разных ролей, кнопки «Загрузить ранние»,
 *   быстрых фраз и светлой/тёмной тем).
 * @dependencies: vitest, react, react-dom/server, ./OrderChatModal
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderChatMessageDto } from '@/types/order-chat';

// `@types/react-dom` в проекте не установлен — типизируем вызов локально.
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
      // Вырезаем RN-специфичные пропы, чтобы React DOM не шумел в stderr.
      numberOfLines: _numberOfLines,
      horizontal: _horizontal,
      showsHorizontalScrollIndicator: _showsH,
      keyboardShouldPersistTaps: _kpt,
      contentContainerStyle: _ccs,
      accessibilityRole: _ar,
      accessibilityState: _as,
      hitSlop: _hs,
      onPress: _op,
      onRequestClose: _orc,
      statusBarTranslucent: _sbt,
      animationType: _at,
      transparent: _tr,
      behavior: _bh,
      maintainVisibleContentPosition: _mvcp,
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
  const FlatList = ({
    data = [],
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
  }: {
    data?: unknown[];
    renderItem: (info: { item: unknown; index: number }) => React.ReactNode;
    ListHeaderComponent?: React.ReactNode;
    ListEmptyComponent?: React.ReactNode;
  }) =>
    ReactSync.createElement(
      'div',
      { 'data-testid': 'flatlist' },
      ListHeaderComponent,
      data.length === 0
        ? ListEmptyComponent
        : data.map((item, index) =>
            ReactSync.createElement(
              ReactSync.Fragment,
              { key: (item as { id?: string })?.id ?? String(index) },
              renderItem({ item, index }),
            ),
          ),
    );
  const Modal = ({
    visible,
    children,
  }: {
    visible: boolean;
    children: React.ReactNode;
  }) =>
    visible
      ? ReactSync.createElement('div', { 'data-testid': 'modal' }, children)
      : null;

  return {
    ActivityIndicator: ({ color }: { color?: string }) =>
      ReactSync.createElement('span', { 'data-testid': 'spinner', 'data-color': color }),
    FlatList,
    KeyboardAvoidingView: host('div'),
    Modal,
    Platform: { OS: 'android', Version: 34, select: (m: Record<string, unknown>) => m.android },
    Pressable,
    ScrollView: host('div'),
    StyleSheet: {
      create: <T extends Record<string, unknown>>(s: T) => s,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s),
      absoluteFill: {},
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
    Keyboard: { addListener: () => ({ remove: () => {} }) },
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

vi.mock('react-native-svg', () => ({
  default: 'svg',
  Defs: 'defs',
  LinearGradient: 'linearGradient',
  Rect: 'rect',
  Stop: 'stop',
}));

vi.mock('@expo/vector-icons', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactSync = require('react') as typeof import('react');
  return {
    Ionicons: ({ name }: { name: string }) =>
      ReactSync.createElement('span', { 'data-icon': name }),
  };
});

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
  DRIVER_QUICK_REPLIES,
  OrderChatModal,
  type OrderChatModalProps,
} from '@/components/order/OrderChatModal';

function makeProps(overrides: Partial<OrderChatModalProps> = {}): OrderChatModalProps {
  return {
    visible: true,
    orderNumber: 412,
    clientName: 'Анна',
    messages: [],
    optimisticIds: {},
    hasMore: false,
    isLoading: false,
    isLoadingOlder: false,
    sending: false,
    error: null,
    sendError: null,
    onClose: vi.fn(),
    onLoadOlder: vi.fn().mockResolvedValue(undefined),
    onRetry: vi.fn().mockResolvedValue(undefined),
    onSend: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

const sampleMessages: OrderChatMessageDto[] = [
  {
    id: 'm1',
    orderId: 'o1',
    senderRole: 'system',
    senderId: null,
    text: 'Водитель выехал к вам',
    createdAt: '2026-12-16T10:00:00.000Z',
  },
  {
    id: 'm2',
    orderId: 'o1',
    senderRole: 'client',
    senderId: 'c1',
    text: 'Жду у второго подъезда',
    createdAt: '2026-12-16T10:01:00.000Z',
  },
  {
    id: 'm3',
    orderId: 'o1',
    senderRole: 'dispatcher',
    senderId: 'd1',
    text: 'Шлагбаум открыт',
    createdAt: '2026-12-16T10:02:00.000Z',
  },
  {
    id: 'm4',
    orderId: 'o1',
    senderRole: 'driver',
    senderId: 'drv1',
    text: 'Подъезжаю',
    createdAt: '2026-12-16T10:03:00.000Z',
  },
];

describe('OrderChatModal', () => {
  beforeEach(() => {
    mockState.themeMode = 'light';
  });

  it('отрисовывает пустое состояние, заголовок и 4 быстрые фразы водителя', () => {
    const html = renderToStaticMarkup(
      React.createElement(OrderChatModal, makeProps()),
    );

    expect(html).toContain('Чат · Анна');
    expect(html).toContain('Заказ № 412');
    expect(html).toContain('Сообщений пока нет');
    for (const phrase of DRIVER_QUICK_REPLIES) {
      expect(html).toContain(phrase);
    }
  });

  it('отрисовывает состояния загрузки и ошибки загрузки', () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(OrderChatModal, makeProps({ isLoading: true })),
    );
    expect(loadingHtml).toContain('data-testid="spinner"');

    const errorHtml = renderToStaticMarkup(
      React.createElement(
        OrderChatModal,
        makeProps({ error: 'Сеть недоступна' }),
      ),
    );
    expect(errorHtml).toContain('Не удалось загрузить чат');
    expect(errorHtml).toContain('Сеть недоступна');
    expect(errorHtml).toContain('Повторить');
  });

  it('отрисовывает сообщения клиента, водителя, диспетчера и системы, кнопку «Загрузить ранние» и ошибку отправки', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        OrderChatModal,
        makeProps({
          messages: sampleMessages,
          optimisticIds: { m4: 'Подъезжаю' },
          hasMore: true,
          sendError: 'Сообщение не ушло',
        }),
      ),
    );

    expect(html).toContain('Водитель выехал к вам');
    expect(html).toContain('Жду у второго подъезда');
    expect(html).toContain('Диспетчер');
    expect(html).toContain('Шлагбаум открыт');
    expect(html).toContain('Подъезжаю');
    expect(html).toContain('Отправка…');
    expect(html).toContain('Загрузить ранние');
    expect(html).toContain('Сообщение не ушло');
  });

  it('применяет палитры светлой и тёмной темы без захардкоженных цветов', () => {
    const lightHtml = renderToStaticMarkup(
      React.createElement(OrderChatModal, makeProps({ messages: sampleMessages })),
    );
    expect(lightHtml).toContain('#ffffff');
    expect(lightHtml).toContain('#4f46e5');

    mockState.themeMode = 'dark';
    const darkHtml = renderToStaticMarkup(
      React.createElement(OrderChatModal, makeProps({ messages: sampleMessages })),
    );
    expect(darkHtml).toContain('#1c2740');
    expect(darkHtml).toContain('#818cf8');
  });
});
