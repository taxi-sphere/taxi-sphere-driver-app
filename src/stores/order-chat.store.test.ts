/**
 * @file: src/stores/order-chat.store.test.ts
 * @description:
 *   Unit-тесты стора чата по активному заказу:
 *   - дедупликация сообщений по id;
 *   - приём Socket.IO 'order:message' в обоих форматах payload;
 *   - подсчёт unreadCount при закрытом и открытом чате;
 *   - курсорная подгрузка истории (beforeId) и дельты при реконнекте (afterId);
 *   - оптимистичная отправка и примирение с сокет-эхом;
 *   - очистка при завершении, отмене или смене заказа.
 * @dependencies: vitest, ./order-chat.store, @/types/order-chat
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderChatMessageDto, OrderChatPage } from '@/types/order-chat';

const getOrderChatMessagesMock = vi.fn();
const sendOrderChatMessageMock = vi.fn();

vi.mock('@/api/order-chat.api', () => ({
  DEFAULT_ORDER_CHAT_LIMIT: 50,
  getOrderChatMessages: (...args: unknown[]) => getOrderChatMessagesMock(...args),
  sendOrderChatMessage: (...args: unknown[]) => sendOrderChatMessageMock(...args),
}));

// eslint-disable-next-line import/first
import {
  mergeOrderChatMessages,
  useOrderChatStore,
} from '@/stores/order-chat.store';

function msg(
  id: string,
  overrides: Partial<OrderChatMessageDto> = {},
): OrderChatMessageDto {
  return {
    id,
    orderId: 'order-1',
    senderRole: 'client',
    senderId: 'user-1',
    text: `msg-${id}`,
    createdAt: '2026-12-16T10:00:00.000Z',
    ...overrides,
  };
}

describe('order-chat.store', () => {
  beforeEach(() => {
    useOrderChatStore.getState().reset();
    getOrderChatMessagesMock.mockReset();
    sendOrderChatMessageMock.mockReset();
  });

  describe('дедупликация и порядок сообщений', () => {
    it('mergeOrderChatMessages убирает дубли по id и сортирует по времени', () => {
      const merged = mergeOrderChatMessages(
        [
          msg('m2', { createdAt: '2026-12-16T10:02:00.000Z', text: 'old-copy' }),
          msg('m1', { createdAt: '2026-12-16T10:01:00.000Z' }),
        ],
        [
          msg('m3', { createdAt: '2026-12-16T10:03:00.000Z' }),
          msg('m2', { createdAt: '2026-12-16T10:02:00.000Z', text: 'fresh-copy' }),
        ],
      );

      expect(merged.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
      expect(merged[1]?.text).toBe('fresh-copy');
    });

    it('повторное Socket.IO событие с тем же id не дублирует сообщение и не накручивает unreadCount', () => {
      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);

      const incoming = msg('m1', { senderRole: 'client' });
      const first = store.receiveSocketMessage(incoming);
      const second = store.receiveSocketMessage(incoming);

      expect(first).toMatchObject({ accepted: true, shouldNotify: true });
      expect(second).toMatchObject({ accepted: true, shouldNotify: false });

      const thread = useOrderChatStore.getState().threads['order-1'];
      expect(thread?.messages).toHaveLength(1);
      expect(thread?.unreadCount).toBe(1);
    });
  });

  describe('приём Socket.IO order:message и unreadCount', () => {
    it('принимает оба формата payload (OrderChatMessageDto и { orderId, message })', () => {
      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);

      const r1 = store.receiveSocketMessage(
        msg('m1', {
          orderId: 'order-1',
          senderRole: 'client',
          createdAt: '2026-12-16T10:01:00.000Z',
        }),
      );
      const r2 = store.receiveSocketMessage({
        orderId: 'order-1',
        message: msg('m2', {
          orderId: 'order-1',
          senderRole: 'dispatcher',
          createdAt: '2026-12-16T10:02:00.000Z',
        }),
      });

      expect(r1).toMatchObject({ accepted: true, shouldNotify: true });
      expect(r2).toMatchObject({ accepted: true, shouldNotify: true });

      const thread = useOrderChatStore.getState().threads['order-1'];
      expect(thread?.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
      expect(thread?.unreadCount).toBe(2);
    });

    it('игнорирует сообщения по чужому или завершённому заказу', () => {
      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);

      const res = store.receiveSocketMessage(
        msg('m-foreign', { orderId: 'order-999', senderRole: 'client' }),
      );

      expect(res).toEqual({ accepted: false, shouldNotify: false, message: null });
      expect(useOrderChatStore.getState().threads['order-999']).toBeUndefined();
    });

    it('не увеличивает unreadCount на собственные сообщения водителя и system', () => {
      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);

      const driverEcho = store.receiveSocketMessage(
        msg('m-drv', { senderRole: 'driver' }),
      );
      const systemMsg = store.receiveSocketMessage(
        msg('m-sys', { senderRole: 'system' }),
      );

      expect(driverEcho).toMatchObject({ accepted: true, shouldNotify: false });
      expect(systemMsg).toMatchObject({ accepted: true, shouldNotify: false });

      const thread = useOrderChatStore.getState().threads['order-1'];
      expect(thread?.messages).toHaveLength(2);
      expect(thread?.unreadCount).toBe(0);
    });

    it('сбрасывает unreadCount при открытии модала и не накручивает пока модал открыт', () => {
      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);

      store.receiveSocketMessage(msg('m1', { senderRole: 'client' }));
      store.receiveSocketMessage(msg('m2', { senderRole: 'dispatcher' }));
      expect(useOrderChatStore.getState().threads['order-1']?.unreadCount).toBe(2);

      store.openChat('order-1');
      expect(useOrderChatStore.getState().threads['order-1']?.unreadCount).toBe(0);
      expect(useOrderChatStore.getState().threads['order-1']?.lastReadAt).not.toBeNull();

      const whileOpen = store.receiveSocketMessage(
        msg('m3', { senderRole: 'client', createdAt: '2026-12-16T10:03:00.000Z' }),
      );
      expect(whileOpen).toMatchObject({ accepted: true, shouldNotify: false });
      expect(useOrderChatStore.getState().threads['order-1']?.unreadCount).toBe(0);

      store.closeChat('order-1');
      const whileClosedAgain = store.receiveSocketMessage(
        msg('m4', { senderRole: 'client', createdAt: '2026-12-16T10:04:00.000Z' }),
      );
      expect(whileClosedAgain).toMatchObject({ accepted: true, shouldNotify: true });
      expect(useOrderChatStore.getState().threads['order-1']?.unreadCount).toBe(1);
    });
  });

  describe('курсорная подгрузка beforeId / afterId', () => {
    it('загружает начальную ленту и догружает более ранние сообщения по beforeId', async () => {
      const initialPage: OrderChatPage = {
        items: [
          msg('m3', { createdAt: '2026-12-16T10:03:00.000Z' }),
          msg('m4', { createdAt: '2026-12-16T10:04:00.000Z' }),
        ],
        hasMore: true,
        unreadCount: 2,
        nextBeforeId: 'm3',
        latestId: 'm4',
      };
      const olderPage: OrderChatPage = {
        items: [
          msg('m1', { createdAt: '2026-12-16T10:01:00.000Z' }),
          msg('m2', { createdAt: '2026-12-16T10:02:00.000Z' }),
        ],
        hasMore: false,
        unreadCount: 0,
        nextBeforeId: null,
        latestId: 'm2',
      };

      getOrderChatMessagesMock
        .mockResolvedValueOnce(initialPage)
        .mockResolvedValueOnce(olderPage);

      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);

      await store.loadInitial('order-1', { sinceFallback: '2026-12-16T09:00:00.000Z' });
      let thread = useOrderChatStore.getState().threads['order-1']!;
      expect(thread.messages.map((m) => m.id)).toEqual(['m3', 'm4']);
      expect(thread.hasMore).toBe(true);
      expect(thread.nextBeforeId).toBe('m3');
      expect(thread.latestId).toBe('m4');
      expect(thread.unreadCount).toBe(2);

      await store.loadOlder('order-1');
      expect(getOrderChatMessagesMock).toHaveBeenNthCalledWith(2, 'order-1', {
        limit: 50,
        beforeId: 'm3',
      });

      thread = useOrderChatStore.getState().threads['order-1']!;
      expect(thread.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
      expect(thread.hasMore).toBe(false);
      expect(thread.nextBeforeId).toBeNull();
      // latestId от свежей страницы не затирается старой страницей
      expect(thread.latestId).toBe('m4');
    });

    it('выполняет дельта-дозагрузку по afterId при реконнекте без потери hasMore/nextBeforeId', async () => {
      getOrderChatMessagesMock
        .mockResolvedValueOnce({
          items: [
            msg('m2', { createdAt: '2026-12-16T10:02:00.000Z' }),
          ],
          hasMore: true,
          unreadCount: 0,
          nextBeforeId: 'm2',
          latestId: 'm2',
        } satisfies OrderChatPage)
        .mockResolvedValueOnce({
          items: [
            msg('m3', { senderRole: 'client', createdAt: '2026-12-16T10:03:00.000Z' }),
            msg('m4', { senderRole: 'driver', createdAt: '2026-12-16T10:04:00.000Z' }),
          ],
          hasMore: false,
          unreadCount: 1,
          nextBeforeId: null,
          latestId: 'm4',
        } satisfies OrderChatPage);

      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);
      await store.loadInitial('order-1');

      const syncRes = await store.syncAllActiveDeltas();
      expect(syncRes.newIncomingCount).toBe(1);
      expect(getOrderChatMessagesMock).toHaveBeenNthCalledWith(2, 'order-1', {
        limit: 50,
        afterId: 'm2',
        since: null,
      });

      const thread = useOrderChatStore.getState().threads['order-1']!;
      expect(thread.messages.map((m) => m.id)).toEqual(['m2', 'm3', 'm4']);
      expect(thread.latestId).toBe('m4');
      expect(thread.unreadCount).toBe(1);
      // Курсор более ранней истории сохраняется нетронутым
      expect(thread.hasMore).toBe(true);
      expect(thread.nextBeforeId).toBe('m2');
    });
  });

  describe('оптимистичная отправка и примирение с эхом', () => {
    it('мгновенно добавляет сообщение и заменяет его реальным DTO без дублей при эхе сокета', async () => {
      let resolvePost!: (v: OrderChatMessageDto) => void;
      sendOrderChatMessageMock.mockImplementation(
        () =>
          new Promise<OrderChatMessageDto>((resolve) => {
            resolvePost = resolve;
          }),
      );

      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);
      store.openChat('order-1');

      const sendPromise = store.sendMessage('order-1', 'Подъезжаю');

      // Оптимистичное сообщение уже в списке
      let thread = useOrderChatStore.getState().threads['order-1']!;
      expect(thread.messages).toHaveLength(1);
      expect(thread.messages[0]?.text).toBe('Подъезжаю');
      expect(Object.keys(thread.optimisticIds)).toHaveLength(1);

      const serverDto = msg('m-server-1', {
        senderRole: 'driver',
        text: 'Подъезжаю',
        createdAt: '2026-12-16T10:05:00.000Z',
      });

      // Сокет доставил эхо раньше HTTP-ответа
      store.receiveSocketMessage(serverDto);
      thread = useOrderChatStore.getState().threads['order-1']!;
      expect(thread.messages.map((m) => m.id)).toEqual(['m-server-1']);
      expect(Object.keys(thread.optimisticIds)).toHaveLength(0);

      // Теперь приходит HTTP-ответ — дубля быть не должно
      resolvePost(serverDto);
      const ok = await sendPromise;
      expect(ok).toBe(true);

      thread = useOrderChatStore.getState().threads['order-1']!;
      expect(thread.messages.map((m) => m.id)).toEqual(['m-server-1']);
      expect(thread.isSending).toBe(false);
    });

    it('удаляет оптимистичное сообщение и выставляет sendError при сбое отправки', async () => {
      sendOrderChatMessageMock.mockRejectedValueOnce(new Error('Нет связи'));

      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);

      const ok = await store.sendMessage('order-1', 'Выходите');
      expect(ok).toBe(false);

      const thread = useOrderChatStore.getState().threads['order-1']!;
      expect(thread.messages).toHaveLength(0);
      expect(thread.sendError).toBe('Нет связи');
      expect(thread.isSending).toBe(false);
    });
  });

  describe('очистка при завершении / отмене / смене заказа', () => {
    it('clearOrder удаляет ленту завершённого заказа и не портит встречный заказ', () => {
      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1', 'order-2']);

      store.receiveSocketMessage(msg('m1', { orderId: 'order-1' }));
      store.receiveSocketMessage(msg('m2', { orderId: 'order-2' }));
      store.openChat('order-1');

      store.clearOrder('order-1');

      const state = useOrderChatStore.getState();
      expect(state.threads['order-1']).toBeUndefined();
      expect(state.threads['order-2']?.messages).toHaveLength(1);
      expect(state.openOrderId).toBeNull();
      expect(state.activeOrderIds).toEqual(['order-2']);
      expect(state.activeOrderId).toBe('order-2');
    });

    it('syncActiveOrders удаляет ушедшие заказы при смене заказа', () => {
      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);
      store.receiveSocketMessage(msg('m1', { orderId: 'order-1' }));

      store.syncActiveOrders(['order-2']);

      const state = useOrderChatStore.getState();
      expect(state.threads['order-1']).toBeUndefined();
      expect(state.activeOrderId).toBe('order-2');
      expect(state.activeOrderIds).toEqual(['order-2']);
    });

    it('устаревший ответ loadInitial не воскрешает очищенный заказ', async () => {
      let resolveLoad!: (p: OrderChatPage) => void;
      getOrderChatMessagesMock.mockImplementation(
        () =>
          new Promise<OrderChatPage>((resolve) => {
            resolveLoad = resolve;
          }),
      );

      const store = useOrderChatStore.getState();
      store.syncActiveOrders(['order-1']);
      const loadPromise = store.loadInitial('order-1');

      // Заказ отменили, пока шёл запрос
      store.clearOrder('order-1');

      resolveLoad({
        items: [msg('m1', { orderId: 'order-1' })],
        hasMore: false,
        unreadCount: 1,
      });
      await loadPromise;

      expect(useOrderChatStore.getState().threads['order-1']).toBeUndefined();
    });
  });
});
