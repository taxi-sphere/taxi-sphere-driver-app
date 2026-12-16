/**
 * @file: src/stores/order-chat.store.ts
 * @description:
 *   Состояние встроенного чата по активным заказам (ключ — `orderId`).
 *
 *   Обеспечивает:
 *   - хранение лент по `orderId` (включая одновременную работу с встречным заказом);
 *   - дедупликацию по `id` и хронологическую сортировку;
 *   - оптимистичную отправку с примирением эха из Socket.IO `'order:message'`;
 *   - курсорную подгрузку истории (`beforeId`) и дозагрузку пропусков после реконнекта (`afterId`);
 *   - подсчёт непрочитанных для закрытого модала и сброс при открытии;
 *   - очистку состояния при завершении/отмене/смене заказа.
 *
 *   Модуль намеренно не импортирует `react-native`, чтобы тестироваться в чистом Node (Vitest).
 * @dependencies: zustand, @/api/order-chat.api, @/schemas/order-chat.schema, @/types/order-chat
 * @created: 2026-12-16 (HQ-017B)
 */

import { create } from 'zustand';
import {
  DEFAULT_ORDER_CHAT_LIMIT,
  getOrderChatMessages,
  sendOrderChatMessage,
} from '@/api/order-chat.api';
import { normalizeOrderChatSocketEvent } from '@/schemas/order-chat.schema';
import type { OrderChatMessageDto } from '@/types/order-chat';

const OPTIMISTIC_ID_PREFIX = '__optimistic__:';
let optimisticSeq = 0;

export interface OrderChatThread {
  messages: OrderChatMessageDto[];
  /** Временные ID оптимистичных сообщений: `tempId -> trimmedText`. */
  optimisticIds: Record<string, string>;
  hasMore: boolean;
  nextBeforeId: string | null;
  latestId: string | null;
  unreadCount: number;
  lastReadAt: string | null;
  isLoadingInitial: boolean;
  isLoadingOlder: boolean;
  isSyncingDelta: boolean;
  isSending: boolean;
  loadedOnce: boolean;
  error: string | null;
  sendError: string | null;
}

export function createEmptyOrderChatThread(): OrderChatThread {
  return {
    messages: [],
    optimisticIds: {},
    hasMore: false,
    nextBeforeId: null,
    latestId: null,
    unreadCount: 0,
    lastReadAt: null,
    isLoadingInitial: false,
    isLoadingOlder: false,
    isSyncingDelta: false,
    isSending: false,
    loadedOnce: false,
    error: null,
    sendError: null,
  };
}

/**
 * Слияние и дедупликация сообщений по `id` с сохранением хронологического порядка.
 */
export function mergeOrderChatMessages(
  existing: OrderChatMessageDto[],
  incoming: OrderChatMessageDto[],
): OrderChatMessageDto[] {
  const byId = new Map<string, OrderChatMessageDto>();
  for (const msg of existing) {
    byId.set(msg.id, msg);
  }
  for (const msg of incoming) {
    byId.set(msg.id, msg);
  }

  return Array.from(byId.values()).sort((a, b) => {
    const ta = Date.parse(a.createdAt);
    const tb = Date.parse(b.createdAt);
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
      return ta - tb;
    }
    return 0;
  });
}

function isOptimisticId(id: string): boolean {
  return id.startsWith(OPTIMISTIC_ID_PREFIX);
}

function firstServerMessageId(
  messages: OrderChatMessageDto[],
  optimisticIds: Record<string, string>,
): string | null {
  for (const msg of messages) {
    if (!isOptimisticId(msg.id) && !optimisticIds[msg.id]) {
      return msg.id;
    }
  }
  return null;
}

function lastServerMessageId(
  messages: OrderChatMessageDto[],
  optimisticIds: Record<string, string>,
): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg && !isOptimisticId(msg.id) && !optimisticIds[msg.id]) {
      return msg.id;
    }
  }
  return null;
}

function isOtherParticipant(role: OrderChatMessageDto['senderRole']): boolean {
  return role === 'client' || role === 'dispatcher';
}

