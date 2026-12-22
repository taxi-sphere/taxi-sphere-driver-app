/**
 * @file: src/providers/SocketProvider.tsx
 * @description:
 *   Провайдер Socket.IO: подключает/отключает socket
 *   в зависимости от состояния авторизации.
 *   При ошибке токена — автоматически refresh и переподключение.
 *   Инвалидирует React Query при получении событий.
 * @dependencies: socket.service, auth.store, offer.store, token.service,
 *                @tanstack/react-query, useCurrentOrder (ключ активных заказов)
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-12-22 (HQ-062A — тихое закрытие оффера по order:offer_closed)
 */

import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/stores/auth.store';
import { useBiddingStore } from '@/stores/bidding.store';
import { useChatStore } from '@/stores/chat.store';
import { useDriverStore } from '@/stores/driver.store';
import { useOfferStore } from '@/stores/offer.store';
import { useOrderChatStore } from '@/stores/order-chat.store';
import { normalizeOrderChatSocketEvent } from '@/schemas/order-chat.schema';
import { biddingOrderSchema, currentOrderSchema } from '@/schemas/order.schema';
import {
  clearBiddingOrderBidByIdCache,
  removeBiddingOrderCache,
  updateBiddingOrderPriceCache,
  upsertBiddingOrderCache,
} from '@/lib/bidding';
import { isOrderCurrent } from '@/lib/preorder-timing';
import { formatMoney } from '@/lib/utils';
import { haptics } from '@/lib/haptics';
import { socketService } from '@/services/socket.service';
import { showLocalNotification } from '@/services/notification.service';
import { playSound } from '@/services/sound.service';
import * as tokenService from '@/services/token.service';
import { getApiBase, API_TIMEOUT_MS, fetchServerConfig } from '@/lib/constants';
import { activeOrdersQueryKey } from '@/hooks/useCurrentOrder';
import { biddingOrdersQueryKey } from '@/hooks/useBiddingOrders';
import type { DriverProfile } from '@/types/driver';
import type {
  AvailableOrdersResponse,
  BiddingOrdersResponse,
  CurrentOrder,
} from '@/types/order';

