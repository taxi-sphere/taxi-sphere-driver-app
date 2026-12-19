/**
 * @file: src/components/order/OrderCard.tsx
 * @description:
 *   Карточка заказа в списке — и для свободных заказов, и для предзаказов.
 *
 *   ЧТО ИЗМЕНИЛОСЬ В v1.5.17.
 *   • Цена стала главным элементом карточки. Раньше она была той же
 *     величины, что номер заказа, — а водитель просматривает список именно
 *     по деньгам и расстоянию до подачи, номер ему не нужен вовсе.
 *   • Расстояние до подачи вынесено в отдельную строку со значком: прежде
 *     оно шло третьим в ряду одинаковых серых подписей и терялось.
 *   • Точки маршрута соединены линией (общий `RoutePoints`), а не висят
 *     тремя отдельными кружками — порядок адресов читается сразу.
 *   • Нажатие даёт отклик — и визуальный, и тактильный.
 *
 *   ОДИН КОМПОНЕНТ НА ДВА СПИСКА. Карточка предзаказа отличается от обычной
 *   только временем подачи; заводить ради этого вторую копию значило бы
 *   получить два разных вида одного и того же — ровно та беда, из-за
 *   которой экраны приложения разошлись между собой.
 *
 * @dependencies: @/components/ui, @/lib/theme, @/lib/utils
 * @created: 2026-09-01 (v1.5.17)
 * @updated: 2026-09-09 (1.5.51 — комментарии к адресам и к заказу)
 */

import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatDistance, formatMoney, formatScheduledAt } from '@/lib/utils';
import {
  exchangeTrustDotColor,
  formatExchangeBlindHeader,
  formatExchangeEconomics,
} from '@/lib/exchange';
import { icon as iconTokens, spacing, useTheme, useThemedStyles, type Theme } from '@/lib/theme';
import {
  AppText,
  Badge,
  Divider,
  RoutePoints,
  ScalePress,
  Surface,
  type RoutePoint,
} from '@/components/ui';
import type { AvailableOrder } from '@/types/order';

const PAYMENT_LABEL: Record<string, string> = {
  cash: 'Наличные',
  card: 'Карта',
  bonus: 'Бонусы',
};

interface OrderCardProps {
  order: AvailableOrder;
  onPress: (order: AvailableOrder) => void;
  /** Предзаказ показывает время подачи вместо расстояния до неё. */
  scheduled?: boolean;
  /**
   * Заказ видно, но взять его сейчас нельзя (1.5.19).
   *
   * Так показываются горящие заказы водителю, который уже занят: сервер
   * отдаёт их в любом состоянии, а причину кладёт в `meta.blockedMessage`.
   * Карточка гасится и не нажимается — иначе нажатие молча ничего не
   * делало бы.
   */
  disabled?: boolean;
  /** Резервный символ валюты (например, из профиля), если в заказе не передан. */
  fallbackCurrencySymbol?: string | null;
  /** Резервная точность валюты, если в заказе не передана. */
  fallbackMinorUnitDecimals?: number | null;
}

