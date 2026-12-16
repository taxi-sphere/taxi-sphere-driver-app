/**
 * @file: src/schemas/order-chat.schema.test.ts
 * @description:
 *   Тесты Zod-схем и нормализации входящих событий `order:message`
 *   для чата водителя с пассажиром (HQ-017B).
 * @dependencies: vitest, ./order-chat.schema
 */

import { describe, expect, it } from 'vitest';
import {
  normalizeOrderChatSocketEvent,
  orderChatMessageSchema,
  orderChatPageSchema,
} from './order-chat.schema';

describe('orderChatMessageSchema / orderChatPageSchema', () => {
  it('парсит полный ответ страницы с курсорами nextBeforeId и latestId', () => {
    const parsed = orderChatPageSchema.parse({
      items: [
        {
          id: 'm1',
          orderId: 'o1',
          senderRole: 'client',
          senderId: 'u1',
          text: 'Жду у первого подъезда',
          createdAt: '2026-12-16T10:00:00.000Z',
        },
      ],
      hasMore: true,
      unreadCount: 1,
      nextBeforeId: 'm0',
      latestId: 'm1',
    });

    expect(parsed.items).toHaveLength(1);
    expect(parsed.hasMore).toBe(true);
    expect(parsed.unreadCount).toBe(1);
    expect(parsed.nextBeforeId).toBe('m0');
    expect(parsed.latestId).toBe('m1');
  });

  it('принимает старый формат без nextBeforeId/latestId и nullish поля', () => {
    const parsed = orderChatPageSchema.parse({
      items: [
        {
          id: 'm2',
          orderId: 'o1',
          senderRole: 'system',
          senderId: undefined,
          text: 'Водитель назначен',
          createdAt: '2026-12-16T10:01:00.000Z',
        },
      ],
      hasMore: null,
      unreadCount: null,
    });

    expect(parsed.items[0]?.senderId).toBeNull();
    expect(parsed.hasMore).toBe(false);
    expect(parsed.unreadCount).toBe(0);
    expect(parsed.nextBeforeId).toBeUndefined();
    expect(parsed.latestId).toBeUndefined();
  });

  it('отклоняет неизвестный senderRole', () => {
    const res = orderChatMessageSchema.safeParse({
      id: 'm1',
      orderId: 'o1',
      senderRole: 'bot',
      senderId: null,
      text: 'hi',
      createdAt: '2026-12-16T10:00:00.000Z',
    });
    expect(res.success).toBe(false);
  });
});

describe('normalizeOrderChatSocketEvent', () => {
  it('принимает плоский OrderChatMessageDto', () => {
    const msg = normalizeOrderChatSocketEvent({
      id: 'm1',
      orderId: 'order-1',
      senderRole: 'client',
      senderId: 'user-1',
      text: 'Я выхожу',
      createdAt: '2026-12-16T10:05:00.000Z',
    });

    expect(msg).toEqual({
      id: 'm1',
      orderId: 'order-1',
      senderRole: 'client',
      senderId: 'user-1',
      text: 'Я выхожу',
      createdAt: '2026-12-16T10:05:00.000Z',
    });
  });

  it('принимает обёртку { orderId, message: OrderChatMessageDto }', () => {
    const msg = normalizeOrderChatSocketEvent({
      orderId: 'order-2',
      message: {
        id: 'm2',
        orderId: 'order-2',
        senderRole: 'dispatcher',
        senderId: null,
        text: 'Клиент просил позвонить',
        createdAt: '2026-12-16T10:06:00.000Z',
      },
    });

    expect(msg).toEqual({
      id: 'm2',
      orderId: 'order-2',
      senderRole: 'dispatcher',
      senderId: null,
      text: 'Клиент просил позвонить',
      createdAt: '2026-12-16T10:06:00.000Z',
    });
  });

  it('подхватывает orderId из внешней обёртки и поля старого эмиттера (messageId / authorRole)', () => {
    const msg = normalizeOrderChatSocketEvent({
      orderId: 'order-3',
      message: {
        messageId: 'm3',
        authorRole: 'admin',
        text: 'Уточните номер подъезда',
        createdAt: '2026-12-16T10:07:00.000Z',
      },
    });

    expect(msg).toEqual({
      id: 'm3',
      orderId: 'order-3',
      senderRole: 'dispatcher',
      senderId: null,
      text: 'Уточните номер подъезда',
      createdAt: '2026-12-16T10:07:00.000Z',
    });
  });

  it('возвращает null на невалидный payload', () => {
    expect(normalizeOrderChatSocketEvent(null)).toBeNull();
    expect(normalizeOrderChatSocketEvent({ text: 'no id' })).toBeNull();
    expect(
      normalizeOrderChatSocketEvent({
        orderId: 'o1',
        message: { id: 'm1', text: 'no role', createdAt: '2026-12-16T10:00:00.000Z' },
      }),
    ).toBeNull();
  });
});
