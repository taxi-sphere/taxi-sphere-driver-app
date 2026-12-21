/**
 * @file: app/(main)/_layout.tsx
 * @description:
 *   Layout основного стека. Проверяет подключение к серверу.
 *   Если сервер недоступен — показывает экран "Нет подключения".
 * @dependencies: expo-router, connection.store, settings.store,
 *                @/lib/theme, @/components/ui
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-09-09 (1.5.52 — экраны истории заказов и переписки с диспетчером)
 */

import { useEffect, useCallback, useRef, useState } from 'react';
import { View, TextInput, StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { useConnectionStore } from '@/stores/connection.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useAuthStore } from '@/stores/auth.store';
import { getApiUrl } from '@/lib/constants';
import { icon, radius, spacing, text, useTheme, useThemedStyles, type Theme } from '@/lib/theme';
import { AppText, Button, Screen , useConfirm, useNotify } from '@/components/ui';
import { useKeepScreenOn } from '@/hooks/useKeepScreenOn';


/** Сколько ждать ответа проверки, мс. */
const PROBE_TIMEOUT_MS = 10_000;

/** Сколько неудач подряд считать настоящей потерей сервера. */
const FAILURES_BEFORE_BLOCK = 2;

export default function MainLayout() {
  // Экран не гаснет, пока водитель в рабочей части приложения (1.5.42).
  useKeepScreenOn();

  const isServerReachable = useConnectionStore((s) => s.isServerReachable);
  const setServerReachable = useConnectionStore((s) => s.setServerReachable);
  const [checking, setChecking] = useState(false);
  /**
   * Сколько проверок подряд не прошло.
   *
   * ЗАЧЕМ СЧЁТЧИК. До 1.5.38 ОДНА неудачная проверка заменяла всё приложение
   * экраном «Нет подключения» — а на слабой мобильной связи десятисекундный
   * таймаут срывается запросто (в логах водителя 07.09.2026 канал проседал до
   * 0,12 КБ/с). Водитель терял приложение целиком из-за одного пакета, хотя
   * данные у него уже загружены и заказ ведётся. Экран-заглушку показываем,
   * когда сервер не отвечает ДВА раза подряд — то есть не меньше пятнадцати
   * секунд, а не мгновение.
   */
  const failuresRef = useRef(0);

  const checkServer = useCallback(async () => {
    try {
      setChecking(true);
      const url = `${getApiUrl()}/api/health`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);

      if (res.ok) {
        failuresRef.current = 0;
        setServerReachable(true);
      } else {
        failuresRef.current += 1;
        if (failuresRef.current >= FAILURES_BEFORE_BLOCK) setServerReachable(false);
      }
    } catch {
      // Причину не логируем: писать «сервер недоступен» в журнал НА СЕРВЕРЕ
      // бессмысленно, а console.* в релизной сборке запрещён правилами
      // проекта. Значение имеет только счётчик неудач.
      failuresRef.current += 1;
      if (failuresRef.current >= FAILURES_BEFORE_BLOCK) setServerReachable(false);
    } finally {
      setChecking(false);
    }
  }, [setServerReachable]);

  /**
   * Перепроверять раз в 15 секунд, пока есть о чём беспокоиться.
   *
   * Условие — «была хоть одна неудача ИЛИ сервер уже помечен недоступным», а
   * не только второе. Иначе счётчик неудач не работал бы вовсе: первая
   * неудача заглушку не показывает, `isServerReachable` остаётся `true`,
   * проверки прекращаются — и вторая неудача не наступает никогда, сколько бы
   * сервер ни лежал.
   */
  useEffect(() => {
    void checkServer();
    const interval = setInterval(() => {
      if (failuresRef.current > 0 || !useConnectionStore.getState().isServerReachable) {
        void checkServer();
      }
    }, 15_000);
    return () => clearInterval(interval);
  }, [checkServer]);

  if (!isServerReachable) {
    return <NoConnectionScreen onRetry={checkServer} checking={checking} />;
  }

  return <MainStack />;
}

/**
 * Стек основных экранов.
 *
 * Вынесен из `MainLayout`, чтобы `useTheme` не вызывался до проверки
 * доступности сервера: при недоступном сервере рендерится совсем другое
 * дерево, и хук в общей ветке нарушил бы порядок вызовов.
 */
