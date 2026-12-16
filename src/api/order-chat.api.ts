/**
 * @file: src/api/order-chat.api.ts
 * @description:
 *   API-клиент встроенного чата водителя с пассажиром по активному заказу:
 *   `GET/POST /api/v1/driver/orders/:orderId/chat`.
 * @dependencies: ./client, @/schemas/order-chat.schema, @/services/logger.service,
 *                @/lib/utils, @/types/order-chat
 * @created: 2026-12-16 (HQ-017B)
 */

import { apiGet, apiPost } from './client';
import {
  ORDER_CHAT_MAX_LENGTH,
  orderChatMessageSchema,
  orderChatPageSchema,
} from '@/schemas/order-chat.schema';
import { driverLogger } from '@/services/logger.service';
import { humanApiError } from '@/lib/utils';
import type {
  GetOrderChatParams,
  OrderChatMessageDto,
  OrderChatPage,
} from '@/types/order-chat';

export const DEFAULT_ORDER_CHAT_LIMIT = 50;

/**
 * Получить сообщения чата заказа (начальная загрузка, ранняя история по `beforeId`
 * или дельта после реконнекта по `afterId`).
 */
export async function getOrderChatMessages(
  orderId: string,
  params: GetOrderChatParams = {},
): Promise<OrderChatPage> {
  const searchParams: Record<string, string> = {};
  if (params.limit != null) searchParams.limit = String(params.limit);
  if (params.beforeId) searchParams.beforeId = params.beforeId;
  if (params.afterId) searchParams.afterId = params.afterId;
  if (params.since) searchParams.since = params.since;

  const res = await apiGet(`driver/orders/${encodeURIComponent(orderId)}/chat`, {
    searchParams,
  });
  const parsed = orderChatPageSchema.safeParse(res);

  if (!parsed.success) {
    driverLogger.error('Schema validation failed: order chat', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'order-chat.api',
      action: 'parse_order_chat',
      extra: { orderId, issues: parsed.error?.issues },
    });
    throw new Error('Не удалось прочитать сообщения чата');
  }

  return parsed.data;
}

/**
 * Отправить сообщение пассажиру по активному заказу.
 *
 * Ошибка не проглатывается — водитель должен сразу увидеть, что сообщение
 * не доставлено, и иметь возможность повторить отправку.
 */
export async function sendOrderChatMessage(
  orderId: string,
  text: string,
): Promise<OrderChatMessageDto> {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > ORDER_CHAT_MAX_LENGTH) {
    throw new Error(`Сообщение должно быть от 1 до ${ORDER_CHAT_MAX_LENGTH} символов`);
  }

  let res: unknown;
  try {
    res = await apiPost(`driver/orders/${encodeURIComponent(orderId)}/chat`, {
      text: trimmed,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Ошибка соединения';
    driverLogger.error('Не удалось отправить сообщение в чат заказа', {
      stack: message,
      screen: 'order-chat.api',
      action: 'send_order_message',
      extra: { orderId },
    });
    throw new Error(
      humanApiError(message, 'Сообщение не ушло. Проверьте связь и попробуйте ещё раз.'),
    );
  }

  const parsed = orderChatMessageSchema.safeParse(res);
  if (!parsed.success) {
    driverLogger.error('Schema validation failed: order chat send', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'order-chat.api',
      action: 'parse_send_order_message',
      extra: { orderId, issues: parsed.error?.issues },
    });
    throw new Error('Сервер ответил неожиданно. Сообщение могло не дойти.');
  }

  return parsed.data;
}