function reconcileOptimisticEcho(
  messages: OrderChatMessageDto[],
  optimisticIds: Record<string, string>,
  incomingList: OrderChatMessageDto[],
): {
  cleanedMessages: OrderChatMessageDto[];
  nextOptimisticIds: Record<string, string>;
} {
  let nextOptimisticIds = optimisticIds;
  let removedAny = false;
  const idsToRemove = new Set<string>();

  for (const incoming of incomingList) {
    if (incoming.senderRole !== 'driver') continue;
    const normalizedText = incoming.text.trim();
    for (const [tempId, pendingText] of Object.entries(nextOptimisticIds)) {
      if (!idsToRemove.has(tempId) && pendingText === normalizedText) {
        idsToRemove.add(tempId);
        if (!removedAny) {
          nextOptimisticIds = { ...nextOptimisticIds };
          removedAny = true;
        }
        delete nextOptimisticIds[tempId];
        break;
      }
    }
  }

  if (!removedAny) {
    return { cleanedMessages: messages, nextOptimisticIds };
  }

  return {
    cleanedMessages: messages.filter((m) => !idsToRemove.has(m.id)),
    nextOptimisticIds,
  };
}

export interface ReceiveSocketMessageResult {
  accepted: boolean;
  shouldNotify: boolean;
  message: OrderChatMessageDto | null;
}

export interface OrderChatState {
  activeOrderId: string | null;
  activeOrderIds: string[];
  hasSyncedActiveOrders: boolean;
  openOrderId: string | null;
  threads: Record<string, OrderChatThread>;
  /** Счётчик очисток по orderId — защищает от записи устаревших HTTP-ответов после clearOrder. */
  orderEpochs: Record<string, number>;

  isActiveOrder: (orderId: string) => boolean;
  setActiveOrder: (orderId: string | null) => void;
  registerActiveOrder: (orderId: string) => void;
  syncActiveOrders: (orderIds: string[]) => void;

  openChat: (orderId: string) => void;
  closeChat: (orderId?: string) => void;
  markAsRead: (orderId: string) => void;
  clearSendError: (orderId: string) => void;

  loadInitial: (
    orderId: string,
    options?: { sinceFallback?: string | null; force?: boolean },
  ) => Promise<void>;
  loadOlder: (orderId: string) => Promise<void>;
  syncDelta: (orderId: string) => Promise<{ newIncomingCount: number }>;
  syncAllActiveDeltas: () => Promise<{ newIncomingCount: number }>;
  sendMessage: (orderId: string, text: string) => Promise<boolean>;
  receiveSocketMessage: (payload: unknown) => ReceiveSocketMessageResult;

  clearOrder: (orderId: string) => void;
  reset: () => void;
}

