/**
 * @file: app/(main)/(tabs)/orders.tsx
 * @description:
 *   Список заказов: свободные и предзаказы — двумя режимами одного экрана.
 *
 *   ТОЛЬКО ЧУЖИЕ ЗАКАЗЫ. С v1.5.24 здесь ровно один список — свободные,
 *   которые можно взять. Предзаказы уехали в свою вкладку: в v1.5.17 их
 *   свели сюда вторым режимом переключателя, и в одном контроле оказались
 *   две разные вещи — «что можно взять» и «что я уже взял». Нажатие на свой
 *   предзаказ из-за этого открывало окно «Принять заказ?» и упиралось в
 *   отказ сервера.
 *   • Пустой список теперь объясняет ПОЧЕМУ он пуст. Сервер с v1.99.58
 *     присылает `meta.blockedMessage` («Водитель едет на подачу…»), но
 *     приложение его не читало — и водитель на подаче видел ровно то же
 *     «Нет доступных заказов», что и водитель в пустом городе.
 *   • Состояния «нет связи», «нет GPS» и «ошибка загрузки» приведены к
 *     одному виду. Раньше это были три разных самодельных баннера.
 *
 * @dependencies: useAvailableOrders, useScheduledOrders, useOrderActions,
 *                @/components/order/OrderCard, @/components/ui
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-09-14 (1.5.65 — отказ принятия заказа объясняется водителю)
 */

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAvailableOrders } from '@/hooks/useAvailableOrders';
import { useBiddingActions, useBiddingOrders } from '@/hooks/useBiddingOrders';
import { useDriverProfile } from '@/hooks/useDriverProfile';
import { activeOrdersQueryKey } from '@/hooks/useCurrentOrder';
import { useOrderActions } from '@/hooks/useOrderActions';
import { useShiftToggle } from '@/hooks/useShiftToggle';
import { useBiddingStore } from '@/stores/bidding.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useOfferStore } from '@/stores/offer.store';
import { useSettingsStore } from '@/stores/settings.store';
import { describeBiddingError } from '@/lib/bidding';
import {
  EXCHANGE_ALREADY_TAKEN_MESSAGE,
  filterOutOrderById,
  isOrderTakenConflictError,
  matchesExchangeFilters,
} from '@/lib/exchange';
import { isOrderCurrent } from '@/lib/preorder-timing';
import { classifyActionError, describeAcceptFailure } from '@/lib/order-action-error';
import { socketService } from '@/services/socket.service';
import { getOrderEtaEstimate } from '@/api/orders.api';
import { IncomingOrderModal } from '@/components/IncomingOrderModal';
import { BiddingOrderCard, type PlaceBidRequest } from '@/components/order/BiddingOrderCard';
import { OrderCard } from '@/components/order/OrderCard';
import {
  AppText,
  Button,
  EmptyState,
  OrderCardSkeleton,
  Screen,
  Segmented,
  StaggerItem,
  Surface,
  useNotify,
} from '@/components/ui';
import { haptics } from '@/lib/haptics';
import {
  icon as iconTokens,
  radius,
  spacing,
  touch,
  useTheme,
  useThemedStyles,
  type Theme,
} from '@/lib/theme';
import type {
  AvailableOrder,
  AvailableOrdersResponse,
  BiddingOrder,
  CurrentOrder,
} from '@/types/order';

/** Верхний переключатель ленты: весь список, торги или Биржа заказов. */
type FeedTab = 'all' | 'bidding' | 'exchange';

/** Род заказов в списке: все, только на сейчас, только предзаказы. */
type OrderKind = 'all' | 'now' | 'scheduled';

type FeedItem =
  | { kind: 'bidding'; order: BiddingOrder }
  | { kind: 'regular'; order: AvailableOrder };

const ACCEPT_TIMER_SEC = 30;
const DEFAULT_ETA_MIN = 5;

/** Как часто пересчитывать «Сейчас / Предзаказы» без новых данных. */
const KIND_CLOCK_MS = 30_000;

/** Через сколько секунд пробовать переподключиться после обрыва. */
const RETRY_INTERVAL = 15;

