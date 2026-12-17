/**
 * @file: app/(main)/(tabs)/earnings.tsx
 * @description:
 *   Экран «Деньги»: баланс, заработок за период, график по дням, последние
 *   поездки и вход в историю операций.
 *
 *   ЧТО ИЗМЕНИЛОСЬ В v1.5.17.
 *   • Экран переехал из бокового меню в нижние вкладки. Деньги водитель
 *     смотрит каждую смену — прятать их за гамбургером не за что.
 *   • Баланс теперь настоящий (из профиля). Раньше на карточке под
 *     подписью «Баланс» стояла сумма ВСЕГО заработанного за всё время —
 *     цифра в разы больше той, что можно вывести.
 *   • Кнопка «Вывести» перестала быть заглушкой `TODO`. Вывод средств на
 *     сервере реализован полностью (`/api/v1/driver/payout`), но в
 *     приложении кнопка не делала ничего — водитель физически не мог
 *     забрать деньги из приложения.
 *   • График строится по данным сервера, а не по `Math.random()`.
 *
 * @dependencies: useEarnings, useDriverProfile, @/components/earnings/*,
 *                @/components/ui
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-09-01 (v1.5.17 — «Деньги»: настоящий баланс, вывод, реальный график)
 */

import { useState, useMemo } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useEarnings } from '@/hooks/useEarnings';
import { useDriverProfile } from '@/hooks/useDriverProfile';
import { formatMoney, formatTime } from '@/lib/utils';
import { BalanceCard } from '@/components/earnings/BalanceCard';
import { EarningsChart } from '@/components/earnings/EarningsChart';
import {
  AppText,
  Divider,
  EarningsSkeleton,
  EmptyState,
  ScalePress,
  Screen,
  Segmented,
  Surface,
  OfflineState,
} from '@/components/ui';
import { useConnectionStore } from '@/stores/connection.store';
import { icon as iconTokens, spacing, useTheme, useThemedStyles, type Theme } from '@/lib/theme';
import type { RecentOrder } from '@/types/earnings';

type Period = 'today' | 'week' | 'month';

const PERIOD_LABELS: Record<Period, string> = {
  today: 'Сегодня',
  week: 'Неделя',
  month: 'Месяц',
};

const PAYMENT_LABEL: Record<string, string> = {
  cash: 'Наличные',
  card: 'Карта',
  bonus: 'Бонусы',
};

/**
 * v1.5.5 fix: раньше отправляли `date.toISOString().slice(0, 10)` →
 * получали HTTP 400 «Некорректный формат даты (ISO 8601)» от Zod-схемы
 * с `.datetime()`. И «Сегодня» брал `from = now` — фильтр по completedAt
 * не покрывал заказы, завершённые в течение сегодняшнего дня раньше момента
 * открытия экрана. Теперь: полный ISO 8601 datetime, `from` привязан к 00:00
 * локального дня, `to` — к 23:59:59.999. Backend v1.99.41 поддерживает
 * оба формата ради обратной совместимости со старой сборкой 1.5.4.
 */
function getDateRange(period: Period): { dateFrom: string; dateTo: string } {
  const now = new Date();

  const to = new Date(now);
  to.setHours(23, 59, 59, 999);

  const from = new Date(now);
  from.setHours(0, 0, 0, 0);
  switch (period) {
    case 'today':
      break;
    case 'week':
      from.setDate(from.getDate() - 6); // включая сегодня — 7 дней
      break;
    case 'month':
      from.setMonth(from.getMonth() - 1);
      break;
  }
  return { dateFrom: from.toISOString(), dateTo: to.toISOString() };
}

