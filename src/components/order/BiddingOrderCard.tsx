/**
 * @file: src/components/order/BiddingOrderCard.tsx
 * @description:
 *   Карточка лота в режиме «Торги / Своя цена» (HQ-025).
 *   Спроектирована для безопасного управления за рулём в 1 касание и строго
 *   соответствует стандарту Anti-AI-Slop (§5A):
 *   - без «карточек внутри карточек», без пастельных пилюль и горчичных тонов;
 *   - фирменный `#FACC15` с тёмным `#0F172A` используется только для главной
 *     кнопки «Принять за <цена>»;
 *   - все суммы форматируются через `formatMoney` в валюте заказа.
 * @dependencies: @/components/ui, @/lib/bidding, @/lib/utils, @/lib/theme
 * @created: 2026-12-17
 */

import { memo, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  biddingRemainingSec,
  describeBiddingError,
  resolveCounterSteps,
  validateCustomBidPrice,
} from '@/lib/bidding';
import { formatDistance, formatMoney, formatTimer } from '@/lib/utils';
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
import { AppText, Divider, RoutePoints, Surface, type RoutePoint } from '@/components/ui';
import type { BiddingOrder, OrderBidType } from '@/types/order';

const CTA_YELLOW_BG = '#FACC15';
const CTA_YELLOW_FG = '#0F172A';
const ACTIVE_DOT_GREEN = '#16A34A';

const PAYMENT_LABEL: Record<string, string> = {
  cash: 'Наличные',
  card: 'Карта',
  bonus: 'Бонусы',
};

export interface PlaceBidRequest {
  bidType: OrderBidType;
  proposedPrice: number;
  etaMin?: number;
  expectedPriceVersion?: number;
}

export interface BiddingOrderCardProps {
  order: BiddingOrder;
  /** Сдвиг серверного времени (`serverTime - Date.now()`), мс. */
  clockOffsetMs?: number;
  /** Общие часы от списка (мс), чтобы не заводить по таймеру на карточку. */
  nowMs?: number;
  /** Подсветка повышения цены клиентом (предыдущая цена). */
  previousClientPrice?: number | null;
  /** Внешнее сообщение об ошибке (например, от сервера по этому заказу). */
  errorMessage?: string | null;
  /** Карточка временно заблокирована (например, водитель на другом заказе). */
  disabled?: boolean;
  /** Текущая операция по этой карточке, если идёт запрос. */
  pendingAction?: 'accept' | 'counter' | 'withdraw' | null;
  onPlaceBid: (order: BiddingOrder, request: PlaceBidRequest) => Promise<void> | void;
  onWithdrawBid: (order: BiddingOrder, bidId: string) => Promise<void> | void;
  onPress?: (order: BiddingOrder) => void;
}