export default function OrdersScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const notify = useNotify();

  const { data: orders, isLoading, refetch, meta, error, isOffline, isDriverOffline } =
    useAvailableOrders();
  const {
    orders: biddingOrders,
    activeBidsCount,
    maxActiveBidsPerDriver,
    isLoading: biddingLoading,
    error: biddingError,
    refetch: refetchBidding,
  } = useBiddingOrders();
  const { placeBid, withdrawBid } = useBiddingActions();
  const { data: profile } = useDriverProfile();
  const clockOffsetMs = useBiddingStore((s) => s.clockOffsetMs);
  const priceFlashes = useBiddingStore((s) => s.priceFlashes);
  const notice = useBiddingStore((s) => s.notice);
  const showNotice = useBiddingStore((s) => s.showNotice);
  const dismissNotice = useBiddingStore((s) => s.dismissNotice);
  const exchangeFilters = useSettingsStore((s) => s.exchangeFilters);

  const { accept } = useOrderActions();
  const shift = useShiftToggle();
  const socketStatus = useConnectionStore((s) => s.socketStatus);
  const isDisconnected = socketStatus !== 'connected';

  const [feedTab, setFeedTab] = useState<FeedTab>('all');
  const [pendingBidState, setPendingBidState] = useState<{
    orderId: string;
    action: 'accept' | 'counter' | 'withdraw';
  } | null>(null);
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});

  // Таймер авто-переподключения
  const [retryCountdown, setRetryCountdown] = useState(RETRY_INTERVAL);
  const [isRetrying, setIsRetrying] = useState(false);
  const retryTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const handleRetry = useCallback(() => {
    setIsRetrying(true);
    socketService.reconnect();
    setRetryCountdown(RETRY_INTERVAL);
    setTimeout(() => setIsRetrying(false), 2000);
  }, []);

  useEffect(() => {
    if (!isDisconnected) {
      // Подключились — сброс таймера
      setRetryCountdown(RETRY_INTERVAL);
      if (retryTimer.current) {
        clearInterval(retryTimer.current);
        retryTimer.current = null;
      }
      return;
    }

    setRetryCountdown(RETRY_INTERVAL);
    retryTimer.current = setInterval(() => {
      setRetryCountdown((prev) => {
        if (prev <= 1) {
          handleRetry();
          return RETRY_INTERVAL;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (retryTimer.current) clearInterval(retryTimer.current);
    };
  }, [isDisconnected, handleRetry]);

  // Выбранный заказ для модалки подтверждения
  const [pendingOrder, setPendingOrder] = useState<AvailableOrder | null>(null);

  /**
   * Сервер предложил заказ (1.5.59) — своё окно закрываем: поверх него
   * откроется «Входящий заказ», и два окна друг на друге водитель не
   * разберёт. Кроме случая, когда принятие уже отправлено.
   */
  const offeredOrderId = useOfferStore((s) => s.current?.event.orderId ?? null);
  useEffect(() => {
    if (offeredOrderId && !accept.isPending) setPendingOrder(null);
  }, [offeredOrderId, accept.isPending]);

  // Загрузка рекомендованного времени подачи от сервера
  const etaQuery = useQuery({
    queryKey: ['order', pendingOrder?.id, 'eta-estimate'],
    queryFn: () => getOrderEtaEstimate(pendingOrder!.id),
    enabled: !!pendingOrder,
    retry: 1,
    staleTime: 0,
    gcTime: 0,
  });

  /** Почему заказы сейчас брать нельзя (сервер объясняет в `meta`). */
  const blockedMessage = meta?.blockedMessage ?? null;


  const handleConfirmAccept = useCallback(
    (pickupEtaMin: number) => {
      if (!pendingOrder) return;

      /**
       * Встречный ли это заказ — решаем ДО принятия, по тому, есть ли уже
       * активный. После успеха список уже обновится, и отличить встречный от
       * обычного будет нечем.
       */
      const active = queryClient.getQueryData<CurrentOrder[]>(activeOrdersQueryKey);
      const isCounter = (active?.length ?? 0) > 0;
      const orderNumber = pendingOrder.orderNumber;

      accept.mutate(
        { orderId: pendingOrder.id, pickupEtaMin },
        {
          onSuccess: async () => {
            // v1.5.5: сразу открываем экран «Текущий заказ», чтобы водитель
            // не искал куда идти дальше. Раньше он оставался на «Заказы»
            // и должен был вручную кликнуть по вкладке.
            router.replace('/(main)/(tabs)/current');

            /**
             * 1.5.23: про встречный говорим вслух. Раньше переход выглядел
             * так же, как при обычном заказе: экран открывался на ПЕРВОМ
             * заказе, а второй появлялся неприметным переключателем в шапке
             * шторки. Водитель не понимал, взялся заказ или нет, и жал
             * «Встречный» второй раз.
             */
            if (isCounter) {
              await notify(
                `Встречный заказ № ${orderNumber} принят`,
                `Подача через ${pickupEtaMin} мин — после того, как высадите текущего клиента. ` +
                  'Переключаться между заказами можно вверху шторки.',
              );
            }
          },
          onError: (error) => {
            // HQ-024: при 409 мгновенно убираем карточку из кэша и показываем чёткий тост.
            const isConflict = isOrderTakenConflictError(error);
            if (isConflict && pendingOrder.isExchangeOrder) {
              queryClient.setQueriesData<AvailableOrdersResponse>(
                { queryKey: ['orders', 'available'] },
                (prev) =>
                  prev
                    ? { ...prev, items: filterOutOrderById(prev.items, pendingOrder.id) }
                    : prev,
              );
              showNotice('danger', EXCHANGE_ALREADY_TAKEN_MESSAGE);
              void queryClient.invalidateQueries({ queryKey: ['orders', 'available'] });
              return;
            }
            // 1.5.65: раньше окно молча закрывалось. Заказ мог уйти другому
            // водителю — список обновляем сразу, а причину говорим словами.
            void queryClient.invalidateQueries({ queryKey: ['orders', 'available'] });
            const text = describeAcceptFailure(classifyActionError(error));
            if (text) void notify(text.title, text.message);
          },
          onSettled: () => setPendingOrder(null),
        },
      );
    },
    [accept, pendingOrder, router, queryClient, notify, showNotice],
  );

  const handleDismissModal = useCallback(() => {
    if (accept.isPending) return;
    setPendingOrder(null);
  }, [accept.isPending]);

  /**
   * Что показывать: всё, только на сейчас или только предзаказы (1.5.54).
   *
   * ФИЛЬТРУЕМ НА ТЕЛЕФОНЕ, А НЕ НА СЕРВЕРЕ. `scheduledAt` уже приходит в
   * каждой карточке, список короткий (не длиннее `limit`), и переключение
   * должно быть мгновенным — запрос на каждое нажатие превратил бы выбор
   * режима в ожидание. Сервер при этом остаётся единственным, кто решает,
   * ЧТО водителю вообще доступно: фильтр только прячет, но не добавляет.
   */
  const [orderKind, setOrderKind] = useState<OrderKind>('all');

  /**
   * Часы для деления «Сейчас / Предзаказы» (1.5.60).
   *
   * Предзаказ переходит в «Сейчас» по времени, а не по приходу данных:
   * список может не меняться минутами, и React Query отдаёт тот же массив —
   * без своих часов заказ застрял бы в «Предзаказах».
   */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), KIND_CLOCK_MS);
    return () => clearInterval(timer);
  }, []);

  // Единый 1-секундный таймер для всех карточек торгов (только пока есть активные лоты).
  const hasBiddingTimers = biddingOrders.length > 0;
  const [biddingNowMs, setBiddingNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!hasBiddingTimers) return;
    setBiddingNowMs(Date.now());
    const timer = setInterval(() => setBiddingNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasBiddingTimers]);

  // Авто-скрытие неблокирующего уведомления по торгам.
  useEffect(() => {
    if (!notice) return;
    const id = notice.id;
    const timer = setTimeout(() => dismissNotice(id), 4500);
    return () => clearTimeout(timer);
  }, [notice, dismissNotice]);

  /**
   * Текущий ли заказ (1.5.60). Раньше «Сейчас» значило «нет времени
   * подачи», и предзаказ на 14:00 висел в «Предзаказах» даже в 14:10, хотя
   * сервер раздавал его с 13:25. Теперь — по цифре из стратегии сервера.
   */
  const preorderLeadMin = meta?.preorderLeadMin;
  const isCurrent = useCallback(
    (order: AvailableOrder) => isOrderCurrent(order.scheduledAt, preorderLeadMin, now),
    [preorderLeadMin, now],
  );

  // Дедуплицируем обычные заказы с лентой торгов и применяем личные фильтры Биржи (HQ-024).
  const biddingIds = useMemo(
    () => new Set(biddingOrders.map((o) => o.id)),
    [biddingOrders],
  );
  const rawExchangeCount = useMemo(
    () =>
      (orders ?? []).filter(
        (o) => !biddingIds.has(o.id) && !o.isBidding && Boolean(o.isExchangeOrder),
      ).length,
    [orders, biddingIds],
  );
  const all = useMemo(
    () =>
      (orders ?? []).filter(
        (o) =>
          !biddingIds.has(o.id) &&
          !o.isBidding &&
          matchesExchangeFilters(o, exchangeFilters),
      ),
    [orders, biddingIds, exchangeFilters],
  );
  const exchangeOrders = useMemo(
    () => all.filter((o) => Boolean(o.isExchangeOrder)),
    [all],
  );
  const regularList = useMemo(() => {
    if (orderKind === 'now') return all.filter(isCurrent);
    if (orderKind === 'scheduled') return all.filter((o) => !isCurrent(o));
    return all;
  }, [all, orderKind, isCurrent]);

  const feedItems = useMemo<FeedItem[]>(() => {
    if (feedTab === 'bidding') {
      return biddingOrders.map((order) => ({ kind: 'bidding' as const, order }));
    }
    if (feedTab === 'exchange') {
      return exchangeOrders.map((order) => ({ kind: 'regular' as const, order }));
    }
    const biddingItems: FeedItem[] =
      orderKind === 'scheduled'
        ? []
        : biddingOrders.map((order) => ({ kind: 'bidding' as const, order }));
    const regularItems: FeedItem[] = regularList.map((order) => ({
      kind: 'regular' as const,
      order,
    }));
    return [...biddingItems, ...regularItems];
  }, [feedTab, orderKind, biddingOrders, exchangeOrders, regularList]);

  /** Сколько заказов каждого рода — числа на кнопках фильтра. */
  const counts = useMemo(() => {
    const current = all.filter(isCurrent).length;
    return { all: all.length, now: current, scheduled: all.length - current };
  }, [all, isCurrent]);

  const totalAllCount = biddingOrders.length + all.length;
  const listLoading =
    feedTab === 'bidding'
      ? biddingLoading
      : feedTab === 'exchange'
        ? isLoading
        : isLoading || biddingLoading;
  const listError = feedTab === 'bidding' ? biddingError : error;
  const reload = useCallback(async () => {
    if (feedTab === 'bidding') {
      await refetchBidding();
      return;
    }
    if (feedTab === 'exchange') {
      await refetch();
      return;
    }
    await Promise.all([refetch(), refetchBidding()]);
  }, [feedTab, refetch, refetchBidding]);

  const setCardError = useCallback((orderId: string, message: string | null) => {
    setCardErrors((prev) => {
      if (!message) {
        if (!prev[orderId]) return prev;
        const next = { ...prev };
        delete next[orderId];
        return next;
      }
      return { ...prev, [orderId]: message };
    });
  }, []);

  const handlePlaceBid = useCallback(
    async (order: BiddingOrder, request: PlaceBidRequest) => {
      setCardError(order.id, null);
      setPendingBidState({
        orderId: order.id,
        action: request.bidType === 'accept_client_price' ? 'accept' : 'counter',
      });
      try {
        await placeBid.mutateAsync({
          orderId: order.id,
          input: {
            bidType: request.bidType,
            proposedPrice: request.proposedPrice,
            etaMin: request.etaMin,
            expectedPriceVersion: request.expectedPriceVersion,
          },
        });
      } catch (err) {
        setCardError(order.id, describeBiddingError(err));
      } finally {
        setPendingBidState(null);
      }
    },
    [placeBid, setCardError],
  );

  const handleWithdrawBid = useCallback(
    async (order: BiddingOrder, bidId: string) => {
      setCardError(order.id, null);
      setPendingBidState({ orderId: order.id, action: 'withdraw' });
      try {
        await withdrawBid.mutateAsync({ orderId: order.id, bidId });
      } catch (err) {
        setCardError(order.id, describeBiddingError(err));
      } finally {
        setPendingBidState(null);
      }
    },
    [withdrawBid, setCardError],
  );

  const handleBiddingCardPress = useCallback(
    (order: BiddingOrder) => {
      router.push(`/(main)/order/${order.id}` as never);
    },
    [router],
  );

  /**
   * Нажатие на карточку.
   *
   * Свободный заказ, который можно взять, — сразу окно подтверждения: это
   * самый частый путь, и лишний экран в нём был бы платой ни за что.
   *
   * Во всех остальных случаях открываем детали:
   *   • свой предзаказ — посмотреть адреса и время (принимать нечего, он
   *     уже за водителем). До 1.5.23 нажатие на него открывало окно
   *     «Принять заказ?», а подтверждение уходило в `/accept` и получало
   *     409: свой заказ принять нельзя;
   *   • заказ, который сейчас брать нельзя, — там водитель прочитает,
   *     почему нельзя и когда будет можно. Раньше такие карточки просто
   *     не нажимались, и это выглядело как поломка списка.
   */
  const handleCardPress = useCallback(
    (order: AvailableOrder) => {
      if (blockedMessage) {
        router.push(`/(main)/order/${order.id}` as never);
        return;
      }
      setPendingOrder(order);
    },
    [blockedMessage, router],
  );

  return (
    <Screen>
      {/* Обрыв сокета — ПОЛОСКА, а не заглушка на весь экран.

          До 1.5.38 здесь стояло `isDisconnected ? <EmptyState/> : <список>`,
          и весь экран заказов подменялся надписью «Нет связи с сервером».
          Это неверно по существу: сокет разносит мгновенные уведомления о
          новых заказах, а сам СПИСОК приходит обычным опросом по HTTP и
          прекрасно живёт без сокета. Хуже того, стартовое значение
          `socketStatus` — `disconnected`, так что ровно так экран выглядел
          при каждом запуске приложения до подключения сокета, и навсегда,
          если сокет не поднялся. Водитель при живом интернете видел пустой
          экран и не понимал, почему «нет заказов». */}
      {/* Интернета нет вовсе — это сильнее, чем «нет сокета», и говорится
          вместо него: две полоски про связь подряд только сбивают. */}
      {isOffline ? (
        <Banner
          tone="danger"
          icon="cloud-offline-outline"
          text="Нет интернета. Список обновится сам, как только связь вернётся"
        />
      ) : (
        isDisconnected && (
          <Banner
            tone="warning"
            icon="cloud-offline-outline"
            text={`Уведомления о новых заказах не приходят. Список обновляется сам, переподключение через ${retryCountdown} с`}
            action={{ label: 'Сейчас', onPress: handleRetry, loading: isRetrying }}
          />
        )
      )}

      {/* Именно `=== false`: поле необязательное, и «не пришло» —
          это не «GPS выключен». */}
      {meta?.hasGps === false && (
        <Banner
          tone={meta.showOrdersWithoutGps ? 'warning' : 'danger'}
          icon="navigate-circle-outline"
          text={
            meta.showOrdersWithoutGps
              ? 'GPS выключен — заказы показаны без фильтра расстояния'
              : 'Включите GPS, иначе заказы не приходят'
          }
        />
      )}

      {listError && (
        <Banner
          tone="danger"
          icon="alert-circle-outline"
          text="Не удалось загрузить список"
          action={{ label: 'Повторить', onPress: () => void reload() }}
        />
      )}

      {/* Переключатель «Все | Торги | Биржа» (чистая типографика по §5A) */}
      <View style={styles.feedHeader}>
        <Segmented<FeedTab>
          value={feedTab}
          onChange={setFeedTab}
          options={[
            { value: 'all', label: 'Все', count: totalAllCount },
            { value: 'bidding', label: 'Торги', count: biddingOrders.length },
            { value: 'exchange', label: 'Биржа', count: exchangeOrders.length },
          ]}
        />
        {(feedTab === 'bidding' || activeBidsCount > 0) && (
          <View style={styles.bidsQuotaRow}>
            <AppText variant="caption" tone="muted">
              Мои ставки: {activeBidsCount} / {maxActiveBidsPerDriver}
            </AppText>
            {activeBidsCount >= maxActiveBidsPerDriver && (
              <AppText variant="caption" tone="danger">
                Достигнут лимит
              </AppText>
            )}
          </View>
        )}
      </View>

      {notice && (
        <View
          testID="bidding-notice-toast"
          style={[
            styles.noticeToast,
            {
              backgroundColor: colors.surface,
              borderLeftColor: notice.tone === 'danger' ? colors.danger : colors.primary,
              borderColor: colors.border,
            },
          ]}
        >
          <Ionicons
            name={notice.tone === 'danger' ? 'alert-circle-outline' : 'information-circle-outline'}
            size={iconTokens.sm}
            color={notice.tone === 'danger' ? colors.danger : colors.textPrimary}
          />
          <AppText variant="label" style={styles.noticeText}>
            {notice.text}
          </AppText>
          <Pressable
            onPress={() => dismissNotice(notice.id)}
            hitSlop={spacing.sm}
            accessibilityRole="button"
            accessibilityLabel="Закрыть уведомление"
          >
            <Ionicons name="close" size={iconTokens.sm} color={colors.textMuted} />
          </Pressable>
        </View>
      )}

      {/* Переключатель рода заказов (только во вкладке «Все», когда есть предзаказы). */}
      {feedTab === 'all' && counts.scheduled > 0 && (
        <OrderKindFilter value={orderKind} counts={counts} onChange={setOrderKind} />
      )}

      {/* `!isOffline` — страховка, а не необходимость: у запроса на паузе
          `isLoading` уже false (замерено, см. query-bridges.test.ts), так что
          скелетоны и без неё не крутились бы вечно. Условие оставлено, чтобы
          порядок ветвей читался однозначно: нет сети — это не «загрузка». */}
      {listLoading && !isOffline && feedItems.length === 0 ? (
        <View style={styles.list}>
          <OrderCardSkeleton />
          <OrderCardSkeleton />
          <OrderCardSkeleton />
        </View>
      ) : (
        <FlatList
          data={feedItems}
          keyExtractor={(item) => `${item.kind}:${item.order.id}`}
          contentContainerStyle={[
            styles.list,
            feedItems.length === 0 && styles.listEmpty,
          ]}
          ListHeaderComponent={
            // Список НЕ пустой, но брать нельзя. Обычное состояние водителя
            // с заказом: сервер отдаёт свободные заказы всегда (v1.99.76,
            // с v1.99.88 — ещё и без радиуса), а принять можно не всегда.
            // Без этой строки выглядело бы как поломка: карточки есть,
            // нажатие ничего не делает.
            feedTab === 'all' && blockedMessage && regularList.length > 0 ? (
              <Surface
                level={1}
                style={[styles.blockedNote, { borderColor: colors.borderStrong }]}
              >
                <AppText variant="caption" tone="secondary">
                  {blockedMessage}
                </AppText>
              </Surface>
            ) : null
          }
          renderItem={({ item, index }) => (
            <StaggerItem index={index}>
              {item.kind === 'bidding' ? (
                <BiddingOrderCard
                  order={item.order}
                  clockOffsetMs={clockOffsetMs}
                  nowMs={biddingNowMs}
                  previousClientPrice={
                    priceFlashes[item.order.id]?.previousPrice ?? null
                  }
                  errorMessage={cardErrors[item.order.id] ?? null}
                  disabled={isOffline || isDriverOffline}
                  pendingAction={
                    pendingBidState?.orderId === item.order.id
                      ? pendingBidState.action
                      : null
                  }
                  onPlaceBid={handlePlaceBid}
                  onWithdrawBid={handleWithdrawBid}
                  onPress={handleBiddingCardPress}
                />
              ) : (
                <OrderCard
                  order={item.order}
                  onPress={handleCardPress}
                  scheduled={false}
                  fallbackCurrencySymbol={profile?.currencySymbol}
                  fallbackMinorUnitDecimals={profile?.minorUnitDecimals}
                />
              )}
            </StaggerItem>
          )}
          refreshControl={
            <RefreshControl
              refreshing={listLoading}
              onRefresh={() => void reload()}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          ListEmptyComponent={
            feedTab === 'bidding' ? (
              <BiddingEmpty
                offline={isOffline}
                driverOffline={isDriverOffline}
                onGoOnline={shift.toggle}
                goingOnline={shift.isBusy}
              />
            ) : feedTab === 'exchange' ? (
              <ExchangeEmpty
                offline={isOffline}
                driverOffline={isDriverOffline}
                exchangeDisabled={!exchangeFilters.enabled}
                hiddenByFilters={rawExchangeCount > 0 && exchangeOrders.length === 0}
                onOpenSettings={() => router.push('/(main)/settings/exchange')}
                onGoOnline={shift.toggle}
                goingOnline={shift.isBusy}
              />
            ) : (
              <AvailableEmpty
                blockedMessage={blockedMessage}
                offline={isOffline}
                driverOffline={isDriverOffline}
                // Список пуст ИЗ-ЗА ФИЛЬТРА — это не «заказов нет», и говорить
                // так значило бы врать: заказы есть, просто другого рода.
                hiddenByFilter={all.length > 0 && biddingOrders.length === 0 ? orderKind : null}
                onShowAll={() => setOrderKind('all')}
                onGoToOrder={() => router.replace('/(main)/(tabs)/current')}
                onGoOnline={shift.toggle}
                goingOnline={shift.isBusy}
              />
            )
          }
        />
      )}

      <IncomingOrderModal
        visible={!!pendingOrder}
        order={pendingOrder}
        mode="confirm"
        timerSec={ACCEPT_TIMER_SEC}
        initialEtaMin={etaQuery.data?.etaMin ?? DEFAULT_ETA_MIN}
        etaLoading={etaQuery.isFetching}
        etaDistanceKm={etaQuery.data?.distanceKm}
        etaPresets={etaQuery.data?.presets}
        etaViaCurrentTrip={etaQuery.data?.viaCurrentTrip}
        accepting={accept.isPending}
        onAccept={handleConfirmAccept}
        onDismiss={handleDismissModal}
      />
    </Screen>
  );
}