/** Попытка refresh токена, возвращает новый accessToken или null */
async function tryRefreshToken(): Promise<string | null> {
  try {
    const refreshToken = await tokenService.getRefreshToken();
    if (!refreshToken) return null;

    const res = await fetch(`${getApiBase()}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });

    if (!res.ok) return null;

    const data = await res.json();
    if (data.success && data.data?.accessToken) {
      await useAuthStore
        .getState()
        .updateAccessToken(data.data.accessToken, data.data.refreshToken);
      return data.data.accessToken;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Подписка на `order:offer_closed` (HQ-062A, сервис v1.135.0+).
 *
 * Когда клиент переводит заказ в торги через `/boost` (или сервер снимает
 * классическое предложение по другой причине), карточку оффера закрываем тихо —
 * без звука и уведомления об отмене — и обновляем список свободных заказов.
 * При `boosted_to_bidding` дополнительно инвалидируем ленту торгов, чтобы
 * заказ сразу появился по новой цене.
 */
export function registerOrderOfferClosedListener(queryClient: {
  invalidateQueries: (filters: { queryKey: readonly unknown[] }) => unknown;
}): () => void {
  return socketService.onOrderOfferClosed((data) => {
    const orderId = typeof data?.orderId === 'string' ? data.orderId.trim() : '';
    if (!orderId) return;

    useOfferStore.getState().clear(orderId);
    void queryClient.invalidateQueries({ queryKey: ['orders', 'available'] });
    if (data.reason === 'boosted_to_bidding') {
      void queryClient.invalidateQueries({ queryKey: biddingOrdersQueryKey });
    }
  });
}

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const accessToken = useAuthStore((s) => s.accessToken);
  const queryClient = useQueryClient();
  const refreshAttempted = useRef(false);

  // Reconnect при возврате из фона
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && accessToken && !socketService.isConnected()) {
        console.log('[SocketProvider] App resumed, reconnecting socket...');
        socketService.reconnect();
      }
    });
    return () => subscription.remove();
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken) {
      socketService.disconnect();
      useOrderChatStore.getState().reset();
      useBiddingStore.getState().reset();
      refreshAttempted.current = false;
      return;
    }

    refreshAttempted.current = false;

    // Загрузить socket URL с сервера ДО подключения
    fetchServerConfig().finally(() => {
      socketService.connect(accessToken);
    });

    // При ошибке токена — попробовать refresh
    const handleConnectError = async (err: Error) => {
      const isTokenError =
        err.message?.includes('токен') ||
        err.message?.includes('token') ||
        err.message?.includes('Unauthorized') ||
        err.message?.includes('401');

      if (isTokenError && !refreshAttempted.current) {
        refreshAttempted.current = true;
        console.log('[SocketProvider] Token invalid, attempting refresh...');

        const newToken = await tryRefreshToken();
        if (newToken) {
          console.log('[SocketProvider] Refresh successful, reconnecting...');
          socketService.disconnect();
          socketService.connect(newToken);
        } else {
          console.log('[SocketProvider] Refresh failed, logging out...');
          await useAuthStore.getState().logout();
        }
      }
    };

    // Через реестр службы, а не через `getSocket()?.on(...)`: сокета в этот
    // момент ещё НЕТ (его создаёт `connect()` выше, после `await` за
    // конфигом), и прежний обработчик не вешался ни разу — обновление
    // протухшего токена не срабатывало.
    const unsubConnectError = socketService.onConnectError(handleConnectError);

    /**
     * Каждое подключение — повод перечитать данные.
     *
     * Пока связи не было, сервер слал события в пустоту: Socket.IO их не
     * переигрывает, и всё, что случилось за время обрыва (заказ отменили,
     * адрес поправили, баланс изменился), приложение пропустило. Инвалидация
     * на `connect` — единственный честный способ это закрыть; она же
     * отрабатывает первое подключение после запуска.
     */
    const unsubConnected = socketService.onConnected(() => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['driver', 'profile'] });
      void useOrderChatStore
        .getState()
        .syncAllActiveDeltas()
        .then(({ newIncomingCount }) => {
          if (newIncomingCount > 0) {
            void playSound('chat-message');
            haptics.tap();
          }
        });
    });

    // Подписка на события для инвалидации React Query + local notifications
    const unsubNew = socketService.onOrderNew((data) => {
      void (async () => {
        /**
         * Сначала обновляем список, потом решаем, звучать ли (1.5.54).
         *
         * Событие `order:new` сервер рассылает ВСЕМ водителям сразу —
         * «они сами отфильтруют по радиусу и службе». Звук по факту
         * события звенел бы на заказы, которых водитель даже не увидит:
         * за радиусом, чужой службы, недоступные из-за встречного.
         * Поэтому спрашиваем не событие, а список: попал заказ в мою
         * выдачу — значит есть о чём сигналить. Правило радиуса при этом
         * остаётся ОДНО и живёт на сервере, где ему и место.
         */
        await queryClient.refetchQueries({
          queryKey: ['orders', 'available'],
          type: 'all',
        });

        /**
         * Этот заказ уже предложен водителю окном (1.5.59). Сервер шлёт
         * `order:new` следом за `order:offer` ради старых сборок, и здесь
         * он дал бы второй звук и второе уведомление о том же заказе —
         * у окна свой звук, вибрация и уведомление «Вам предложен заказ».
         */
        if (useOfferStore.getState().current?.event.orderId === data?.orderId) return;

        if (AppState.currentState !== 'active') {
          // v1.5.9: обращаемся к типизированному полю напрямую. Приведение
          // `data as Record<string, unknown>` TypeScript отвергал (у
          // OrderNewEvent нет index-signature), и заодно оно скрывало опечатки
          // в именах полей.
          void showLocalNotification(
            'Новый заказ',
            data?.pickupAddress || 'Доступен новый заказ',
            { type: 'new_order' },
          );
        }

        const entries = queryClient.getQueriesData<AvailableOrdersResponse>({
          queryKey: ['orders', 'available'],
        });

        for (const [, cached] of entries) {
          const hit = cached?.items?.find((order) => order.id === data?.orderId);
          if (!hit) continue;
          // Водителю сейчас нельзя брать заказы (везёт клиента, отметил
          // себя занятым) — список ему всё равно показывают, но звонить
          // о том, чего нельзя взять, незачем.
          if (cached?.meta?.blockedReason) break;
          // Подошедший предзаказ звучит как заказ на сейчас (1.5.60): сервер
          // уже раздаёт его, и смотреть в экран надо немедленно.
          void playSound(
            isOrderCurrent(hit.scheduledAt, cached?.meta?.preorderLeadMin, Date.now())
              ? 'order-available'
              : 'order-available-scheduled',
          );
          break;
        }
      })();
    });

    const unsubOfferClosed = registerOrderOfferClosedListener(queryClient);

    /**
     * Ключ — активные заказы, а не `['orders','current']` (исправлено в
     * 1.5.65). С 1.5.17 экран заказа читает список `['orders','active']`, а
     * здесь остался прежний ключ одного заказа: смена статуса диспетчером и
     * отмена доходили до экрана только со следующим опросом, до 30 секунд.
     */
    const unsubStatus = socketService.onOrderStatus((data) => {
      if (
        data?.orderId &&
        (data.status === 'completed' || data.status === 'canceled')
      ) {
        useOrderChatStore.getState().clearOrder(data.orderId);
      }
      void queryClient.invalidateQueries({ queryKey: activeOrdersQueryKey });
      void queryClient.invalidateQueries({ queryKey: ['orders', 'available'] });
    });

    const unsubCanceled = socketService.onOrderCanceled((data) => {
      /**
       * Звук отмены (1.5.53) — водитель едет на подачу и должен узнать об
       * этом раньше, чем доедет. Тембр НИСХОДЯЩИЙ, не похожий на заказ:
       * два сигнала, которые путают между собой, хуже одного.
       */
      void playSound('order-canceled');
      // Отменённый заказ убираем из активных СРАЗУ: иначе placeholderData и
      // интервал опроса держат на экране кнопку «Я на месте» по заказу,
      // которого больше нет. Именно убираем один, а не чистим список: при
      // встречном заказе второй остаётся в работе.
      const canceledId = data?.orderId;
      if (canceledId) {
        useOrderChatStore.getState().clearOrder(canceledId);
        queryClient.setQueryData<CurrentOrder[]>(activeOrdersQueryKey, (prev) =>
          prev?.filter((order) => order.id !== canceledId),
        );
      }
      void queryClient.invalidateQueries({ queryKey: activeOrdersQueryKey });
      void queryClient.invalidateQueries({ queryKey: ['orders', 'available'] });
      if (AppState.currentState !== 'active') {
        // v1.5.9: показываем ПРИЧИНУ отмены вместо номера заказа.
        // Раньше в текст подставлялся `data.orderNumber`, которого в событии
        // нет: сервер шлёт только `{ orderId, reason }` (orders.service.ts,
        // emitToDriver 'order:canceled'). Водитель всегда видел
        // «Заказ # отменён» с пустым номером, а причина — реально полезная —
        // не показывалась вовсе.
        void showLocalNotification(
          'Заказ отменён',
          data?.reason || 'Заказ отменён диспетчером',
          { type: 'order_canceled' },
        );
      }
    });

    // Изменение баланса: инвалидация списка транзакций + профиль
    // + локальная нотификация с деталями для водителя.
    const unsubBalance = socketService.onBalanceChanged<{
      amount: number;
      balanceAfter: number;
      description?: string | null;
      orderNumber?: number | null;
      type?: string;
    }>((data) => {
      void queryClient.invalidateQueries({ queryKey: ['balance', 'transactions'] });
      void queryClient.invalidateQueries({ queryKey: ['driver', 'profile'] });

      const amount = Number(data?.amount ?? 0);
      const sign = amount > 0 ? '+' : '';
      const cachedProfile = queryClient.getQueryData<DriverProfile>(['driver', 'profile']);
      const payloadMeta = data as {
        currencySymbol?: string | null;
        minorUnitDecimals?: number | null;
      };
      const sym = payloadMeta?.currencySymbol ?? cachedProfile?.currencySymbol;
      const dec = payloadMeta?.minorUnitDecimals ?? cachedProfile?.minorUnitDecimals;
      const formatted = `${sign}${formatMoney(amount, sym, dec)}`;
      const balanceStr = formatMoney(Number(data?.balanceAfter ?? 0), sym, dec);

      // Заголовок с деталями операции
      let title = 'Изменение баланса';
      if (data?.orderNumber != null) {
        title = `Комиссия с заказа #${data.orderNumber}`;
      } else if (data?.type === 'manual_deposit') {
        title = 'Пополнение баланса';
      } else if (data?.type === 'bonus') {
        title = 'Начислен бонус';
      } else if (data?.type === 'penalty') {
        title = 'Штраф';
      } else if (data?.type === 'shift_fee') {
        title = 'Абонплата за смену';
      } else if (data?.type === 'refund') {
        title = 'Возврат на баланс';
      }

      void showLocalNotification(
        title,
        `${formatted}. Текущий баланс: ${balanceStr}`,
        { type: 'balance_changed' },
      );
    });

    /**
     * Сообщение от диспетчера.
     *
     * Подписка живёт здесь, а не на экране чата: бейдж непрочитанных
     * должен загораться, даже если водитель за смену ни разу этот экран не
     * открывал, — а экран, смонтированный сейчас, увидит новое сообщение
     * через инвалидацию кэша.
     *
     * Счётчик прибавляется ТОЛЬКО чужому сообщению: своё же, вернувшееся
     * эхом, сделало бы непрочитанным собственный вопрос.
     */
    const unsubChat = socketService.onChatMessage((data) => {
      void queryClient.invalidateQueries({ queryKey: ['chat'] });
      if (data?.authorRole === 'driver') return;

      // Сообщение диспетчера обычно требует ответа сейчас, а не через
      // полчаса. Сигнал тише и короче заказного — он не про срочность
      // заказа, а про то, что с водителем говорят.
      void playSound('chat-message');
      useChatStore.getState().noteIncoming();
      if (AppState.currentState !== 'active') {
        void showLocalNotification(
          data?.adminName ? `Диспетчер ${data.adminName}` : 'Сообщение от диспетчера',
          data?.message || 'Открыть переписку',
          { type: 'chat_message' },
        );
      }
    });

    /**
     * Сообщение от пассажира/диспетчера по активному заказу (`order:message`, HQ-017B).
     */
    const unsubOrderMessage = socketService.onOrderMessage((rawPayload) => {
      const msg = normalizeOrderChatSocketEvent(rawPayload);
      if (!msg) return;

      const activeOrders =
        queryClient.getQueryData<CurrentOrder[]>(activeOrdersQueryKey);
      const chatStore = useOrderChatStore.getState();

      if (
        activeOrders !== undefined &&
        !activeOrders.some((o) => o.id === msg.orderId) &&
        !chatStore.isActiveOrder(msg.orderId)
      ) {
        return;
      }

      if (activeOrders === undefined) {
        chatStore.registerActiveOrder(msg.orderId);
        void queryClient.invalidateQueries({ queryKey: activeOrdersQueryKey });
      }

      const result = chatStore.receiveSocketMessage(msg);
      if (!result.accepted || !result.shouldNotify) return;

      void playSound('chat-message');
      haptics.tap();

      if (AppState.currentState !== 'active') {
        const title =
          msg.senderRole === 'dispatcher'
            ? 'Диспетчер (чат заказа)'
            : 'Сообщение от пассажира';
        void showLocalNotification(title, msg.text || 'Открыть чат заказа', {
          type: 'order_message',
          orderId: msg.orderId,
        });
      }
    });

    /* --- События торгов / «Своя цена» (HQ-025) ----------------------------- */

    const unsubBiddingOrderNew = socketService.onBiddingOrderNew((raw) => {
      if (!raw || typeof raw !== 'object') return;
      const rawObj = raw as { order?: unknown; serverTime?: string };
      const serverTime = rawObj.serverTime;
      if (serverTime) useBiddingStore.getState().setServerTime(serverTime);

      const candidate = rawObj.order ?? raw;
      const parsed = biddingOrderSchema.safeParse(candidate);
      if (parsed.success) {
        queryClient.setQueryData<BiddingOrdersResponse>(
          biddingOrdersQueryKey,
          (prev) => upsertBiddingOrderCache(prev, parsed.data, serverTime),
        );
        if (useDriverStore.getState().status !== 'offline') {
          void playSound('order-available');
          haptics.tap();
          if (AppState.currentState !== 'active') {
            const priceLabel = formatMoney(
              parsed.data.clientPrice,
              parsed.data.currencySymbol,
              parsed.data.minorUnitDecimals,
            );
            void showLocalNotification(
              `Торги · ${priceLabel}`,
              parsed.data.pickupAddress || 'Доступен новый заказ на торгах',
              { type: 'bidding_order_new', orderId: parsed.data.id },
            );
          }
        }
      }
      void queryClient.invalidateQueries({ queryKey: biddingOrdersQueryKey });
    });

    const unsubBiddingPriceUpdated = socketService.onBiddingOrderPriceUpdated(
      (data) => {
        if (!data?.orderId) return;
        if (data.serverTime) useBiddingStore.getState().setServerTime(data.serverTime);
        const nextPrice = data.clientPrice ?? data.clientOfferedPrice;
        if (typeof nextPrice === 'number' && Number.isFinite(nextPrice)) {
          let previousPrice: number | null = null;
          queryClient.setQueryData<BiddingOrdersResponse>(
            biddingOrdersQueryKey,
            (prev) => {
              const updated = updateBiddingOrderPriceCache(prev, {
                orderId: data.orderId,
                clientPrice: nextPrice,
                priceVersion: data.priceVersion,
                biddingExpiresAt: data.biddingExpiresAt,
                serverTime: data.serverTime,
              });
              previousPrice = updated.previousPrice;
              return updated.next;
            },
          );
          if (previousPrice != null && previousPrice !== nextPrice) {
            useBiddingStore
              .getState()
              .markPriceUpdated(data.orderId, previousPrice, nextPrice);
          }
        }
        void queryClient.invalidateQueries({ queryKey: biddingOrdersQueryKey });
      },
    );

    const unsubBiddingOrderClosed = socketService.onBiddingOrderClosed((data) => {
      if (!data?.orderId) return;
      if (data.serverTime) useBiddingStore.getState().setServerTime(data.serverTime);
      useBiddingStore.getState().clearPriceFlash(data.orderId);
      queryClient.setQueryData<BiddingOrdersResponse>(
        biddingOrdersQueryKey,
        (prev) => removeBiddingOrderCache(prev, data.orderId, data.serverTime),
      );
      void queryClient.invalidateQueries({ queryKey: biddingOrdersQueryKey });
    });

    const unsubBiddingBidAccepted = socketService.onBiddingBidAccepted((data) => {
      if (!data?.orderId) return;
      if (data.serverTime) useBiddingStore.getState().setServerTime(data.serverTime);
      useBiddingStore.getState().clearPriceFlash(data.orderId);
      queryClient.setQueryData<BiddingOrdersResponse>(
        biddingOrdersQueryKey,
        (prev) => removeBiddingOrderCache(prev, data.orderId, data.serverTime),
      );

      useDriverStore.getState().setStatus('on_order');
      useOrderChatStore.getState().registerActiveOrder(data.orderId);

      if (data.order) {
        const parsedOrder = currentOrderSchema.safeParse(data.order);
        if (parsedOrder.success) {
          queryClient.setQueryData<CurrentOrder[]>(activeOrdersQueryKey, (prev) => {
            const list = prev ?? [];
            const exists = list.some((o) => o.id === parsedOrder.data.id);
            return exists
              ? list.map((o) => (o.id === parsedOrder.data.id ? parsedOrder.data : o))
              : [parsedOrder.data, ...list];
          });
        }
      }

      void queryClient.invalidateQueries({ queryKey: activeOrdersQueryKey });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void playSound('new-order');
      haptics.confirm();

      if (AppState.currentState !== 'active') {
        const priceLabel = formatMoney(
          data.agreedPrice,
          data.currencySymbol ?? data.order?.currencySymbol,
          data.minorUnitDecimals ?? data.order?.minorUnitDecimals,
        );
        void showLocalNotification(
          'Ваша ставка принята!',
          `Поездка по договорной цене ${priceLabel}`,
          { type: 'bidding_bid_accepted', orderId: data.orderId },
        );
      }

      try {
        router.replace('/(main)/(tabs)/current');
      } catch {
        // Маршрутизатор ещё не смонтирован (редкий старт из фона)
      }
    });

    const unsubBiddingBidRejected = socketService.onBiddingBidRejected((data) => {
      if (!data?.orderId) return;
      if (data.serverTime) useBiddingStore.getState().setServerTime(data.serverTime);

      if (data.reason === 'order_canceled') {
        queryClient.setQueryData<BiddingOrdersResponse>(
          biddingOrdersQueryKey,
          (prev) => removeBiddingOrderCache(prev, data.orderId, data.serverTime),
        );
        useBiddingStore.getState().showNotice('info', 'Заказ отменён клиентом');
      } else {
        queryClient.setQueryData<BiddingOrdersResponse>(
          biddingOrdersQueryKey,
          (prev) =>
            clearBiddingOrderBidByIdCache(
              prev,
              data.orderId,
              data.bidId,
              data.serverTime,
            ),
        );
        useBiddingStore
          .getState()
          .showNotice('info', 'Клиент выбрал другого водителя');
      }
      void queryClient.invalidateQueries({ queryKey: biddingOrdersQueryKey });
    });

    const handleBidExpiredOrStatus = (data: {
      orderId?: string;
      bidId?: string;
      status?: string;
      serverTime?: string;
    }) => {
      if (!data?.orderId) return;
      if (data.serverTime) useBiddingStore.getState().setServerTime(data.serverTime);
      queryClient.setQueryData<BiddingOrdersResponse>(
        biddingOrdersQueryKey,
        (prev) =>
          clearBiddingOrderBidByIdCache(
            prev,
            data.orderId!,
            data.bidId ?? '',
            data.serverTime,
          ),
      );
      void queryClient.invalidateQueries({ queryKey: biddingOrdersQueryKey });
      useBiddingStore
        .getState()
        .showNotice(
          'info',
          data.status === 'canceled_driver_busy'
            ? 'Ставка снята: вы заняты другим заказом'
            : 'Время действия вашей ставки истекло',
        );
    };

    const unsubBiddingBidExpired = socketService.onBiddingBidExpired(
      handleBidExpiredOrStatus,
    );
    const unsubBiddingBidStatus = socketService.onBiddingBidStatus(
      handleBidExpiredOrStatus,
    );

    return () => {
      unsubConnectError();
      unsubConnected();
      unsubNew();
      unsubOfferClosed();
      unsubStatus();
      unsubCanceled();
      unsubBalance();
      unsubChat();
      unsubOrderMessage();
      unsubBiddingOrderNew();
      unsubBiddingPriceUpdated();
      unsubBiddingOrderClosed();
      unsubBiddingBidAccepted();
      unsubBiddingBidRejected();
      unsubBiddingBidExpired();
      unsubBiddingBidStatus();
      socketService.disconnect();
    };
  }, [accessToken, queryClient]);

  return <>{children}</>;
}