export const useOrderChatStore = create<OrderChatState>((set, get) => ({
  activeOrderId: null,
  activeOrderIds: [],
  hasSyncedActiveOrders: false,
  openOrderId: null,
  threads: {},
  orderEpochs: {},

  isActiveOrder: (orderId) => {
    const s = get();
    return s.activeOrderIds.includes(orderId) || s.activeOrderId === orderId;
  },

  setActiveOrder: (orderId) =>
    set((s) => {
      if (!orderId) {
        return {
          activeOrderId: null,
          openOrderId: null,
        };
      }
      const nextActiveIds = s.activeOrderIds.includes(orderId)
        ? s.activeOrderIds
        : [...s.activeOrderIds, orderId];
      return {
        activeOrderId: orderId,
        activeOrderIds: nextActiveIds,
        openOrderId: s.openOrderId === orderId ? s.openOrderId : null,
      };
    }),

  registerActiveOrder: (orderId) =>
    set((s) => {
      if (!orderId) return s;
      const nextActiveIds = s.activeOrderIds.includes(orderId)
        ? s.activeOrderIds
        : [...s.activeOrderIds, orderId];
      return {
        activeOrderIds: nextActiveIds,
        activeOrderId: s.activeOrderId ?? orderId,
      };
    }),

  syncActiveOrders: (orderIds) =>
    set((s) => {
      const uniqueIds = Array.from(new Set(orderIds.filter(Boolean)));
      const activeSet = new Set(uniqueIds);

      let nextThreads = s.threads;
      let nextEpochs = s.orderEpochs;
      let threadsChanged = false;

      for (const existingOrderId of Object.keys(s.threads)) {
        if (!activeSet.has(existingOrderId)) {
          if (!threadsChanged) {
            nextThreads = { ...s.threads };
            nextEpochs = { ...s.orderEpochs };
            threadsChanged = true;
          }
          delete nextThreads[existingOrderId];
          nextEpochs[existingOrderId] = (nextEpochs[existingOrderId] ?? 0) + 1;
        }
      }

      const nextActiveOrderId =
        s.activeOrderId && activeSet.has(s.activeOrderId)
          ? s.activeOrderId
          : (uniqueIds[0] ?? null);
      const nextOpenOrderId =
        s.openOrderId && activeSet.has(s.openOrderId) ? s.openOrderId : null;

      return {
        hasSyncedActiveOrders: true,
        activeOrderIds: uniqueIds,
        activeOrderId: nextActiveOrderId,
        openOrderId: nextOpenOrderId,
        threads: nextThreads,
        orderEpochs: nextEpochs,
      };
    }),

  openChat: (orderId) =>
    set((s) => {
      const thread = s.threads[orderId] ?? createEmptyOrderChatThread();
      return {
        openOrderId: orderId,
        threads: {
          ...s.threads,
          [orderId]: {
            ...thread,
            unreadCount: 0,
            lastReadAt: new Date().toISOString(),
            sendError: null,
          },
        },
      };
    }),

  closeChat: (orderId) =>
    set((s) => {
      if (!s.openOrderId) return s;
      if (orderId && s.openOrderId !== orderId) return s;
      return { openOrderId: null };
    }),

  markAsRead: (orderId) =>
    set((s) => {
      const thread = s.threads[orderId] ?? createEmptyOrderChatThread();
      return {
        threads: {
          ...s.threads,
          [orderId]: {
            ...thread,
            unreadCount: 0,
            lastReadAt: new Date().toISOString(),
          },
        },
      };
    }),

  clearSendError: (orderId) =>
    set((s) => {
      const thread = s.threads[orderId];
      if (!thread || !thread.sendError) return s;
      return {
        threads: {
          ...s.threads,
          [orderId]: { ...thread, sendError: null },
        },
      };
    }),

  loadInitial: async (orderId, options) => {
    const existing = get().threads[orderId] ?? createEmptyOrderChatThread();
    if (existing.isLoadingInitial) return;
    if (existing.loadedOnce && !options?.force) return;

    const epoch = get().orderEpochs[orderId] ?? 0;
    const since = existing.lastReadAt ?? options?.sinceFallback ?? null;

    set((s) => ({
      threads: {
        ...s.threads,
        [orderId]: {
          ...(s.threads[orderId] ?? createEmptyOrderChatThread()),
          isLoadingInitial: true,
          error: null,
        },
      },
    }));

    try {
      const page = await getOrderChatMessages(orderId, {
        limit: DEFAULT_ORDER_CHAT_LIMIT,
        since,
      });

      if ((get().orderEpochs[orderId] ?? 0) !== epoch) return;

      set((s) => {
        const current = s.threads[orderId] ?? createEmptyOrderChatThread();
        const { cleanedMessages, nextOptimisticIds } = reconcileOptimisticEcho(
          current.messages,
          current.optimisticIds,
          page.items,
        );
        const merged = mergeOrderChatMessages(cleanedMessages, page.items);
        const isOpen = s.openOrderId === orderId;
        const oldestId = page.items[0]?.id ?? null;
        const nextBeforeId =
          page.nextBeforeId !== undefined
            ? page.nextBeforeId
            : page.hasMore
              ? oldestId
              : null;
        const latestId =
          page.latestId ??
          lastServerMessageId(merged, nextOptimisticIds) ??
          current.latestId;

        return {
          threads: {
            ...s.threads,
            [orderId]: {
              ...current,
              messages: merged,
              optimisticIds: nextOptimisticIds,
              hasMore: page.hasMore,
              nextBeforeId,
              latestId,
              unreadCount: isOpen
                ? 0
                : Math.max(page.unreadCount, current.unreadCount),
              lastReadAt: isOpen ? new Date().toISOString() : current.lastReadAt,
              isLoadingInitial: false,
              loadedOnce: true,
              error: null,
            },
          },
        };
      });
    } catch (error) {
      if ((get().orderEpochs[orderId] ?? 0) !== epoch) return;
      const message =
        error instanceof Error ? error.message : 'Не удалось загрузить переписку';
      set((s) => {
        const current = s.threads[orderId] ?? createEmptyOrderChatThread();
        return {
          threads: {
            ...s.threads,
            [orderId]: {
              ...current,
              isLoadingInitial: false,
              error: message,
            },
          },
        };
      });
    }
  },

  loadOlder: async (orderId) => {
    const existing = get().threads[orderId];
    if (!existing || !existing.hasMore || existing.isLoadingOlder) return;

    const beforeId =
      existing.nextBeforeId ??
      firstServerMessageId(existing.messages, existing.optimisticIds);
    if (!beforeId) return;

    const epoch = get().orderEpochs[orderId] ?? 0;

    set((s) => {
      const current = s.threads[orderId] ?? createEmptyOrderChatThread();
      return {
        threads: {
          ...s.threads,
          [orderId]: {
            ...current,
            isLoadingOlder: true,
            error: null,
          },
        },
      };
    });

    try {
      const page = await getOrderChatMessages(orderId, {
        limit: DEFAULT_ORDER_CHAT_LIMIT,
        beforeId,
      });

      if ((get().orderEpochs[orderId] ?? 0) !== epoch) return;

      set((s) => {
        const current = s.threads[orderId] ?? createEmptyOrderChatThread();
        const { cleanedMessages, nextOptimisticIds } = reconcileOptimisticEcho(
          current.messages,
          current.optimisticIds,
          page.items,
        );
        const merged = mergeOrderChatMessages(page.items, cleanedMessages);
        const oldestId = page.items[0]?.id ?? null;
        const nextBeforeId =
          page.nextBeforeId !== undefined
            ? page.nextBeforeId
            : page.hasMore && oldestId && oldestId !== beforeId
              ? oldestId
              : null;
        const hasMore = page.items.length === 0 ? false : page.hasMore;

        return {
          threads: {
            ...s.threads,
            [orderId]: {
              ...current,
              messages: merged,
              optimisticIds: nextOptimisticIds,
              hasMore,
              nextBeforeId,
              isLoadingOlder: false,
              error: null,
            },
          },
        };
      });
    } catch (error) {
      if ((get().orderEpochs[orderId] ?? 0) !== epoch) return;
      const message =
        error instanceof Error ? error.message : 'Не удалось загрузить ранние сообщения';
      set((s) => {
        const current = s.threads[orderId] ?? createEmptyOrderChatThread();
        return {
          threads: {
            ...s.threads,
            [orderId]: {
              ...current,
              isLoadingOlder: false,
              error: message,
            },
          },
        };
      });
    }
  },

  syncDelta: async (orderId) => {
    const existing = get().threads[orderId];
    if (existing?.isSyncingDelta) return { newIncomingCount: 0 };

    if (!existing || !existing.loadedOnce || !existing.latestId) {
      const prevIds = new Set(existing?.messages.map((m) => m.id) ?? []);
      await get().loadInitial(orderId, { force: true });
      const after = get().threads[orderId];
      if (!after || get().openOrderId === orderId) return { newIncomingCount: 0 };
      const newIncomingCount = after.messages.filter(
        (m) => !prevIds.has(m.id) && isOtherParticipant(m.senderRole),
      ).length;
      return { newIncomingCount };
    }

    const epoch = get().orderEpochs[orderId] ?? 0;
    const afterId = existing.latestId;
    const since = existing.lastReadAt;

    set((s) => {
      const current = s.threads[orderId] ?? createEmptyOrderChatThread();
      return {
        threads: {
          ...s.threads,
          [orderId]: {
            ...current,
            isSyncingDelta: true,
          },
        },
      };
    });

    try {
      const page = await getOrderChatMessages(orderId, {
        limit: DEFAULT_ORDER_CHAT_LIMIT,
        afterId,
        since,
      });

      if ((get().orderEpochs[orderId] ?? 0) !== epoch) {
        return { newIncomingCount: 0 };
      }

      let newIncomingCount = 0;

      set((s) => {
        const current = s.threads[orderId] ?? createEmptyOrderChatThread();
        const existingIds = new Set(current.messages.map((m) => m.id));
        const { cleanedMessages, nextOptimisticIds } = reconcileOptimisticEcho(
          current.messages,
          current.optimisticIds,
          page.items,
        );

        newIncomingCount = page.items.filter(
          (m) => !existingIds.has(m.id) && isOtherParticipant(m.senderRole),
        ).length;

        const merged = mergeOrderChatMessages(cleanedMessages, page.items);
        const isOpen = s.openOrderId === orderId;
        const latestId =
          page.latestId ??
          lastServerMessageId(merged, nextOptimisticIds) ??
          current.latestId;

        const nextUnread = isOpen
          ? 0
          : page.unreadCount > 0
            ? Math.max(current.unreadCount + newIncomingCount, page.unreadCount)
            : current.unreadCount + newIncomingCount;

        return {
          threads: {
            ...s.threads,
            [orderId]: {
              ...current,
              messages: merged,
              optimisticIds: nextOptimisticIds,
              latestId,
              unreadCount: nextUnread,
              lastReadAt: isOpen ? new Date().toISOString() : current.lastReadAt,
              isSyncingDelta: false,
            },
          },
        };
      });

      return { newIncomingCount };
    } catch {
      if ((get().orderEpochs[orderId] ?? 0) !== epoch) {
        return { newIncomingCount: 0 };
      }
      set((s) => {
        const current = s.threads[orderId];
        if (!current) return s;
        return {
          threads: {
            ...s.threads,
            [orderId]: {
              ...current,
              isSyncingDelta: false,
            },
          },
        };
      });
      return { newIncomingCount: 0 };
    }
  },

  syncAllActiveDeltas: async () => {
    const state = get();
    const targets = new Set<string>(state.activeOrderIds);
    if (state.activeOrderId) targets.add(state.activeOrderId);
    for (const orderId of Object.keys(state.threads)) {
      if (!state.hasSyncedActiveOrders || targets.has(orderId)) {
        targets.add(orderId);
      }
    }

    if (targets.size === 0) return { newIncomingCount: 0 };

    const results = await Promise.all(
      Array.from(targets).map((orderId) => get().syncDelta(orderId)),
    );
    const total = results.reduce((sum, r) => sum + r.newIncomingCount, 0);
    return { newIncomingCount: total };
  },

  sendMessage: async (orderId, text) => {
    const trimmed = text.trim();
    if (!trimmed) return false;

    const epoch = get().orderEpochs[orderId] ?? 0;
    optimisticSeq += 1;
    const tempId = `${OPTIMISTIC_ID_PREFIX}${optimisticSeq}`;
    const optimisticMessage: OrderChatMessageDto = {
      id: tempId,
      orderId,
      senderRole: 'driver',
      senderId: null,
      text: trimmed,
      createdAt: new Date().toISOString(),
    };

    set((s) => {
      const current = s.threads[orderId] ?? createEmptyOrderChatThread();
      return {
        threads: {
          ...s.threads,
          [orderId]: {
            ...current,
            messages: mergeOrderChatMessages(current.messages, [optimisticMessage]),
            optimisticIds: { ...current.optimisticIds, [tempId]: trimmed },
            isSending: true,
            sendError: null,
            unreadCount: 0,
            lastReadAt: new Date().toISOString(),
          },
        },
      };
    });

    try {
      const created = await sendOrderChatMessage(orderId, trimmed);
      if ((get().orderEpochs[orderId] ?? 0) !== epoch) return true;

      set((s) => {
        const current = s.threads[orderId] ?? createEmptyOrderChatThread();
        const nextOptimistic = { ...current.optimisticIds };
        delete nextOptimistic[tempId];
        const withoutTemp = current.messages.filter((m) => m.id !== tempId);
        const merged = mergeOrderChatMessages(withoutTemp, [created]);
        const hasPending = Object.keys(nextOptimistic).length > 0;

        return {
          threads: {
            ...s.threads,
            [orderId]: {
              ...current,
              messages: merged,
              optimisticIds: nextOptimistic,
              latestId: lastServerMessageId(merged, nextOptimistic) ?? created.id,
              isSending: hasPending,
              sendError: null,
              loadedOnce: true,
            },
          },
        };
      });

      return true;
    } catch (error) {
      if ((get().orderEpochs[orderId] ?? 0) !== epoch) return false;
      const errMsg =
        error instanceof Error
          ? error.message
          : 'Сообщение не ушло. Проверьте связь и попробуйте ещё раз.';

      set((s) => {
        const current = s.threads[orderId] ?? createEmptyOrderChatThread();
        const nextOptimistic = { ...current.optimisticIds };
        delete nextOptimistic[tempId];
        const withoutTemp = current.messages.filter((m) => m.id !== tempId);
        const hasPending = Object.keys(nextOptimistic).length > 0;

        return {
          threads: {
            ...s.threads,
            [orderId]: {
              ...current,
              messages: withoutTemp,
              optimisticIds: nextOptimistic,
              isSending: hasPending,
              sendError: errMsg,
            },
          },
        };
      });

      return false;
    }
  },

  receiveSocketMessage: (payload) => {
    const msg = normalizeOrderChatSocketEvent(payload);
    if (!msg) {
      return { accepted: false, shouldNotify: false, message: null };
    }

    const state = get();
    if (state.hasSyncedActiveOrders) {
      const known =
        state.activeOrderIds.includes(msg.orderId) ||
        state.activeOrderId === msg.orderId;
      if (!known) {
        return { accepted: false, shouldNotify: false, message: null };
      }
    } else if (state.activeOrderId !== null && state.activeOrderId !== msg.orderId) {
      return { accepted: false, shouldNotify: false, message: null };
    }

    const existing = state.threads[msg.orderId] ?? createEmptyOrderChatThread();
    if (existing.messages.some((m) => m.id === msg.id)) {
      return { accepted: true, shouldNotify: false, message: msg };
    }

    const isOpen = state.openOrderId === msg.orderId;
    const shouldNotify = !isOpen && isOtherParticipant(msg.senderRole);

    set((s) => {
      const current = s.threads[msg.orderId] ?? createEmptyOrderChatThread();
      if (current.messages.some((m) => m.id === msg.id)) return s;

      const { cleanedMessages, nextOptimisticIds } = reconcileOptimisticEcho(
        current.messages,
        current.optimisticIds,
        [msg],
      );
      const merged = mergeOrderChatMessages(cleanedMessages, [msg]);
      const openNow = s.openOrderId === msg.orderId;
      const bumpUnread = !openNow && isOtherParticipant(msg.senderRole);

      return {
        threads: {
          ...s.threads,
          [msg.orderId]: {
            ...current,
            messages: merged,
            optimisticIds: nextOptimisticIds,
            latestId:
              lastServerMessageId(merged, nextOptimisticIds) ??
              current.latestId ??
              msg.id,
            unreadCount: bumpUnread
              ? current.unreadCount + 1
              : openNow
                ? 0
                : current.unreadCount,
            lastReadAt: openNow ? new Date().toISOString() : current.lastReadAt,
          },
        },
      };
    });

    return { accepted: true, shouldNotify, message: msg };
  },

  clearOrder: (orderId) =>
    set((s) => {
      const nextThreads = { ...s.threads };
      delete nextThreads[orderId];
      const nextActiveIds = s.activeOrderIds.filter((id) => id !== orderId);
      const nextActiveOrderId =
        s.activeOrderId === orderId ? (nextActiveIds[0] ?? null) : s.activeOrderId;
      const nextOpenOrderId = s.openOrderId === orderId ? null : s.openOrderId;

      return {
        threads: nextThreads,
        activeOrderIds: nextActiveIds,
        activeOrderId: nextActiveOrderId,
        openOrderId: nextOpenOrderId,
        orderEpochs: {
          ...s.orderEpochs,
          [orderId]: (s.orderEpochs[orderId] ?? 0) + 1,
        },
      };
    }),

  reset: () =>
    set({
      activeOrderId: null,
      activeOrderIds: [],
      hasSyncedActiveOrders: false,
      openOrderId: null,
      threads: {},
      orderEpochs: {},
    }),
}));