export const BiddingOrderCard = memo(function BiddingOrderCard({
  order,
  clockOffsetMs = 0,
  nowMs,
  previousClientPrice = null,
  errorMessage = null,
  disabled = false,
  pendingAction = null,
  onPlaceBid,
  onWithdrawBid,
  onPress,
}: BiddingOrderCardProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  // Локальный fallback-таймер нужен только если карточка отрендерена автономно без `nowMs`.
  const [fallbackNowMs, setFallbackNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (nowMs != null) return;
    const id = setInterval(() => setFallbackNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [nowMs]);

  const effectiveNowMs = nowMs ?? fallbackNowMs;
  const myBid = order.myBid ?? order.myActiveBid ?? null;
  const clientPrice = order.clientOfferedPrice ?? order.clientPrice;
  const sym = order.currencySymbol;
  const dec = order.minorUnitDecimals;

  const orderSecLeft = biddingRemainingSec(
    order.biddingExpiresAt,
    effectiveNowMs,
    clockOffsetMs,
  );
  const bidSecLeft = myBid
    ? biddingRemainingSec(myBid.expiresAt, effectiveNowMs, clockOffsetMs)
    : 0;
  const orderExpired = orderSecLeft <= 0;

  const [showCustomInput, setShowCustomInput] = useState(false);
  const [editingBid, setEditingBid] = useState(false);
  const [customText, setCustomText] = useState('');
  const [localPending, setLocalPending] = useState<'accept' | 'counter' | 'withdraw' | null>(
    null,
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const busy = pendingAction ?? localPending;
  const isBusy = busy !== null;
  const visibleError = errorMessage ?? localError;

  const steps = useMemo(() => resolveCounterSteps(order), [order]);

  // Сбрасываем локальную ошибку при смене цены клиента или ставки.
  useEffect(() => {
    setLocalError(null);
  }, [clientPrice, myBid?.id, myBid?.price]);

  const points: RoutePoint[] = useMemo(
    () => [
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
    ],
    [order],
  );

  const metaItems = useMemo(() => {
    const parts: string[] = [];
    if (order.tariffName) parts.push(order.tariffName);
    if (order.paymentMethod) {
      parts.push(PAYMENT_LABEL[order.paymentMethod] ?? order.paymentMethod);
    }
    if (order.carOptions?.length > 0) {
      parts.push(...order.carOptions);
    } else if (order.options?.length > 0) {
      parts.push(
        ...order.options.map((o) => (o.details ? `${o.name}: ${o.details}` : o.name)),
      );
    }
    return parts.join(' · ');
  }, [order]);

  const submitBid = async (
    kind: 'accept' | 'counter',
    bidType: OrderBidType,
    proposedPrice: number,
  ) => {
    if (disabled || isBusy || orderExpired) return;
    setLocalError(null);
    setLocalPending(kind);
    haptics.tap();
    try {
      await onPlaceBid(order, {
        bidType,
        proposedPrice,
        etaMin: order.estimatedPickupMin ?? undefined,
        expectedPriceVersion: order.priceVersion,
      });
      setShowCustomInput(false);
      setEditingBid(false);
      setCustomText('');
    } catch (err) {
      setLocalError(describeBiddingError(err));
    } finally {
      setLocalPending(null);
    }
  };

  const handleWithdraw = async () => {
    if (!myBid || disabled || isBusy) return;
    setLocalError(null);
    setLocalPending('withdraw');
    haptics.tap();
    try {
      await onWithdrawBid(order, myBid.id);
      setEditingBid(false);
      setShowCustomInput(false);
    } catch (err) {
      setLocalError(describeBiddingError(err));
    } finally {
      setLocalPending(null);
    }
  };

  const handleCustomSubmit = () => {
    const validation = validateCustomBidPrice(customText, order);
    if (!validation.ok) {
      setLocalError(validation.message);
      return;
    }
    void submitBid('counter', 'counter_offer', validation.price);
  };

  const clientPriceLabel = formatMoney(clientPrice, sym, dec);
  const clientRaisedSinceMyBid =
    myBid != null && myBid.orderPriceVersion < order.priceVersion;

  const renderQuickSteps = (basePrice: number) => (
    <View style={styles.stepsRow}>
      {steps.map((step) => {
        const nextPrice =
          Math.round((basePrice + step + Number.EPSILON) * 10 ** dec) / 10 ** dec;
        const outOfRange =
          (order.maxCounterPrice != null && nextPrice > order.maxCounterPrice) ||
          (order.minCounterPrice != null && nextPrice < order.minCounterPrice);
        const stepDisabled = disabled || isBusy || orderExpired || outOfRange;
        return (
          <Pressable
            key={step}
            testID={`bidding-step-${order.id}-${step}`}
            onPress={() => void submitBid('counter', 'counter_offer', nextPrice)}
            disabled={stepDisabled}
            accessibilityRole="button"
            accessibilityLabel={`Предложить ${formatMoney(nextPrice, sym, dec)}`}
            style={({ pressed }) => [
              styles.stepBtn,
              {
                borderColor: colors.borderStrong,
                backgroundColor: colors.surface,
                opacity: stepDisabled ? 0.45 : pressed ? 0.78 : 1,
              },
            ]}
          >
            <AppText variant="labelStrong" numberOfLines={1}>
              +{step}
            </AppText>
            <AppText variant="caption" tone="secondary" numberOfLines={1}>
              {formatMoney(nextPrice, sym, dec)}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );

  const renderCustomInputBlock = (onCancel: () => void) => (
    <View style={styles.customWrap}>
      <View style={styles.customRow}>
        <TextInput
          testID={`bidding-custom-input-${order.id}`}
          style={[
            styles.customInput,
            {
              color: colors.textPrimary,
              borderColor: colors.borderStrong,
              backgroundColor: colors.surfaceSunken,
            },
          ]}
          value={customText}
          onChangeText={(val) => {
            setLocalError(null);
            setCustomText(val);
          }}
          keyboardType={dec > 0 ? 'decimal-pad' : 'number-pad'}
          placeholder={`Цена, ${sym}`}
          placeholderTextColor={colors.textMuted}
          editable={!isBusy && !disabled}
          accessibilityLabel="Своя цена"
        />
        <Pressable
          testID={`bidding-custom-submit-${order.id}`}
          onPress={handleCustomSubmit}
          disabled={disabled || isBusy || orderExpired}
          accessibilityRole="button"
          accessibilityLabel="Отправить свою цену"
          style={({ pressed }) => [
            styles.customSubmitBtn,
            {
              backgroundColor: colors.primary,
              opacity: disabled || isBusy || orderExpired ? 0.5 : pressed ? 0.85 : 1,
            },
          ]}
        >
          {busy === 'counter' ? (
            <ActivityIndicator size="small" color={colors.textInverse} />
          ) : (
            <AppText variant="labelStrong" tone="inverse" numberOfLines={1}>
              Отправить
            </AppText>
          )}
        </Pressable>
        <Pressable
          onPress={() => {
            setLocalError(null);
            onCancel();
          }}
          disabled={isBusy}
          accessibilityRole="button"
          accessibilityLabel="Отменить ввод цены"
          style={({ pressed }) => [
            styles.customCancelBtn,
            {
              borderColor: colors.border,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Ionicons name="close" size={iconTokens.md} color={colors.textSecondary} />
        </Pressable>
      </View>
      {(order.minCounterPrice != null || order.maxCounterPrice != null) && (
        <AppText variant="caption" tone="muted">
          {order.minCounterPrice != null && order.maxCounterPrice != null
            ? `Допустимо: от ${formatMoney(order.minCounterPrice, sym, dec)} до ${formatMoney(
                order.maxCounterPrice,
                sym,
                dec,
              )}`
            : order.minCounterPrice != null
              ? `Минимум: ${formatMoney(order.minCounterPrice, sym, dec)}`
              : `Максимум: ${formatMoney(order.maxCounterPrice, sym, dec)}`}
        </AppText>
      )}
    </View>
  );

  return (
    <Surface
      level={1}
      style={[styles.card, (disabled || orderExpired) && styles.cardDimmed]}
    >
      {/* Шапка: цена клиента + ориентир тарифа + таймер актуальности */}
      <Pressable
        onPress={onPress ? () => onPress(order) : undefined}
        disabled={!onPress}
        accessibilityLabel={`Торг № ${order.orderNumber}, цена клиента ${clientPriceLabel}`}
        style={styles.head}
      >
        <View style={styles.priceBlock}>
          <AppText variant="display" testID={`bidding-client-price-${order.id}`}>
            {clientPriceLabel}
          </AppText>
          {order.tariffEstimatedPrice != null && (
            <AppText variant="caption" tone="secondary">
              Тариф: {formatMoney(order.tariffEstimatedPrice, sym, dec)}
            </AppText>
          )}
        </View>

        <View style={styles.timerBlock}>
          <View style={styles.timerRow}>
            <Ionicons
              name="time-outline"
              size={iconTokens.sm}
              color={orderSecLeft <= 15 ? colors.danger : colors.textSecondary}
            />
            <AppText
              variant="labelStrong"
              testID={`bidding-order-timer-${order.id}`}
              style={{
                color: orderSecLeft <= 15 ? colors.danger : colors.textSecondary,
              }}
            >
              {orderExpired ? 'Истёк' : formatTimer(orderSecLeft)}
            </AppText>
          </View>
          <AppText variant="caption" tone="muted">
            № {order.orderNumber}
          </AppText>
        </View>
      </Pressable>

      {/* Подсветка повышения цены клиентом */}
      {previousClientPrice != null && previousClientPrice !== clientPrice && (
        <View
          testID={`bidding-price-updated-${order.id}`}
          style={[styles.priceFlashRow, { borderLeftColor: colors.primary }]}
        >
          <AppText variant="labelStrong">
            Новая цена клиента: {clientPriceLabel}
          </AppText>
          <AppText variant="caption" tone="muted">
            было {formatMoney(previousClientPrice, sym, dec)}
          </AppText>
        </View>
      )}

      {order.cityLabel ? (
        <AppText variant="caption" tone="muted">
          {order.cityLabel}
        </AppText>
      ) : null}

      {/* Маршрут Откуда -> Куда */}
      <RoutePoints points={points} compact />

      {/* Дистанции и метаданные (текстом без цветных пилюль) */}
      <View style={styles.metricsRow}>
        {order.distanceToPickupKm != null && (
          <View style={styles.metric}>
            <Ionicons name="navigate-outline" size={iconTokens.xs} color={colors.textSecondary} />
            <AppText variant="label" weight="700">
              {formatDistance(order.distanceToPickupKm)}
            </AppText>
            <AppText variant="label" tone="muted">
              {order.estimatedPickupMin != null
                ? `подача (~${order.estimatedPickupMin} мин)`
                : 'до подачи'}
            </AppText>
          </View>
        )}
        {order.estimatedKm != null && (
          <View style={styles.metric}>
            <Ionicons name="git-branch-outline" size={iconTokens.xs} color={colors.textMuted} />
            <AppText variant="label" tone="secondary">
              путь {formatDistance(order.estimatedKm)}
            </AppText>
          </View>
        )}
      </View>

      {order.comment ? (
        <View style={styles.commentRow}>
          <Ionicons
            name="chatbubble-ellipses-outline"
            size={iconTokens.xs}
            color={colors.textMuted}
          />
          <AppText variant="label" tone="secondary" style={styles.flex1}>
            {order.comment}
          </AppText>
        </View>
      ) : null}

      {metaItems ? (
        <AppText variant="caption" tone="muted" numberOfLines={2}>
          {metaItems}
        </AppText>
      ) : null}

      <Divider />

      {/* Ошибка по действию в этой карточке (hairline 1px) */}
      {visibleError ? (
        <View
          testID={`bidding-error-${order.id}`}
          style={[styles.errorLine, { borderLeftColor: colors.danger }]}
        >
          <Ionicons name="alert-circle-outline" size={iconTokens.sm} color={colors.danger} />
          <AppText variant="caption" tone="danger" style={styles.flex1}>
            {visibleError}
          </AppText>
        </View>
      ) : null}

      {/* Зона ставок */}
      {myBid ? (
        <View style={styles.actionsBlock}>
          <View style={styles.activeBidStatusRow} testID={`bidding-my-bid-${order.id}`}>
            <View style={styles.activeBidStatusLeft}>
              <View style={[styles.statusDot, { backgroundColor: ACTIVE_DOT_GREEN }]} />
              <AppText variant="bodyStrong">
                Ваша ставка: {formatMoney(myBid.price, sym, dec)}
              </AppText>
            </View>
            <AppText
              variant="labelStrong"
              testID={`bidding-my-bid-timer-${order.id}`}
              style={{ color: bidSecLeft <= 10 ? colors.danger : colors.textSecondary }}
            >
              {formatTimer(bidSecLeft)}
            </AppText>
          </View>

          <AppText variant="caption" tone="muted">
            {myBid.bidType === 'accept_client_price'
              ? 'Отклик по цене клиента · ожидает выбора'
              : `Встречное предложение (ред. ${myBid.revision}) · ожидает выбора`}
          </AppText>

          {clientRaisedSinceMyBid && (
            <Pressable
              testID={`bidding-accept-raised-${order.id}`}
              onPress={() => void submitBid('accept', 'accept_client_price', clientPrice)}
              disabled={disabled || isBusy || orderExpired}
              accessibilityRole="button"
              accessibilityLabel={`Принять за новую цену ${clientPriceLabel}`}
              style={({ pressed }) => [
                styles.primaryCta,
                {
                  backgroundColor: CTA_YELLOW_BG,
                  opacity: disabled || isBusy || orderExpired ? 0.5 : pressed ? 0.88 : 1,
                },
              ]}
            >
              {busy === 'accept' ? (
                <ActivityIndicator size="small" color={CTA_YELLOW_FG} />
              ) : (
                <AppText
                  variant="subheading"
                  weight="700"
                  style={{ color: CTA_YELLOW_FG }}
                  numberOfLines={1}
                >
                  Принять за {clientPriceLabel}
                </AppText>
              )}
            </Pressable>
          )}

          {editingBid ? (
            <View style={styles.actionsBlock}>
              {!clientRaisedSinceMyBid && (
                <Pressable
                  testID={`bidding-edit-accept-client-${order.id}`}
                  onPress={() =>
                    void submitBid('accept', 'accept_client_price', clientPrice)
                  }
                  disabled={disabled || isBusy || orderExpired}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.primaryCta,
                    {
                      backgroundColor: CTA_YELLOW_BG,
                      opacity: disabled || isBusy || orderExpired ? 0.5 : pressed ? 0.88 : 1,
                    },
                  ]}
                >
                  {busy === 'accept' ? (
                    <ActivityIndicator size="small" color={CTA_YELLOW_FG} />
                  ) : (
                    <AppText
                      variant="subheading"
                      weight="700"
                      style={{ color: CTA_YELLOW_FG }}
                      numberOfLines={1}
                    >
                      Принять за {clientPriceLabel}
                    </AppText>
                  )}
                </Pressable>
              )}

              {renderQuickSteps(clientPrice)}

              {order.allowFreePriceInput &&
                renderCustomInputBlock(() => setEditingBid(false))}

              {!order.allowFreePriceInput && (
                <Pressable
                  onPress={() => setEditingBid(false)}
                  disabled={isBusy}
                  accessibilityRole="button"
                  style={[styles.secondaryActionBtn, { borderColor: colors.border }]}
                >
                  <AppText variant="label" tone="secondary">
                    Отмена
                  </AppText>
                </Pressable>
              )}
            </View>
          ) : (
            <View style={styles.bidManageRow}>
              <Pressable
                testID={`bidding-edit-btn-${order.id}`}
                onPress={() => {
                  haptics.tap();
                  setLocalError(null);
                  setCustomText(String(myBid.price));
                  setEditingBid(true);
                }}
                disabled={disabled || isBusy || orderExpired}
                accessibilityRole="button"
                accessibilityLabel="Изменить ставку"
                style={({ pressed }) => [
                  styles.secondaryActionBtn,
                  {
                    borderColor: colors.borderStrong,
                    opacity: disabled || isBusy || orderExpired ? 0.45 : pressed ? 0.8 : 1,
                  },
                ]}
              >
                <AppText variant="labelStrong">Изменить</AppText>
              </Pressable>

              <Pressable
                testID={`bidding-withdraw-btn-${order.id}`}
                onPress={() => void handleWithdraw()}
                disabled={disabled || isBusy}
                accessibilityRole="button"
                accessibilityLabel="Отозвать ставку"
                style={({ pressed }) => [
                  styles.secondaryActionBtn,
                  {
                    borderColor: colors.danger,
                    opacity: disabled || isBusy ? 0.45 : pressed ? 0.8 : 1,
                  },
                ]}
              >
                {busy === 'withdraw' ? (
                  <ActivityIndicator size="small" color={colors.danger} />
                ) : (
                  <AppText variant="labelStrong" tone="danger">
                    Отозвать
                  </AppText>
                )}
              </Pressable>
            </View>
          )}
        </View>
      ) : (
        <View style={styles.actionsBlock}>
          <Pressable
            testID={`bidding-accept-btn-${order.id}`}
            onPress={() => void submitBid('accept', 'accept_client_price', clientPrice)}
            disabled={disabled || isBusy || orderExpired}
            accessibilityRole="button"
            accessibilityLabel={`Принять за ${clientPriceLabel}`}
            style={({ pressed }) => [
              styles.primaryCta,
              {
                backgroundColor: CTA_YELLOW_BG,
                opacity: disabled || isBusy || orderExpired ? 0.5 : pressed ? 0.88 : 1,
              },
            ]}
          >
            {busy === 'accept' ? (
              <ActivityIndicator size="small" color={CTA_YELLOW_FG} />
            ) : (
              <AppText
                variant="subheading"
                weight="700"
                style={{ color: CTA_YELLOW_FG }}
                numberOfLines={1}
              >
                Принять за {clientPriceLabel}
              </AppText>
            )}
          </Pressable>

          {renderQuickSteps(clientPrice)}

          {order.allowFreePriceInput &&
            (showCustomInput ? (
              renderCustomInputBlock(() => setShowCustomInput(false))
            ) : (
              <Pressable
                testID={`bidding-custom-toggle-${order.id}`}
                onPress={() => {
                  haptics.tap();
                  setLocalError(null);
                  setCustomText(String(clientPrice));
                  setShowCustomInput(true);
                }}
                disabled={disabled || isBusy || orderExpired}
                accessibilityRole="button"
                accessibilityLabel="Предложить свою цену"
                style={({ pressed }) => [
                  styles.customToggleBtn,
                  {
                    borderColor: colors.border,
                    opacity: disabled || isBusy || orderExpired ? 0.45 : pressed ? 0.78 : 1,
                  },
                ]}
              >
                <Ionicons name="create-outline" size={iconTokens.sm} color={colors.textSecondary} />
                <AppText variant="label" tone="secondary">
                  Своя цена
                </AppText>
              </Pressable>
            ))}
        </View>
      )}
    </Surface>
  );
});

const createStyles = (_t: Theme) =>
  StyleSheet.create({
    card: { gap: spacing.md },
    cardDimmed: { opacity: 0.6 },
    flex1: { flex: 1 },
    head: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      gap: spacing.md,
    },
    priceBlock: { gap: 2, flex: 1 },
    timerBlock: { alignItems: 'flex-end', gap: 2 },
    timerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    priceFlashRow: {
      borderLeftWidth: 2,
      paddingLeft: spacing.sm,
      gap: 2,
    },
    metricsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.lg,
      flexWrap: 'wrap',
    },
    metric: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    commentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
    errorLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      borderLeftWidth: 2,
      paddingLeft: spacing.sm,
      paddingVertical: 2,
    },
    actionsBlock: { gap: spacing.sm },
    primaryCta: {
      minHeight: touch.primary,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
    },
    stepsRow: {
      flexDirection: 'row',
      gap: spacing.sm,
    },
    stepBtn: {
      flex: 1,
      minHeight: touch.min,
      borderWidth: 1,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.xs,
      paddingVertical: spacing.xs,
    },
    customToggleBtn: {
      minHeight: touch.min,
      borderWidth: 1,
      borderRadius: radius.md,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs,
    },
    customWrap: { gap: spacing.xs },
    customRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    customInput: {
      flex: 1,
      minHeight: touch.min,
      borderWidth: 1,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      fontSize: 17,
      fontWeight: '600',
    },
    customSubmitBtn: {
      minHeight: touch.min,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      alignItems: 'center',
      justifyContent: 'center',
    },
    customCancelBtn: {
      width: touch.min,
      height: touch.min,
      borderWidth: 1,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
    },
    activeBidStatusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    activeBidStatusLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      flex: 1,
    },
    statusDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    bidManageRow: {
      flexDirection: 'row',
      gap: spacing.sm,
    },
    secondaryActionBtn: {
      flex: 1,
      minHeight: touch.min,
      borderWidth: 1,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.md,
    },
  });
