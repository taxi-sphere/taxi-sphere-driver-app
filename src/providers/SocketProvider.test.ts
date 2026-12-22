/**
 * @file: src/providers/SocketProvider.test.ts
 * @description:
 *   Unit-тесты обработки Socket.IO-события `order:offer_closed` (HQ-062A):
 *   - совпадение `orderId` тихо очищает текущее предложение в `useOfferStore`
 *     и инвалидирует `['orders', 'available']` (и `['orders', 'bidding']` при
 *     `boosted_to_bidding`);
 *   - чужой `orderId` не трогает текущий оффер;
 *   - звук отмены, вибрация и системное уведомление не срабатывают;
 *   - некорректный/пустой payload безопасно игнорируется (совместимость);
 *   - отписка в cleanup вызывает функцию отписки сокета.
 * @dependencies: vitest, @/providers/SocketProvider, @/stores/offer.store
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderOfferClosedEvent, OrderOfferEvent } from '@/types/socket-events';

const mocks = vi.hoisted(() => ({
  playSound: vi.fn(),
  showLocalNotification: vi.fn(),
  hapticsTap: vi.fn(),
  hapticsConfirm: vi.fn(),
  onOrderOfferClosed: vi.fn(),
  unsubscribe: vi.fn(),
  offerClosedHandler: null as ((data: OrderOfferClosedEvent) => void) | null,
}));

vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
}));

vi.mock('expo-router', () => ({
  router: { replace: vi.fn() },
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: vi.fn(),
}));

vi.mock('@/stores/auth.store', () => ({
  useAuthStore: Object.assign(vi.fn(), {
    getState: () => ({ updateAccessToken: vi.fn(), logout: vi.fn() }),
  }),
}));

vi.mock('@/stores/bidding.store', () => ({
  useBiddingStore: {
    getState: () => ({
      setServerTime: vi.fn(),
      markPriceUpdated: vi.fn(),
      clearPriceFlash: vi.fn(),
      showNotice: vi.fn(),
      reset: vi.fn(),
    }),
  },
}));

vi.mock('@/stores/chat.store', () => ({
  useChatStore: { getState: () => ({ noteIncoming: vi.fn() }) },
}));

vi.mock('@/stores/driver.store', () => ({
  useDriverStore: { getState: () => ({ status: 'online', setStatus: vi.fn() }) },
}));

vi.mock('@/stores/order-chat.store', () => ({
  useOrderChatStore: {
    getState: () => ({
      reset: vi.fn(),
      syncAllActiveDeltas: vi.fn().mockResolvedValue({ newIncomingCount: 0 }),
      clearOrder: vi.fn(),
      isActiveOrder: vi.fn(() => false),
      registerActiveOrder: vi.fn(),
      receiveSocketMessage: vi.fn(() => ({ accepted: false, shouldNotify: false })),
    }),
  },
}));

vi.mock('@/lib/haptics', () => ({
  haptics: {
    tap: mocks.hapticsTap,
    confirm: mocks.hapticsConfirm,
    stop: vi.fn(),
    incoming: vi.fn(),
  },
}));

vi.mock('@/services/socket.service', () => ({
  socketService: {
    onOrderOfferClosed: (cb: (data: OrderOfferClosedEvent) => void) => {
      mocks.offerClosedHandler = cb;
      mocks.onOrderOfferClosed(cb);
      return mocks.unsubscribe;
    },
    connect: vi.fn(),
    disconnect: vi.fn(),
    reconnect: vi.fn(),
    isConnected: vi.fn(() => false),
  },
}));

vi.mock('@/services/notification.service', () => ({
  showLocalNotification: mocks.showLocalNotification,
}));

vi.mock('@/services/sound.service', () => ({
  playSound: mocks.playSound,
}));

vi.mock('@/services/token.service', () => ({
  getRefreshToken: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/constants', () => ({
  API_TIMEOUT_MS: 10_000,
  getApiBase: () => 'https://example.invalid/api/v1/driver',
  fetchServerConfig: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/hooks/useCurrentOrder', () => ({
  activeOrdersQueryKey: ['orders', 'active'] as const,
}));

vi.mock('@/hooks/useBiddingOrders', () => ({
  biddingOrdersQueryKey: ['orders', 'bidding'] as const,
}));

// eslint-disable-next-line import/first
import { registerOrderOfferClosedListener } from '@/providers/SocketProvider';
// eslint-disable-next-line import/first
import { useOfferStore } from '@/stores/offer.store';

function makeOffer(orderId: string): OrderOfferEvent {
  return {
    orderId,
    serverTime: '2026-12-22T12:00:00.000Z',
    expiresAt: '2026-12-22T12:00:30.000Z',
    ttlSec: 30,
    source: 'auto',
    pickupAddress: 'ул. Ленина, 10',
  };
}

describe('registerOrderOfferClosedListener (order:offer_closed)', () => {
  const invalidateQueries = vi.fn();
  const queryClient = { invalidateQueries };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.offerClosedHandler = null;
    useOfferStore.setState({ current: null });
  });

  it('при совпадении orderId и boosted_to_bidding тихо очищает оффер и инвалидирует доступные заказы и торги', () => {
    const now = Date.parse('2026-12-22T12:00:00.000Z');
    expect(useOfferStore.getState().receive(makeOffer('order-1'), now)).toBe(true);

    const cleanup = registerOrderOfferClosedListener(queryClient);
    expect(mocks.onOrderOfferClosed).toHaveBeenCalledTimes(1);

    mocks.offerClosedHandler?.({
      orderId: 'order-1',
      reason: 'boosted_to_bidding',
      serverTime: '2026-12-22T12:00:05.000Z',
    });

    expect(useOfferStore.getState().current).toBeNull();
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['orders', 'available'],
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['orders', 'bidding'],
    });
    expect(mocks.playSound).not.toHaveBeenCalled();
    expect(mocks.showLocalNotification).not.toHaveBeenCalled();
    expect(mocks.hapticsTap).not.toHaveBeenCalled();
    expect(mocks.hapticsConfirm).not.toHaveBeenCalled();

    cleanup();
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('при совпадении orderId с другой причиной (expired/superseded/canceled) очищает оффер и инвалидирует только свободные заказы без звука', () => {
    const now = Date.parse('2026-12-22T12:00:00.000Z');
    registerOrderOfferClosedListener(queryClient);

    for (const reason of ['superseded', 'canceled', 'expired'] as const) {
      vi.clearAllMocks();
      useOfferStore.setState({ current: null });
      expect(useOfferStore.getState().receive(makeOffer(`order-${reason}`), now)).toBe(true);

      mocks.offerClosedHandler?.({
        orderId: `order-${reason}`,
        reason,
        serverTime: '2026-12-22T12:00:05.000Z',
      });

      expect(useOfferStore.getState().current).toBeNull();
      expect(invalidateQueries).toHaveBeenCalledTimes(1);
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: ['orders', 'available'],
      });
      expect(mocks.playSound).not.toHaveBeenCalled();
      expect(mocks.showLocalNotification).not.toHaveBeenCalled();
    }
  });

  it('при чужом orderId не трогает текущий оффер, но обновляет списки без звука отмены', () => {
    const now = Date.parse('2026-12-22T12:00:00.000Z');
    expect(useOfferStore.getState().receive(makeOffer('order-current'), now)).toBe(true);

    registerOrderOfferClosedListener(queryClient);

    mocks.offerClosedHandler?.({
      orderId: 'order-other',
      reason: 'boosted_to_bidding',
      serverTime: '2026-12-22T12:00:05.000Z',
    });

    expect(useOfferStore.getState().current?.event.orderId).toBe('order-current');
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['orders', 'available'],
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['orders', 'bidding'],
    });
    expect(mocks.playSound).not.toHaveBeenCalled();
    expect(mocks.showLocalNotification).not.toHaveBeenCalled();
  });

  it('безопасно игнорирует пустой или некорректный payload', () => {
    const now = Date.parse('2026-12-22T12:00:00.000Z');
    expect(useOfferStore.getState().receive(makeOffer('order-current'), now)).toBe(true);

    registerOrderOfferClosedListener(queryClient);

    mocks.offerClosedHandler?.(undefined as unknown as OrderOfferClosedEvent);
    mocks.offerClosedHandler?.(null as unknown as OrderOfferClosedEvent);
    mocks.offerClosedHandler?.({
      orderId: '   ',
      reason: 'boosted_to_bidding',
      serverTime: '2026-12-22T12:00:05.000Z',
    });

    expect(useOfferStore.getState().current?.event.orderId).toBe('order-current');
    expect(invalidateQueries).not.toHaveBeenCalled();
    expect(mocks.playSound).not.toHaveBeenCalled();
  });
});
