/**
 * @file: app/(main)/referral/index.tsx
 * @description:
 *   Экран «Пригласить и заработать» (HQ-035B-driver):
 *   личный код и ссылка, сводка начислений и месячный лимит,
 *   печатная QR-табличка A6 в салон (просмотр + сохранение/печать),
 *   приглашённые водители с прогрессом и активные условия программы.
 * @dependencies: useReferral, useDriverProfile, referral.api, referral-poster,
 *                react-native-svg, @/components/ui, @/lib/theme
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SvgXml } from 'react-native-svg';
import { getDriverReferralPosterSvg } from '@/api/referral.api';
import { useDriverProfile } from '@/hooks/useDriverProfile';
import { useDriverReferral } from '@/hooks/useReferral';
import {
  buildReferralConditionItems,
  buildReferralShareMessage,
  getInvitedDriverStatus,
  getMonthlyCapProgress,
  isReferralUnavailableError,
  type InvitedDriver,
} from '@/lib/referral';
import {
  copyReferralText,
  saveOrShareReferralPoster,
} from '@/lib/referral-poster';
import { haptics } from '@/lib/haptics';
import { formatDate, formatMoney, humanApiError } from '@/lib/utils';
import {
  border,
  icon as iconTokens,
  radius,
  spacing,
  useTheme,
  useThemedStyles,
  type Theme,
} from '@/lib/theme';
import {
  AppText,
  Badge,
  Button,
  Divider,
  EmptyState,
  OfflineState,
  Screen,
  Surface,
  useNotify,
} from '@/components/ui';
import { useConnectionStore } from '@/stores/connection.store';

/** Пропорция печатного листа A6 (105 × 148 мм). */
const A6_ASPECT_RATIO = 1480 / 1050;

