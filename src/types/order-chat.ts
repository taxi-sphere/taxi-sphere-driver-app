/**
 * @file: src/types/order-chat.ts
 * @description:
 *   Типы встроенного чата водителя с пассажиром по активному заказу.
 *   Контракт совпадает с `GET/POST /api/v1/driver/orders/:orderId/chat`.
 * @dependencies: нет
 * @created: 2026-12-16 (HQ-017B)
 */

/** Роль отправителя сообщения в чате заказа. */
export type OrderChatSenderRole = 'client' | 'driver' | 'dispatcher' | 'system';

/** Сообщение встроенного чата заказа (DTO сервера). */
export interface OrderChatMessageDto {
  id: string;
  orderId: string;
  senderRole: OrderChatSenderRole;
  senderId: string | null;
  text: string;
  createdAt: string;
}

/** Страница истории / дельты чата заказа. */
export interface OrderChatPage {
  /** В хронологическом порядке (от старых к новым). */
  items: OrderChatMessageDto[];
  /** Есть ли более ранние сообщения для подгрузки по `beforeId`. */
  hasMore: boolean;
  /** Сколько сообщений от других участников пришло после `since`. */
  unreadCount: number;
  /** Курсор для подгрузки более ранних сообщений (`beforeId`). */
  nextBeforeId?: string | null;
  /** Идентификатор самого свежего сообщения для дельты (`afterId`). */
  latestId?: string | null;
}

/** Параметры чтения истории и дозагрузки дельты чата заказа. */
export interface GetOrderChatParams {
  limit?: number;
  beforeId?: string | null;
  afterId?: string | null;
  since?: string | null;
}