export default function EarningsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [period, setPeriod] = useState<Period>('today');
  const { dateFrom, dateTo } = useMemo(() => getDateRange(period), [period]);
  /**
   * `isPlaceholderData` — «на экране числа ПРОШЛОГО периода, новые в пути».
   *
   * До 1.5.58 этого состояния не существовало: данные обнулялись, и экран
   * целиком подменялся скелетом вместе с переключателем периода. Теперь
   * прежние числа остаются, но помечаются приглушением — иначе водитель
   * прочитал бы заработок за сегодня под заголовком «неделя».
   */
  const { data, isLoading, isPlaceholderData, refetch, isRefetching } = useEarnings(
    dateFrom,
    dateTo,
  );
  /** Приглушение устаревших чисел — одним значением на все блоки сразу. */
  const staleStyle = { opacity: isPlaceholderData ? 0.4 : 1 };
  const isNetworkOnline = useConnectionStore((s) => s.isNetworkOnline);
  const { data: profile } = useDriverProfile();

  const currencySymbol = data?.currencySymbol ?? profile?.currencySymbol;
  const minorUnitDecimals = data?.minorUnitDecimals ?? profile?.minorUnitDecimals;

  const daily = data?.daily ?? [];

  const header = (
    <View style={styles.header}>
      <BalanceCard
        balance={profile?.balance ?? 0}
        periodEarnings={data?.period.totalEarnings}
        periodLabel={PERIOD_LABELS[period]}
        currencySymbol={currencySymbol}
        minorUnitDecimals={minorUnitDecimals}
        onWithdraw={() => router.push('/(main)/payout' as never)}
      />

      <Segmented<Period>
        value={period}
        onChange={setPeriod}
        options={[
          { value: 'today', label: PERIOD_LABELS.today },
          { value: 'week', label: PERIOD_LABELS.week },
          { value: 'month', label: PERIOD_LABELS.month },
        ]}
      />

      <Surface level={1} padded={false} style={[styles.stats, staleStyle]}>
        <Stat
          label="Заработок"
          value={formatMoney(
            data?.period.totalEarnings ?? 0,
            currencySymbol,
            minorUnitDecimals,
          )}
          icon="cash-outline"
          accent={colors.success}
        />
        <Divider vertical size={36} />
        <Stat
          label="Поездок"
          value={String(data?.period.tripsCount ?? 0)}
          icon="car-outline"
          accent={colors.primary}
        />
        <Divider vertical size={36} />
        <Stat
          label="Средний чек"
          value={formatMoney(
            data?.period.averagePrice ?? 0,
            currencySymbol,
            minorUnitDecimals,
          )}
          icon="trending-up-outline"
          accent={colors.info}
        />
      </Surface>

      {/* График показывается, только если сервер прислал разбивку по дням.
          Пустое место честнее выдуманных столбцов — см. EarningsChart. */}
      {daily.length > 0 && (
        <View style={staleStyle}>
          <EarningsChart
            data={daily}
            title={`Заработок · ${PERIOD_LABELS[period].toLowerCase()}`}
            currencySymbol={currencySymbol}
            minorUnitDecimals={minorUnitDecimals}
          />
        </View>
      )}

      <ScalePress
        onPress={() => router.push('/(main)/balance' as never)}
        accessibilityLabel="История операций"
      >
        <Surface level={1} style={styles.historyRow}>
          <Ionicons name="receipt-outline" size={iconTokens.md} color={colors.textSecondary} />
          <AppText variant="body" style={styles.historyLabel}>
            История операций
          </AppText>
          <Ionicons name="chevron-forward" size={iconTokens.sm} color={colors.textMuted} />
        </Surface>
      </ScalePress>

      {/**
       * Колесо стоит ЗДЕСЬ, а не поверх экрана: это единственное место, где
       * видно, что идёт загрузка, и при этом остальным экраном можно
       * пользоваться — переключить период обратно, уйти в другое меню.
       */}
      <View style={styles.tripsHeader}>
        <AppText variant="overline" tone="muted">
          Последние поездки
        </AppText>
        {isPlaceholderData && (
          <ActivityIndicator
            size="small"
            color={colors.textMuted}
            accessibilityLabel="Загружаются поездки за выбранный период"
          />
        )}
      </View>
    </View>
  );

  if (!isNetworkOnline && !data) {
    return (
      <Screen>
        <OfflineState what="Поездки" />
      </Screen>
    );
  }

  if (isLoading && !data) {
    return (
      <Screen>
        <View style={styles.loading}>
          <EarningsSkeleton />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <FlatList
        data={data?.recentOrders ?? []}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <TripRow
            order={item}
            fallbackCurrencySymbol={currencySymbol}
            fallbackMinorUnitDecimals={minorUnitDecimals}
          />
        )}
        ItemSeparatorComponent={() => <Divider />}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => void refetch()}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        ListEmptyComponent={
          <EmptyState
            icon="calendar-outline"
            title="Поездок нет"
            description={`За период «${PERIOD_LABELS[period].toLowerCase()}» завершённых заказов не было`}
            style={styles.empty}
          />
        }
      />
    </Screen>
  );
}

function Stat({
  label,
  value,
  icon,
  accent,
}: {
  label: string;
  value: string;
  icon: keyof typeof Ionicons.glyphMap;
  accent: string;
}) {
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.stat}>
      <Ionicons name={icon} size={iconTokens.md} color={accent} />
      <AppText variant="bodyStrong" numberOfLines={1}>
        {value}
      </AppText>
      <AppText variant="caption" tone="muted">
        {label}
      </AppText>
    </View>
  );
}

function TripRow({
  order,
  fallbackCurrencySymbol,
  fallbackMinorUnitDecimals,
}: {
  order: RecentOrder;
  fallbackCurrencySymbol?: string | null;
  fallbackMinorUnitDecimals?: number | null;
}) {
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.trip}>
      <View style={styles.tripLeft}>
        <AppText variant="body" numberOfLines={1}>
          {order.pickupAddress}
        </AppText>
        <AppText variant="caption" tone="muted">
          {formatTime(order.completedAt)} · № {order.orderNumber} ·{' '}
          {PAYMENT_LABEL[order.paymentMethod] ?? order.paymentMethod}
        </AppText>
      </View>
      <AppText variant="bodyStrong" tone="success">
        {formatMoney(
          order.finalPrice,
          order.currencySymbol ?? fallbackCurrencySymbol,
          order.minorUnitDecimals ?? fallbackMinorUnitDecimals,
        )}
      </AppText>
    </View>
  );
}

const createStyles = (_t: Theme) =>
  StyleSheet.create({
    list: { padding: spacing.lg, paddingBottom: spacing.xxxl },
    loading: { padding: spacing.lg },
    header: { gap: spacing.lg, marginBottom: spacing.md },
    stats: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.lg },
    stat: { flex: 1, alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.xs },
    historyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    historyLabel: { flex: 1 },
    tripsHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
      // Отступ переехал сюда с заголовка: в строке с выравниванием по центру
      // `marginTop` у одного ребёнка сдвинул бы его относительно колеса.
      marginTop: spacing.sm,
    },
    trip: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
      paddingVertical: spacing.md,
    },
    tripLeft: { flex: 1, gap: 2 },
    empty: { paddingVertical: spacing.xxxl },
  });
