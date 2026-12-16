/**
 * @file: src/hooks/useOrderChat.ts
 * @description:
 *   Хук чата водителя с пассажиром по активному заказу:
 *   загрузка истории, подгрузка ранних сообщений (`beforeId`),
 *   отправка сообщений, сброс непрочитанных при открытии модала.
 * @dependencies: react, @/stores/order-chat.store, @/stores/connection.store
 * @created: 2026-12-16 (HQ-017B)
 */

import { useCallback, useEffect, useRef } from 'react';
import { useConnectionStore } from '@/stores/connection.store';
import {
  createEmptyOrderChatThread,
  useOrderChatStore,
} from '@/stores/order-chat.store';

const EMPTY_THREAD = createEmptyOrderChatThread();

export interface UseOrderChatOptions {
  /** Открыт ли сейчас модал чата для этого заказа. */
  isOpen?: boolean;
  /** Отметка времени по умолчанию для подсчёта непрочитанных до первого открытия. */
  sinceFallback?: string | null;
}

export function useOrderChat(
  orderId: string | null,
  options: UseOrderChatOptions = {},
) {
  const { isOpen = false, sinceFallback = null } = options;
  const isNetworkOnline = useConnectionStore((s) => s.isNetworkOnline);
  const wasOfflineRef = useRef(!isNetworkOnline);

  const thread = useOrderChatStore((s) =>
    orderId ? (s.threads[orderId] ?? EMPTY_THREAD) : EMPTY_THREAD,
  );
  const setActiveOrder = useOrderChatStore((s) => s.setActiveOrder);
  const openChat = useOrderChatStore((s) => s.openChat);
  const closeChat = useOrderChatStore((s) => s.closeChat);
  const markAsReadAction = useOrderChatStore((s) => s.markAsRead);
  const clearSendErrorAction = useOrderChatStore((s) => s.clearSendError);
  const loadInitial = useOrderChatStore((s) => s.loadInitial);
  const loadOlderAction = useOrderChatStore((s) => s.loadOlder);
  const sendMessage = useOrderChatStore((s) => s.sendMessage);

  // Синхронизация текущего выбранного заказа на экране.
  useEffect(() => {
    setActiveOrder(orderId);
  }, [orderId, setActiveOrder]);

  // Начальная загрузка истории без зацикливания при ошибке сервера.
  useEffect(() => {
    if (!orderId) return;
    if (!thread.loadedOnce && !thread.isLoadingInitial && !thread.error && isNetworkOnline) {
      void loadInitial(orderId, { sinceFallback });
    }
  }, [
    orderId,
    sinceFallback,
    thread.loadedOnce,
    thread.isLoadingInitial,
    thread.error,
    isNetworkOnline,
    loadInitial,
  ]);

  // Повторная попытка только при восстановлении сети после оффлайна.
  useEffect(() => {
    const recovered = wasOfflineRef.current && isNetworkOnline;
    wasOfflineRef.current = !isNetworkOnline;
    if (recovered && orderId && !thread.loadedOnce && !thread.isLoadingInitial) {
      void loadInitial(orderId, { sinceFallback, force: true });
    }
  }, [
    isNetworkOnline,
    orderId,
    sinceFallback,
    thread.loadedOnce,
    thread.isLoadingInitial,
    loadInitial,
  ]);

  // При открытии модала сбрасываем непрочитанные; при закрытии — освобождаем openOrderId.
  useEffect(() => {
    if (!orderId) return;
    if (isOpen) {
      openChat(orderId);
      if (!thread.loadedOnce && !thread.isLoadingInitial && !thread.error && isNetworkOnline) {
        void loadInitial(orderId, { sinceFallback });
      }
      return () => {
        closeChat(orderId);
      };
    }
    closeChat(orderId);
    return undefined;
  }, [
    orderId,
    isOpen,
    sinceFallback,
    thread.loadedOnce,
    thread.isLoadingInitial,
    thread.error,
    isNetworkOnline,
    openChat,
    closeChat,
    loadInitial,
  ]);

  const loadOlder = useCallback(async () => {
    if (!orderId) return;
    await loadOlderAction(orderId);
  }, [orderId, loadOlderAction]);

  const retry = useCallback(async () => {
    if (!orderId) return;
    await loadInitial(orderId, { sinceFallback, force: true });
  }, [orderId, sinceFallback, loadInitial]);

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      if (!orderId) return false;
      return sendMessage(orderId, text);
    },
    [orderId, sendMessage],
  );

  const markAsRead = useCallback(() => {
    if (!orderId) return;
    markAsReadAction(orderId);
  }, [orderId, markAsReadAction]);

  const clearSendError = useCallback(() => {
    if (!orderId) return;
    clearSendErrorAction(orderId);
  }, [orderId, clearSendErrorAction]);

  return {
    messages: thread.messages,
    optimisticIds: thread.optimisticIds,
    unreadCount: thread.unreadCount,
    hasMore: thread.hasMore,
    isLoading: thread.isLoadingInitial,
    isLoadingOlder: thread.isLoadingOlder,
    sending: thread.isSending,
    error: thread.error,
    sendError: thread.sendError,
    loadOlder,
    retry,
    send,
    markAsRead,
    clearSendError,
  };
}

/** Суммарное количество непрочитанных сообщений во всех активных заказах. */
export function useTotalOrderChatUnread(): number {
  return useOrderChatStore((s) =>
    Object.values(s.threads).reduce((sum, thread) => sum + thread.unreadCount, 0),
  );
}
