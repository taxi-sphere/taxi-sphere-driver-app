/**
 * @file: src/api/order-chat.api.test.ts
 * @description:
 *   Unit-тесты API-модуля чата заказа: курсорные параметры GET, отправка POST,
 *   обработка ошибок валидации и сети.
 * @dependencies: vitest, ./order-chat.api
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiGetMock = vi.fn();
const apiPostMock = vi.fn();
const loggerErrorMock = vi.fn();

vi.mock('./client', () => ({
  apiGet: (...args: unknown[]) => apiGetMock(...args),
  apiPost: (...args: unknown[]) => apiPostMock(...args),
}));

vi.mock('@/services/logger.service', () => ({
  driverLogger: {
    error: (...args: unknown[]) => loggerErrorMock(...args),
  },
}));

// eslint-disable-next-line import/first
import {
  getOrderChatMessages,
  sendOrderChatMessage,
} from '@/api/order-chat.api';

describe('order-chat.api', () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    apiPostMock.mockReset();
    loggerErrorMock.mockReset();
  });

  it('передаёт limit, beforeId, afterId и since в GET /driver/orders/:id/chat', async () => {
    apiGetMock.mockResolvedValue({
      items: [
        {
          id: 'm1',
          orderId: 'ord-1',
          senderRole: 'client',
          senderId: 'c1',
          text: 'Подъехал?',
          createdAt: '2026-12-16T10:00:00.000Z',
        },
      ],
      hasMore: true,
      unreadCount: 1,
      nextBeforeId: 'm0',
      latestId: 'm1',
    });

    const page = await getOrderChatMessages('ord-1', {
      limit: 50,
      beforeId: 'm-prev',
      afterId: 'm-after',
      since: '2026-12-16T09:50:00.000Z',
    });

    expect(apiGetMock).toHaveBeenCalledWith('driver/orders/ord-1/chat', {
      searchParams: {
        limit: '50',
        beforeId: 'm-prev',
        afterId: 'm-after',
        since: '2026-12-16T09:50:00.000Z',
      },
    });
    expect(page.items).toHaveLength(1);
    expect(page.nextBeforeId).toBe('m0');
    expect(page.latestId).toBe('m1');
  });

  it('логирует и бросает ошибку при невалидном ответе GET', async () => {
    apiGetMock.mockResolvedValue({ items: 'broken' });

    await expect(getOrderChatMessages('ord-1')).rejects.toThrow(
      'Не удалось прочитать сообщения чата',
    );
    expect(loggerErrorMock).toHaveBeenCalledOnce();
  });

  it('отправляет POST с обрезанным текстом и возвращает OrderChatMessageDto', async () => {
    apiPostMock.mockResolvedValue({
      id: 'm-new',
      orderId: 'ord-1',
      senderRole: 'driver',
      senderId: 'd1',
      text: 'Подъезжаю',
      createdAt: '2026-12-16T10:02:00.000Z',
    });

    const dto = await sendOrderChatMessage('ord-1', '  Подъезжаю  ');

    expect(apiPostMock).toHaveBeenCalledWith('driver/orders/ord-1/chat', {
      text: 'Подъезжаю',
    });
    expect(dto.id).toBe('m-new');
    expect(dto.senderRole).toBe('driver');
  });

  it('отклоняет пустое или слишком длинное сообщение до сетевого вызова', async () => {
    await expect(sendOrderChatMessage('ord-1', '   ')).rejects.toThrow();
    await expect(sendOrderChatMessage('ord-1', 'a'.repeat(2001))).rejects.toThrow();
    expect(apiPostMock).not.toHaveBeenCalled();
  });

  it('превращает техническую сетевую ошибку в понятный текст для водителя', async () => {
    apiPostMock.mockRejectedValue(
      new Error('Request failed with status code 502: POST https://example.com'),
    );

    await expect(sendOrderChatMessage('ord-1', 'Выхожу')).rejects.toThrow(
      'Сообщение не ушло. Проверьте связь и попробуйте ещё раз.',
    );
    expect(loggerErrorMock).toHaveBeenCalledOnce();
  });
});