export default function ReferralScreen() {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const notify = useNotify();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isNetworkOnline = useConnectionStore((s) => s.isNetworkOnline);

  const { data, isLoading, isRefetching, error, refetch } = useDriverReferral();
  const { data: profile } = useDriverProfile();

  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [posterLoading, setPosterLoading] = useState(false);
  const [posterSaving, setPosterSaving] = useState(false);
  const [posterSvg, setPosterSvg] = useState<string | null>(null);
  const [posterError, setPosterError] = useState(false);
  const [posterVisible, setPosterVisible] = useState(false);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const currencySymbol = data?.currencySymbol || profile?.currencySymbol;
  const minorUnitDecimals =
    data?.minorUnitDecimals ??
    (profile?.currencySymbol && data?.currencySymbol === profile.currencySymbol
      ? profile.minorUnitDecimals
      : null);

  const conditions = useMemo(
    () =>
      data
        ? buildReferralConditionItems(data.settings, currencySymbol ?? '', minorUnitDecimals)
        : [],
    [data, currencySymbol, minorUnitDecimals],
  );

  const capProgress = useMemo(
    () =>
      data
        ? getMonthlyCapProgress(data.stats.earnedThisMonth, data.stats.monthlyCap)
        : { hasCap: false, ratio: 0, capped: false, remaining: 0 },
    [data],
  );

  const previewWidth = Math.min(windowWidth - spacing.xxxl * 2, 360);
  const previewHeight = Math.min(
    Math.round(previewWidth * A6_ASPECT_RATIO),
    Math.max(280, Math.round(windowHeight * 0.62)),
  );

  const handleCopy = async () => {
    if (!data) return;
    const value = data.referralUrl || data.code;
    if (!value) return;

    haptics.tap();
    const result = await copyReferralText(value);
    if (result === 'copied') {
      haptics.success();
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
      return;
    }
    if (result === 'unavailable') {
      await notify(
        'Не удалось скопировать',
        'Нажмите и удерживайте код или ссылку выше, чтобы скопировать вручную.',
      );
    }
  };

  const handleShare = async () => {
    if (!data) return;
    const message = buildReferralShareMessage({
      code: data.code,
      referralUrl: data.referralUrl,
      offerLabel: data.offerLabel,
    });
    if (!message.trim()) return;

    haptics.tap();
    try {
      await Share.share({ message });
    } catch {
      await notify('Не удалось открыть меню', 'Попробуйте скопировать ссылку вручную.');
    }
  };

  const handleOpenPoster = async () => {
    if (!data) return;
    haptics.tap();
    setPosterLoading(true);
    setPosterError(false);

    try {
      const svg = await getDriverReferralPosterSvg(data.posterUrl);
      setPosterSvg(svg);
      setPosterVisible(true);
    } catch (err) {
      haptics.reject();
      const message = isReferralUnavailableError(err)
        ? 'QR-табличка пока недоступна на этом сервере.'
        : humanApiError(
            err instanceof Error ? err.message : '',
            'Не удалось загрузить QR-табличку. Проверьте связь и попробуйте ещё раз.',
          );
      await notify('Ошибка', message);
    } finally {
      setPosterLoading(false);
    }
  };

  const handleSavePoster = async () => {
    if (!posterSvg || !data) return;
    haptics.tap();
    setPosterSaving(true);
    try {
      const result = await saveOrShareReferralPoster(posterSvg, data.code);
      if (result.ok) {
        if (result.mode === 'downloaded') {
          haptics.success();
          await notify('Готово', 'Файл таблички сохранён. Его можно распечатать в формате A6.');
        }
        return;
      }
      await notify('Не удалось открыть файл', result.message);
    } finally {
      setPosterSaving(false);
    }
  };

  if (!isNetworkOnline && !data) {
    return (
      <Screen edges={['bottom']}>
        <Stack.Screen options={{ headerShown: true, headerTitle: 'Пригласить и заработать' }} />
        <OfflineState what="Программа приглашений" />
      </Screen>
    );
  }

  if (isLoading && !data) {
    return (
      <Screen edges={['bottom']}>
        <Stack.Screen options={{ headerShown: true, headerTitle: 'Пригласить и заработать' }} />
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </Screen>
    );
  }

  if (error && !data) {
    const unavailable = isReferralUnavailableError(error);
    return (
      <Screen edges={['bottom']}>
        <Stack.Screen options={{ headerShown: true, headerTitle: 'Пригласить и заработать' }} />
        <EmptyState
          icon={unavailable ? 'information-circle-outline' : 'alert-circle-outline'}
          tone={unavailable ? 'neutral' : 'danger'}
          title={
            unavailable
              ? 'Программа приглашений пока недоступна на этом сервере'
              : 'Не удалось загрузить'
          }
          description={
            unavailable
              ? 'Обновите сервер или обратитесь к диспетчеру.'
              : humanApiError(
                  error instanceof Error ? error.message : '',
                  'Проверьте связь и попробуйте ещё раз.',
                )
          }
          action={{ label: 'Повторить', onPress: () => void refetch() }}
        />
      </Screen>
    );
  }

  if (!data) {
    return (
      <Screen edges={['bottom']}>
        <Stack.Screen options={{ headerShown: true, headerTitle: 'Пригласить и заработать' }} />
        <EmptyState
          icon="gift-outline"
          title="Нет данных"
          description="Попробуйте обновить экран."
          action={{ label: 'Повторить', onPress: () => void refetch() }}
        />
      </Screen>
    );
  }

  const hasInviteTarget = Boolean(data.code || data.referralUrl);

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ headerShown: true, headerTitle: 'Пригласить и заработать' }} />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching && !isLoading}
            onRefresh={() => void refetch()}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        {/* Личный код и ссылка */}
        <Surface level={1} style={styles.card}>
          <AppText variant="overline" tone="muted">
            Код приглашения
          </AppText>

          <AppText variant="display" selectable style={styles.codeText}>
            {data.code || '—'}
          </AppText>

          {data.offerLabel ? (
            <AppText variant="label" tone="secondary">
              {data.offerLabel}
            </AppText>
          ) : null}

          {data.referralUrl ? (
            <AppText variant="caption" tone="muted" selectable numberOfLines={2}>
              {data.referralUrl}
            </AppText>
          ) : null}

          <View style={styles.actionsRow}>
            <View style={styles.flex}>
              <Button
                variant="secondary"
                size="md"
                icon={copied ? 'checkmark-outline' : 'copy-outline'}
                fullWidth
                disabled={!hasInviteTarget}
                onPress={() => void handleCopy()}
              >
                {copied ? 'Скопировано' : 'Скопировать'}
              </Button>
            </View>
            <View style={styles.flex}>
              <Button
                variant="primary"
                size="md"
                icon="share-outline"
                fullWidth
                disabled={!hasInviteTarget}
                onPress={() => void handleShare()}
              >
                Поделиться
              </Button>
            </View>
          </View>
        </Surface>

        {/* Сводка */}
        <Surface level={1} style={styles.card}>
          <AppText variant="overline" tone="muted">
            Сводка
          </AppText>

          <View style={styles.statsRow}>
            <View style={styles.statCell}>
              <AppText variant="heading" numberOfLines={1}>
                {formatMoney(data.stats.earnedThisMonth, currencySymbol, minorUnitDecimals)}
              </AppText>
              <AppText variant="caption" tone="muted">
                За этот месяц
              </AppText>
            </View>

            <Divider vertical size={40} />

            <View style={styles.statCell}>
              <AppText variant="heading" numberOfLines={1}>
                {formatMoney(data.stats.earnedTotal, currencySymbol, minorUnitDecimals)}
              </AppText>
              <AppText variant="caption" tone="muted">
                Всего заработано
              </AppText>
            </View>
          </View>

          {capProgress.hasCap ? (
            <View style={styles.progressBlock}>
              <View style={styles.progressHeader}>
                <AppText variant="caption" tone="muted">
                  Месячный лимит
                </AppText>
                <AppText
                  variant="caption"
                  tone={capProgress.capped ? 'warning' : 'secondary'}
                  weight="700"
                >
                  {formatMoney(data.stats.earnedThisMonth, currencySymbol, minorUnitDecimals)} /{' '}
                  {formatMoney(data.stats.monthlyCap, currencySymbol, minorUnitDecimals)}
                </AppText>
              </View>
              <View
                style={styles.progressTrack}
                accessibilityRole="progressbar"
                accessibilityValue={{
                  min: 0,
                  max: data.stats.monthlyCap,
                  now: Math.min(data.stats.earnedThisMonth, data.stats.monthlyCap),
                }}
              >
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${Math.round(capProgress.ratio * 100)}%`,
                      backgroundColor: capProgress.capped ? colors.warning : colors.primary,
                    },
                  ]}
                />
              </View>
            </View>
          ) : null}

          <Divider />

          <View style={styles.statsRow}>
            <View style={styles.statCell}>
              <AppText variant="heading">{data.stats.clientsReferred}</AppText>
              <AppText variant="caption" tone="muted">
                Приглашено клиентов
              </AppText>
            </View>

            <Divider vertical size={40} />

            <View style={styles.statCell}>
              <AppText variant="heading">{data.stats.driversReferred}</AppText>
              <AppText variant="caption" tone="muted">
                Приглашено водителей
              </AppText>
            </View>
          </View>

          {data.settings.creditCommissionOnly ? (
            <View style={styles.noteRow}>
              <Ionicons
                name="information-circle-outline"
                size={iconTokens.sm}
                color={colors.textMuted}
              />
              <AppText variant="caption" tone="muted" style={styles.flex}>
                Бонусы зачисляются на оплату комиссии
              </AppText>
            </View>
          ) : null}
        </Surface>

        {/* QR-табличка в салон */}
        <Surface level={1} style={styles.card}>
          <AppText variant="overline" tone="muted">
            QR-табличка в салон
          </AppText>
          <AppText variant="label" tone="secondary">
            Покажите табличку пассажиру прямо с экрана или сохраните макет A6 для печати.
          </AppText>
          <Button
            variant="outline"
            size="md"
            icon="qr-code-outline"
            fullWidth
            loading={posterLoading}
            onPress={() => void handleOpenPoster()}
          >
            Открыть табличку
          </Button>
        </Surface>

        {/* Приглашённые водители */}
        <Surface level={1} style={styles.card}>
          <AppText variant="overline" tone="muted">
            Приглашённые водители
          </AppText>

          {data.invitedDrivers.length === 0 ? (
            <AppText variant="label" tone="muted">
              Пока никто не зарегистрировался по вашему коду.
            </AppText>
          ) : (
            <View style={styles.list}>
              {data.invitedDrivers.map((driver, index) => (
                <View key={driver.id}>
                  {index > 0 ? <Divider style={styles.rowDivider} /> : null}
                  <InvitedDriverRow driver={driver} />
                </View>
              ))}
            </View>
          )}
        </Surface>

        {/* Условия программы */}
        <Surface level={1} style={styles.card}>
          <AppText variant="overline" tone="muted">
            Условия программы
          </AppText>

          {conditions.length === 0 ? (
            <AppText variant="label" tone="muted">
              Сейчас активных направлений программы приглашений нет.
            </AppText>
          ) : (
            <View style={styles.list}>
              {conditions.map((item, index) => (
                <View key={item.id}>
                  {index > 0 ? <Divider style={styles.rowDivider} /> : null}
                  <View style={styles.conditionBlock}>
                    <AppText variant="bodyStrong">{item.title}</AppText>
                    {item.lines.map((line) => (
                      <AppText key={line} variant="label" tone="secondary">
                        · {line}
                      </AppText>
                    ))}
                  </View>
                </View>
              ))}
            </View>
          )}
        </Surface>
      </ScrollView>

      {/* Модальное окно просмотра и сохранения A6 QR-таблички */}
      <Modal
        visible={posterVisible}
        animationType="slide"
        onRequestClose={() => setPosterVisible(false)}
      >
        <SafeAreaView style={styles.modalScreen} edges={['top', 'bottom']}>
          <View style={styles.modalHeader}>
            <AppText variant="heading">QR-табличка A6</AppText>
            <Button
              variant="ghost"
              size="sm"
              onPress={() => setPosterVisible(false)}
              accessibilityLabel="Закрыть просмотр таблички"
            >
              Закрыть
            </Button>
          </View>

          <ScrollView contentContainerStyle={styles.modalBody}>
            {posterSvg && !posterError ? (
              <View style={styles.posterPaper}>
                <SvgXml
                  xml={posterSvg}
                  width={previewWidth}
                  height={previewHeight}
                  onError={() => setPosterError(true)}
                  fallback={
                    <View style={styles.posterFallback}>
                      <AppText variant="label" tone="muted" center>
                        Предпросмотр недоступен на этом устройстве.
                      </AppText>
                    </View>
                  }
                />
              </View>
            ) : (
              <View style={styles.posterFallback}>
                <Ionicons name="document-outline" size={iconTokens.xl} color={colors.textMuted} />
                <AppText variant="label" tone="muted" center>
                  Не удалось показать предпросмотр. Сохраните файл таблички кнопкой ниже.
                </AppText>
              </View>
            )}
          </ScrollView>

          <View style={styles.modalFooter}>
            <Button
              variant="primary"
              size="lg"
              icon="share-outline"
              fullWidth
              loading={posterSaving}
              disabled={!posterSvg}
              onPress={() => void handleSavePoster()}
            >
              Сохранить / Поделиться
            </Button>
          </View>
        </SafeAreaView>
      </Modal>
    </Screen>
  );
}

function InvitedDriverRow({ driver }: { driver: InvitedDriver }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const view = getInvitedDriverStatus(driver);

  const fillColor =
    view.tone === 'success'
      ? colors.success
      : view.tone === 'warning'
        ? colors.warning
        : colors.primary;

  return (
    <View style={styles.driverRow}>
      <View style={styles.driverHeader}>
        <AppText variant="bodyStrong" numberOfLines={1} style={styles.flex}>
          {driver.name}
        </AppText>
        <Badge tone={view.tone} size="sm">
          {view.label}
        </Badge>
      </View>

      <View
        style={styles.progressTrack}
        accessibilityRole="progressbar"
        accessibilityValue={{
          min: 0,
          max: Math.max(driver.requiredOrders, 1),
          now: Math.min(driver.completedTripsCount, Math.max(driver.requiredOrders, 1)),
        }}
      >
        <View
          style={[
            styles.progressFill,
            { width: `${Math.round(view.ratio * 100)}%`, backgroundColor: fillColor },
          ]}
        />
      </View>

      <View style={styles.driverMeta}>
        <AppText variant="caption" tone="secondary">
          {view.progressText}
        </AppText>
        {driver.createdAt ? (
          <AppText variant="caption" tone="muted">
            {formatDate(driver.createdAt)}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const createStyles = (t: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    centered: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.xxxl },
    content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxxl },

    card: { gap: spacing.md },
    codeText: { letterSpacing: 2 },
    actionsRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },

    statsRow: { flexDirection: 'row', alignItems: 'center' },
    statCell: { flex: 1, gap: spacing.xs, paddingHorizontal: spacing.xs },

    progressBlock: { gap: spacing.xs },
    progressHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: spacing.sm,
    },
    progressTrack: {
      height: 6,
      borderRadius: radius.pill,
      backgroundColor: t.colors.surfaceSunken,
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      borderRadius: radius.pill,
    },

    noteRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },

    list: { gap: 0 },
    rowDivider: { marginVertical: spacing.md },

    driverRow: { gap: spacing.sm },
    driverHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    driverMeta: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: spacing.sm,
    },

    conditionBlock: { gap: spacing.xs },

    modalScreen: { flex: 1, backgroundColor: t.colors.background },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      borderBottomWidth: border.hairline,
      borderBottomColor: t.colors.border,
      backgroundColor: t.colors.surface,
    },
    modalBody: {
      flexGrow: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.lg,
    },
    // Печатный макет всегда на белом фоне, чтобы камера пассажира считывала QR и в тёмной теме.
    posterPaper: {
      backgroundColor: '#ffffff',
      borderRadius: radius.md,
      borderWidth: border.hairline,
      borderColor: t.colors.border,
      padding: spacing.sm,
    },
    posterFallback: {
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      padding: spacing.xxl,
    },
    modalFooter: {
      padding: spacing.lg,
      borderTopWidth: border.hairline,
      borderTopColor: t.colors.border,
      backgroundColor: t.colors.surface,
    },
  });