/**
 * Переключатель рода заказов над списком (1.5.54).
 *
 * ЗАЧЕМ. До этого свободные заказы и предзаказы лежали в списке вперемешку,
 * и различить их можно было только по метке времени на карточке. Водителю
 * это два разных решения: «взять сейчас и поехать» и «занять себе вечер».
 * Числа на кнопках нужны не для красоты — без них переключение вслепую:
 * нажал «Предзаказы», увидел пусто и не понял, фильтр это или их правда нет.
 */
function OrderKindFilter({
  value,
  counts,
  onChange,
}: {
  value: OrderKind;
  counts: Record<OrderKind, number>;
  onChange: (next: OrderKind) => void;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const options: { key: OrderKind; label: string }[] = [
    { key: 'all', label: 'Все' },
    { key: 'now', label: 'Сейчас' },
    { key: 'scheduled', label: 'Предзаказы' },
  ];

  return (
    <View style={styles.filterRow}>
      {options.map((option) => {
        const active = option.key === value;
        return (
          <Pressable
            key={option.key}
            onPress={() => {
              haptics.tap();
              onChange(option.key);
            }}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${option.label}, заказов: ${counts[option.key]}`}
            style={[
              styles.filterChip,
              {
                borderColor: active ? colors.primary : colors.border,
                backgroundColor: active ? colors.primarySoft : 'transparent',
              },
            ]}
          >
            {/* Одна строка и сжатие кегля: «Предзаказы · 1» иначе не влезает
                в треть ширины и обрезается многоточием — на эмуляторе это
                выглядело как «Предзака…». Тот же приём уже применён к
                кнопкам выбора в настройках. */}
            <AppText
              variant="label"
              weight={active ? '700' : '500'}
              style={{ color: active ? colors.primary : colors.textSecondary }}
              center
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {option.label} · {counts[option.key]}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Пустой список свободных заказов.
 *
 * Два принципиально разных случая под одним заголовком «пусто» — самая
 * частая причина, по которой водитель звонит диспетчеру. Если сервер
 * прислал причину (`blockedMessage` — правило одного активного заказа,
 * v1.99.58), показываем именно её и ведём туда, где заказ уже есть.
 */
function AvailableEmpty({
  blockedMessage,
  offline,
  driverOffline,
  hiddenByFilter,
  onShowAll,
  onGoToOrder,
  onGoOnline,
  goingOnline,
}: {
  blockedMessage: string | null;
  /** Сети нет — список не пуст, его просто неоткуда взять. */
  offline: boolean;
  /** Водитель не на линии — заказы вообще не запрашивались. */
  driverOffline: boolean;
  /**
   * Заказы есть, но их скрыл фильтр. `null` — список пуст по-настоящему.
   * Разница принципиальная: «заказов нет» при живых заказах — это ложь,
   * из-за которой водитель уходит с экрана.
   */
  hiddenByFilter: OrderKind | null;
  onShowAll: () => void;
  onGoToOrder: () => void;
  /** Выйти на линию — то же, что нажать статус в шапке. */
  onGoOnline: () => void;
  /** Запрос на выход уже ушёл. */
  goingOnline: boolean;
}) {
  // Раньше всего остального: водитель вне линии видел «Свободных заказов
  // нет» и ждал, что они появятся сами. Они не появятся — запрос выключен.
  //
  // Кнопка прямо здесь (1.5.61). До неё экран отсылал к шапке словами, и
  // по замечанию владельца водитель жал на крупный значок в центре — а он
  // не нажимался. Действие ровно то же, что у пилюли в шапке: одно правило
  // в `useShiftToggle`.
  if (driverOffline) {
    return (
      <EmptyState
        icon="power-outline"
        tone="warning"
        title="Вы не на линии"
        description="Заказы не приходят, пока вы не на линии."
        action={{ label: 'Выйти на линию', onPress: onGoOnline, loading: goingOnline }}
      />
    );
  }

  // Раньше всего: «Свободных заказов нет» без интернета — прямая ложь,
  // мы про заказы сейчас ничего не знаем.
  if (offline) {
    return (
      <EmptyState
        icon="cloud-offline-outline"
        tone="danger"
        title="Нет интернета"
        description="Заказы появятся здесь сами, как только связь вернётся"
      />
    );
  }

  // Заказы есть, просто другого рода — говорим именно это и даём вернуть
  // полный список одним нажатием.
  if (hiddenByFilter && hiddenByFilter !== 'all') {
    return (
      <EmptyState
        icon="funnel-outline"
        title={
          hiddenByFilter === 'scheduled'
            ? 'Предзаказов сейчас нет'
            : 'Заказов на сейчас нет'
        }
        description={
          hiddenByFilter === 'scheduled'
            ? 'Есть заказы на сейчас — их видно в режиме «Все»'
            : 'Есть предзаказы — их видно в режиме «Все»'
        }
        action={{ label: 'Показать все', onPress: onShowAll }}
      />
    );
  }

  /**
   * Заказ у водителя уже есть — и список ПУСТ.
   *
   * Заголовок здесь говорит про список, а не про запрет. Раньше стояло
   * «Сейчас новых заказов не даём», и это читалось ровно так, как звучит:
   * заказы есть, но их прячут. Хотя сервер отдаёт свободные заказы в любом
   * состоянии водителя (v1.99.76) и с v1.99.88 даже без радиуса — пусто
   * здесь означает, что свободных заказов правда нет.
   *
   * Причина, по которой второй заказ пока не взять, остаётся — но второй
   * строкой, как пояснение, а не как отказ.
   */
  if (blockedMessage) {
    return (
      <EmptyState
        icon="search-outline"
        title="Свободных заказов сейчас нет"
        description={`Новые появятся здесь сами — список виден всегда, даже когда заказ уже есть. ${blockedMessage}`}
        action={{ label: 'К текущему заказу', onPress: onGoToOrder }}
      />
    );
  }

  return (
    <EmptyState
      icon="search-outline"
      title="Свободных заказов нет"
      description="Новые появятся здесь автоматически, обновлять вручную не нужно"
    />
  );
}

/** Узкая плашка над списком: предупреждение или ошибка. */
function Banner({
  tone,
  icon,
  text,
  action,
}: {
  tone: 'warning' | 'danger';
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
  action?: { label: string; onPress: () => void; loading?: boolean };
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const accent = tone === 'danger' ? colors.danger : colors.warning;
  const background = tone === 'danger' ? colors.dangerSoft : colors.warningSoft;

  return (
    <Surface level={0} padded={false} style={[styles.banner, { backgroundColor: background }]}>
      <Ionicons name={icon} size={iconTokens.md} color={accent} />
      <AppText variant="label" style={{ color: accent, flex: 1 }}>
        {text}
      </AppText>
      {action && (
        <Button
          onPress={action.onPress}
          variant="ghost"
          size="sm"
          loading={action.loading}
        >
          {action.label}
        </Button>
      )}
    </Surface>
  );
}

function BiddingEmpty({
  offline,
  driverOffline,
  onGoOnline,
  goingOnline,
}: {
  offline: boolean;
  driverOffline: boolean;
  onGoOnline: () => void;
  goingOnline: boolean;
}) {
  if (driverOffline) {
    return (
      <EmptyState
        icon="power-outline"
        tone="warning"
        title="Вы не на линии"
        description="Заказы в торгах не приходят, пока вы не на линии."
        action={{ label: 'Выйти на линию', onPress: onGoOnline, loading: goingOnline }}
      />
    );
  }
  if (offline) {
    return (
      <EmptyState
        icon="cloud-offline-outline"
        tone="danger"
        title="Нет интернета"
        description="Лоты появятся здесь, как только связь вернётся"
      />
    );
  }
  return (
    <EmptyState
      icon="pricetag-outline"
      title="Открытых торгов нет"
      description="Новые заказы со своей ценой появятся здесь автоматически"
    />
  );
}

function ExchangeEmpty({
  offline,
  driverOffline,
  exchangeDisabled,
  hiddenByFilters,
  onOpenSettings,
  onGoOnline,
  goingOnline,
}: {
  offline: boolean;
  driverOffline: boolean;
  exchangeDisabled: boolean;
  hiddenByFilters: boolean;
  onOpenSettings: () => void;
  onGoOnline: () => void;
  goingOnline: boolean;
}) {
  if (driverOffline) {
    return (
      <EmptyState
        icon="power-outline"
        tone="warning"
        title="Вы не на линии"
        description="Заказы Биржи не приходят, пока вы не на линии."
        action={{ label: 'Выйти на линию', onPress: onGoOnline, loading: goingOnline }}
      />
    );
  }
  if (offline) {
    return (
      <EmptyState
        icon="cloud-offline-outline"
        tone="danger"
        title="Нет интернета"
        description="Лоты Биржи появятся здесь, как только связь вернётся"
      />
    );
  }
  if (exchangeDisabled) {
    return (
      <EmptyState
        icon="swap-horizontal-outline"
        title="Показ Биржи выключен"
        description="Включите заказы Биржи в настройках, чтобы видеть партнёрские заказы."
        action={{ label: 'Настройки Биржи', onPress: onOpenSettings }}
      />
    );
  }
  if (hiddenByFilters) {
    return (
      <EmptyState
        icon="funnel-outline"
        title="Заказы скрыты фильтрами"
        description="Есть заказы Биржи, но они не подходят под ваши личные лимиты."
        action={{ label: 'Изменить фильтры', onPress: onOpenSettings }}
      />
    );
  }
  return (
    <EmptyState
      icon="swap-horizontal-outline"
      title="Заказов с Биржи нет"
      description="Новые партнёрские заказы появятся здесь автоматически"
    />
  );
}

const createStyles = (_t: Theme) =>
  StyleSheet.create({
    feedHeader: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.md,
      paddingBottom: spacing.xs,
      gap: spacing.xs,
    },
    bidsQuotaRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: spacing.xs,
    },
    noticeToast: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginHorizontal: spacing.lg,
      marginTop: spacing.xs,
      marginBottom: spacing.xs,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderWidth: 1,
      borderLeftWidth: 3,
      borderRadius: radius.sm,
    },
    noticeText: { flex: 1 },
    tabs: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm },
    /* Полоса фильтра над списком: не карточка и не шапка — узкий ряд,
       который не отнимает у карточек больше одной строки. */
    filterRow: {
      flexDirection: 'row',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
    },
    filterChip: {
      flex: 1,
      minHeight: touch.min,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.xs,
      borderRadius: radius.md,
      borderWidth: 1.5,
    },
    list: { padding: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
    // Без этого пустое состояние прижимается к верху вместо центра списка.
    listEmpty: { flexGrow: 1 },
    blockedNote: {
      borderWidth: 1,
      marginBottom: spacing.sm,
    },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginHorizontal: spacing.lg,
      marginBottom: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
  });