function MainStack() {
  const { colors } = useTheme();

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.textPrimary,
        headerTitleStyle: { color: colors.textPrimary, fontSize: text.heading.fontSize },
      }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen
        name="order/[id]"
        options={{
          presentation: 'modal',
          headerShown: true,
          headerTitle: 'Детали заказа',
        }}
      />
      <Stack.Screen
        name="settings/index"
        options={{
          headerShown: true,
          headerTitle: 'Настройки',
        }}
      />
      {/* Разделы настроек (1.5.53). Заголовки задают сами экраны — здесь
        * только регистрация в стеке. */}
      <Stack.Screen name="settings/exchange" options={{ headerShown: true }} />
      <Stack.Screen name="settings/notifications" options={{ headerShown: true }} />
      <Stack.Screen name="settings/map" options={{ headerShown: true }} />
      <Stack.Screen name="settings/appearance" options={{ headerShown: true }} />
      <Stack.Screen name="settings/server" options={{ headerShown: true }} />
      <Stack.Screen name="settings/about" options={{ headerShown: true }} />
      <Stack.Screen
        name="balance/index"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="payout/index"
        options={{
          headerShown: true,
          headerTitle: 'Вывод средств',
        }}
      />
      <Stack.Screen
        name="history/index"
        options={{
          headerShown: true,
          headerTitle: 'История заказов',
        }}
      />
      <Stack.Screen
        name="chat/index"
        options={{
          headerShown: true,
          headerTitle: 'Диспетчер',
        }}
      />
      {/* Смена адреса в поездке (1.5.61). Заголовок с подписью точки
        * задаёт сам экран. */}
      <Stack.Screen
        name="change-address"
        options={{
          headerShown: true,
          headerTitle: 'Новый адрес',
        }}
      />
      <Stack.Screen
        name="news/index"
        options={{
          headerShown: true,
          headerTitle: 'Объявления',
        }}
      />
      <Stack.Screen
        name="referral/index"
        options={{
          headerShown: true,
          headerTitle: 'Пригласить и заработать',
        }}
      />
    </Stack>
  );
}

/**
 * Экран «сервер недоступен».
 *
 * Здесь же — единственное место, где водитель может поменять адрес сервера,
 * не заходя в настройки: если сервер не отвечает, до настроек он и не
 * доберётся.
 */
function NoConnectionScreen({ onRetry, checking }: { onRetry: () => void; checking: boolean }) {
  const { serverUrl, setServerUrl } = useSettingsStore();
  const logout = useAuthStore((s) => s.logout);
  const [serverInput, setServerInput] = useState(serverUrl);
  const [showSettings, setShowSettings] = useState(false);
  const appVersion = Constants.expoConfig?.version ?? '?';
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const confirm = useConfirm();
  const notify = useNotify();

  const handleSave = () => {
    const url = serverInput.trim().replace(/\/$/, '');
    setServerUrl(url);
    void notify('Сохранено', 'Адрес сервера обновлён. Повторяю подключение…').then(onRetry);
  };

  const handleLogout = async () => {
    const ok = await confirm({
      title: 'Выйти из аккаунта?',
      message: 'Придётся войти заново по номеру телефона и паролю.',
      confirmLabel: 'Выйти',
      variant: 'danger',
    });
    if (ok) void logout();
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={styles.content}>
        <View style={styles.iconWell}>
          <Ionicons name="cloud-offline-outline" size={icon.xxl} color={colors.textMuted} />
        </View>

        <AppText variant="heading" center style={styles.title}>
          Нет подключения к серверу
        </AppText>
        <AppText variant="body" tone="muted" center style={styles.subtitle}>
          Проверьте интернет-соединение или настройки сервера
        </AppText>

        <Button
          onPress={onRetry}
          loading={checking}
          icon="refresh"
          size="lg"
          style={styles.retryButton}
        >
          Повторить
        </Button>

        <Button onPress={() => void handleLogout()} variant="ghost" icon="log-out-outline" style={styles.logout}>
          Выйти из аккаунта
        </Button>

        <Button
          onPress={() => setShowSettings(!showSettings)}
          variant="ghost"
          size="sm"
          icon={showSettings ? 'chevron-up' : 'settings-outline'}
        >
          Настройки сервера
        </Button>

        {showSettings && (
          <View style={styles.settingsSection}>
            <AppText variant="caption" tone="muted" center>
              Текущий: {serverUrl || 'автоопределение'}
            </AppText>
            <TextInput
              style={styles.serverInput}
              value={serverInput}
              onChangeText={setServerInput}
              placeholder="https://taxitest1.appvault.pro"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            <Button onPress={handleSave} variant="secondary" fullWidth>
              Сохранить и подключиться
            </Button>
          </View>
        )}

        <AppText variant="caption" tone="muted" style={styles.versionText}>
          v{appVersion}
        </AppText>
      </View>
    </Screen>
  );
}

const createStyles = (t: Theme) =>
  StyleSheet.create({
    content: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: spacing.xxxl,
      gap: spacing.sm,
    },
    iconWell: {
      width: 96,
      height: 96,
      borderRadius: 48,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.colors.surfaceSunken,
      marginBottom: spacing.lg,
    },
    title: { marginTop: spacing.xs },
    subtitle: { marginBottom: spacing.lg },
    retryButton: { minWidth: 220 },
    logout: { marginTop: spacing.xs },
    settingsSection: {
      width: '100%',
      marginTop: spacing.md,
      gap: spacing.sm,
    },
    serverInput: {
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: radius.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      fontSize: text.body.fontSize,
      color: t.colors.textPrimary,
      backgroundColor: t.colors.surface,
    },
    versionText: {
      position: 'absolute',
      bottom: spacing.xl,
    },
  });