export const OrderCard = memo(function OrderCard({
  order,
  onPress,
  scheduled = false,
  disabled = false,
  fallbackCurrencySymbol,
  fallbackMinorUnitDecimals,
}: OrderCardProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const isExchange = Boolean(order.isExchangeOrder);
  const exchangeEcon = isExchange
    ? formatExchangeEconomics(order, fallbackCurrencySymbol, fallbackMinorUnitDecimals)
    : null;
  const exchangeHeader = isExchange ? formatExchangeBlindHeader(order) : null;
  const displayPrice =
    order.agreedPrice ?? order.finalPrice ?? order.clientOfferedPrice ?? order.estimatedPrice;
  const currencySymbol = order.currencySymbol ?? fallbackCurrencySymbol;
  const minorUnitDecimals = order.minorUnitDecimals ?? fallbackMinorUnitDecimals;
  const priceText = exchangeEcon
    ? exchangeEcon.netPayoutText
    : formatMoney(displayPrice, currencySymbol, minorUnitDecimals);

  /**
   * КОММЕНТАРИИ К ТОЧКАМ — В СПИСКЕ, А НЕ ТОЛЬКО ПОСЛЕ ПРИНЯТИЯ (1.5.51).
   *
   * «Ждать у шлагбаума, пропуск на посту» меняет и решение брать заказ, и
   * время подачи. Узнавать это, уже подъехав, поздно; до 1.5.51 примечание
   * приходило только у промежуточных точек, да и то карточка его не
   * рисовала.
   */
  const points: RoutePoint[] = [
    { kind: 'pickup', address: order.pickupAddress, note: order.pickupNote },
    ...(order.stops ?? []).map((stop) => ({
      kind: 'stop' as const,
      address: stop.address,
      note: stop.note,
    })),
    ...(order.dropoffAddress
      ? [
          {
            kind: 'dropoff' as const,
            address: order.dropoffAddress,
            note: order.dropoffNote,
          },
        ]
      : []),
  ];

  return (
    <ScalePress
      onPress={() => {
        if (disabled) return;
        onPress(order);
      }}
      disabled={disabled}
      accessibilityLabel={`Заказ номер ${order.orderNumber}, ${priceText}`}
    >
      <Surface level={1} style={[styles.card, disabled && styles.cardDisabled]}>
        <View style={styles.head}>
          <View style={styles.headLeft}>
            <AppText variant="caption" tone="muted" weight="700">
              № {order.orderNumber}
            </AppText>
            {/* 1.5.23: условием было `scheduled && ...`, где `scheduled`
                значит «мы на вкладке предзаказов», а не «у заказа есть
                время». Из-за этого свободный предзаказ в «Свободных»
                показывался без времени и выглядел как немедленный —
                водитель брал заказ на 18:00, думая, что ехать сейчас. */}
            {order.scheduledAt ? (
              <Badge tone="info" style={styles.timeBadge}>
                {formatScheduledAt(order.scheduledAt)}
              </Badge>
            ) : null}
          </View>
          <AppText variant="title" tone="success">
            {priceText}
          </AppText>
        </View>

        {/* Слепая биржа (HQ-024): нейтральная строка без названия чужой службы и пастельных плашек */}
        {exchangeHeader ? (
          <View style={styles.exchangeRow} testID={`exchange-blind-label-${order.id}`}>
            <View
              style={[
                styles.exchangeDot,
                { backgroundColor: exchangeTrustDotColor(order.exchangeSenderTrust) },
              ]}
            />
            <AppText variant="caption" tone="secondary" weight="600" numberOfLines={1} style={styles.exchangeText}>
              {exchangeHeader}
            </AppText>
          </View>
        ) : null}

        {/* Прозрачная экономика Биржи: разбивка доплаты, чистая выплата после агентских и ставка за км */}
        {exchangeEcon && (exchangeEcon.subsidyBreakdownText || exchangeEcon.metaLineText) ? (
          <View style={styles.exchangeEcon} testID={`exchange-economics-${order.id}`}>
            {exchangeEcon.subsidyBreakdownText ? (
              <AppText variant="caption" tone="secondary">
                {exchangeEcon.subsidyBreakdownText}
              </AppText>
            ) : null}
            {exchangeEcon.metaLineText ? (
              <AppText variant="caption" tone="muted">
                {exchangeEcon.metaLineText}
              </AppText>
            ) : null}
          </View>
        ) : null}

        {/* Город — серой строкой над адресами и ТОЛЬКО чужой: внутри своего
            он был бы шумом в каждой карточке, а межгород водитель обязан
            увидеть до того, как возьмёт заказ. */}
        {order.cityLabel ? (
          <AppText variant="caption" tone="muted" style={styles.city}>
            {order.cityLabel}
          </AppText>
        ) : null}

        <RoutePoints points={points} compact style={styles.route} />

        {/* Комментарий диспетчера ко ВСЕМУ заказу — то, что не относится
            к конкретной точке: «позвонить за 5 минут», «два пассажира с
            собакой». Приходил в списке с самого начала и не рисовался
            нигде. Со значком, чтобы не спутать с примечанием к адресу. */}
        {order.comment ? (
          <View style={styles.comment}>
            <Ionicons
              name="chatbubble-ellipses-outline"
              size={iconTokens.xs}
              color={colors.textMuted}
            />
            <AppText variant="label" tone="secondary" style={styles.commentText}>
              {order.comment}
            </AppText>
          </View>
        ) : null}

        <Divider style={styles.divider} />

        <View style={styles.footer}>
          {!scheduled && order.distanceToPickup != null && (
            <View style={styles.metric}>
              <Ionicons name="navigate-outline" size={iconTokens.xs} color={colors.primary} />
              <AppText variant="label" weight="700">
                {formatDistance(order.distanceToPickup)}
              </AppText>
              <AppText variant="label" tone="muted">
                до подачи
              </AppText>
            </View>
          )}

          {order.estimatedKm != null && (
            <View style={styles.metric}>
              <Ionicons name="git-branch-outline" size={iconTokens.xs} color={colors.textMuted} />
              <AppText variant="label" tone="secondary">
                {formatDistance(order.estimatedKm)}
              </AppText>
            </View>
          )}
        </View>

        {(order.tariffName || (!isExchange && order.paymentMethod) || order.options?.length || order.isHot) && (
          <View style={styles.tags}>
            {order.tariffName ? <Badge tone="neutral">{order.tariffName}</Badge> : null}
            {!isExchange && order.paymentMethod ? (
              <Badge tone={order.paymentMethod === 'cash' ? 'success' : 'info'}>
                {PAYMENT_LABEL[order.paymentMethod] ?? order.paymentMethod}
              </Badge>
            ) : null}
            {order.isHot ? (
              <Badge tone="warning">Горящий</Badge>
            ) : null}
            {order.stopsCount > 0 ? (
              <Badge tone="warning">
                {order.stopsCount === 1 ? '1 остановка' : `${order.stopsCount} остановки`}
              </Badge>
            ) : null}
            {/* Опции заказа (сервер v1.99.64): детское кресло и прочее водитель
                должен видеть ДО того, как поехал на подачу. */}
            {(order.options ?? []).map((option) => (
              <Badge key={option.id} tone="info">
                {option.details ? `${option.name}: ${option.details}` : option.name}
              </Badge>
            ))}
          </View>
        )}
      </Surface>
    </ScalePress>
  );
});

const createStyles = (_t: Theme) =>
  StyleSheet.create({
    card: { gap: spacing.md },
    cardDisabled: { opacity: 0.55 },
    head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    headLeft: { gap: spacing.xs, alignItems: 'flex-start' },
    timeBadge: { marginTop: 2 },
    exchangeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    exchangeDot: { width: 6, height: 6, borderRadius: 3 },
    exchangeText: { flex: 1 },
    exchangeEcon: { gap: 2 },
    city: { marginTop: spacing.sm },
    route: { marginTop: spacing.xs },
    comment: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs, marginTop: spacing.xs },
    commentText: { flex: 1 },
    divider: { marginTop: spacing.xs },
    footer: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, flexWrap: 'wrap' },
    metric: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    tags: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  });
