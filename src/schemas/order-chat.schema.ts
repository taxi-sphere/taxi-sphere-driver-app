/**
 * @file: src/schemas/order-chat.schema.ts
 * @description:
 *   Zod-схемы и нормализация сообщений встроенного чата заказа
 *   (REST API + Socket.IO событие `order:message`).
 * @dependencies: zod, @/types/order-chat
 * @created: 2026-12-16 (HQ-017B)
 */

import { z } from 'zod';
import type { OrderChatMessageDto, OrderChatSenderRole } from '@/types/order-chat';

/** Максимальная длина сообщения в чате заказа (синхронизировано с сервером). */
export const ORDER_CHAT_MAX_LENGTH = 2000;

export const orderChatSenderRoleSchema = z.enum([
  'client',
  'driver',
  'dispatcher',
  'system',
]);

export const orderChatMessageSchema = z.object({
  id: z.string().min(1),
  orderId: z.string().min(1),
  senderRole: orderChatSenderRoleSchema,
  senderId: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  text: z.string(),
  createdAt: z.string().min(1),
});

export const orderChatPageSchema = z.object({
  items: z.array(orderChatMessageSchema),
  hasMore: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  unreadCount: z
    .number()
    .nullish()
    .transform((v) => v ?? 0),
  nextBeforeId: z.string().nullish(),
  latestId: z.string().nullish(),
});

const rawSocketRoleSchema = z
  .enum(['client', 'driver', 'dispatcher', 'system', 'admin'])
  .transform((role): OrderChatSenderRole => (role === 'admin' ? 'dispatcher' : role));

const rawSocketMessageBodySchema = z.object({
  id: z.string().min(1).optional(),
  messageId: z.string().min(1).optional(),
  orderId: z.string().min(1).optional(),
  senderRole: rawSocketRoleSchema.optional(),
  authorRole: rawSocketRoleSchema.optional(),
  senderId: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  text: z.string(),
  createdAt: z.string().min(1),
});

/**
 * Разобрать входящий payload Socket.IO события `order:message`.
 *
 * Поддерживает оба формата:
 * 1) плоский `OrderChatMessageDto` (включая поля `messageId` / `authorRole` старого эмиттера);
 * 2) обёртку `{ orderId, message: OrderChatMessageDto }`.
 */
export function normalizeOrderChatSocketEvent(
  payload: unknown,
): OrderChatMessageDto | null {
  if (!payload || typeof payload !== 'object') return null;

  const record = payload as Record<string, unknown>;
  const hasWrappedMessage =
    record.message !== null && typeof record.message === 'object';

  const outerOrderId =
    typeof record.orderId === 'string' && record.orderId.length > 0
      ? record.orderId
      : undefined;

  const candidate = hasWrappedMessage ? record.message : record;
  const parsed = rawSocketMessageBodySchema.safeParse(candidate);
  if (!parsed.success) return null;

  const data = parsed.data;
  const id = data.id ?? data.messageId;
  const orderId = data.orderId ?? outerOrderId;
  const senderRole = data.senderRole ?? data.authorRole;

  if (!id || !orderId || !senderRole) return null;

  return {
    id,
    orderId,
    senderRole,
    senderId: data.senderId,
    text: data.text,
    createdAt: data.createdAt,
  };
}
