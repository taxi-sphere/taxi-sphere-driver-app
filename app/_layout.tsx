/**
 * @file: app/_layout.tsx
 * @description:
 *   Корневой layout приложения: провайдеры, splash screen, status bar,
 *   ErrorBoundary для крэшей React-дерева и глобальный JS-обработчик
 *   через ErrorUtils.setGlobalHandler для ошибок вне React.
 *
 *   1.5.57: БЛОКИРОВКИ ЭКРАНА ЗДЕСЬ БОЛЬШЕ НЕТ. С v1.5.5 корень держал
 *   безусловный `useKeepAwake()`, а с 1.5.42 рядом появилась своя,
 *   настраиваемая — `useKeepScreenOn()` в `(main)/_layout`. Пока корневая
 *   держала флаг, переключатель «Не гасить экран» не выключал ничего:
 *   настройка снимала свою блокировку, а вторая оставалась. Осталась одна —
 *   в рабочей части приложения, у настройки. Побочно это значит, что на
 *   экранах входа экран теперь гаснет как обычно; там водитель и не работает.
 *   Пермишн WAKE_LOCK по-прежнему нужен (есть в app.json).
 *
 *   v1.5.17: два добавления в корень.
 *   • `GestureHandlerRootView` — его не было, хотя
 *     `react-native-gesture-handler` стоял в зависимостях. Без него жесты
 *     RNGH молча не срабатывают, и всё в приложении приходилось делать на
 *     `PanResponder`, который считает жест в JS-потоке и заметно отстаёт от
 *     пальца на загруженном экране (например, поверх карты).
 *   • Цвет системного фона и стиль статус-бара следуют теме. Без этого при
 *     переходах между экранами в тёмной теме проступала белая подложка
 *     нативного контейнера.
 *
 * @dependencies: AppProviders, expo-splash-screen, expo-status-bar,
 *                expo-keep-awake, expo-system-ui,
 *                react-native-gesture-handler,
 *                @/services/logger.service, @/components/RootErrorBoundary,
 *                @/lib/theme, @/components/OrderOfferWatcher
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-09-13 (1.5.59 — окно предложения заказа в корне)
 */

import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import { AppProviders } from '@/providers/AppProviders';
import { ScheduledConfirmationWatcher } from '@/components/ScheduledConfirmationWatcher';
import { OrderCanceledWatcher } from '@/components/OrderCanceledWatcher';
import { OrderOfferWatcher } from '@/components/OrderOfferWatcher';
import { ServiceConnectWatcher } from '@/components/ServiceConnectWatcher';
import { useAuthStore } from '@/stores/auth.store';
import { RootErrorBoundary } from '@/components/RootErrorBoundary';
import { AppUpdateNotifier } from '@/components/AppUpdateNotifier';
import { driverLogger } from '@/services/logger.service';
import { useTheme } from '@/lib/theme';

// Не скрывать splash до готовности
SplashScreen.preventAutoHideAsync();

// Инициализация логгера и перехват глобальных JS-ошибок делается один раз
let globalHandlerInstalled = false;
function installGlobalErrorHandler() {
  if (globalHandlerInstalled) return;
  globalHandlerInstalled = true;

  void driverLogger.init();

  // ErrorUtils — RN API, типов нет, но существует в runtime
  const errorUtils = (
    globalThis as unknown as {
      ErrorUtils?: {
        getGlobalHandler?: () => (err: Error, isFatal: boolean) => void;
        setGlobalHandler?: (handler: (err: Error, isFatal: boolean) => void) => void;
      };
    }
  ).ErrorUtils;

  if (errorUtils?.setGlobalHandler) {
    const previous = errorUtils.getGlobalHandler?.();
    errorUtils.setGlobalHandler((err, isFatal) => {
      driverLogger.error(err?.message ?? 'Unknown JS error', {
        stack: err?.stack ?? null,
        screen: 'global',
        action: isFatal ? 'fatal_js_error' : 'js_error',
      });
      void driverLogger.flush();
      previous?.(err, isFatal);
    });
  }

  // Unhandled promise rejections — ловим через polyfill, доступный в RN/Hermes
  const g = globalThis as unknown as {
    onunhandledrejection?: ((event: { reason?: unknown }) => void) | null;
  };
  g.onunhandledrejection = (event) => {
    const reason = event?.reason;
    const message =
      reason instanceof Error ? reason.message : String(reason ?? 'Unknown rejection');
    const stack = reason instanceof Error ? reason.stack : null;
    driverLogger.error(`Unhandled rejection: ${message}`, {
      stack,
      screen: 'global',
      action: 'unhandled_rejection',
    });
  };
}

installGlobalErrorHandler();

export default function RootLayout() {
  const isReady = useAuthStore((s) => s.isReady);
  const theme = useTheme();

  useEffect(() => {
    if (isReady) {
      SplashScreen.hideAsync();
    }
  }, [isReady]);

  // Подложка нативного контейнера. Без неё при переходах между экранами в
  // тёмной теме на мгновение проступает белый фон.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(theme.colors.background);
  }, [theme.colors.background]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <RootErrorBoundary>
        <AppProviders>
          <StatusBar style={theme.isDark ? 'light' : 'dark'} />
          <AppUpdateNotifier />
          {/* Подтверждение предзаказа: сервер спрашивает, водитель отвечает.
              Живёт в корне, потому что спросить надо там, где водитель
              сейчас, — в списке, в поездке или в «Деньгах». */}
          <ScheduledConfirmationWatcher />
          {/* Предложение заказа (1.5.59): сервер держит заказ за водителем
              30 секунд, и окно должно открыться, где бы он ни был. */}
          <OrderOfferWatcher />
          {/* Отмена заказа: водителю говорят, что произошло, вместо того
              чтобы молча убрать заказ с экрана. */}
          <OrderCanceledWatcher />
          {/* Автоподключение службы по deep-link `taxisphere-driver://connect`. */}
          <ServiceConnectWatcher />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: theme.colors.background },
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen name="(auth)" />
            <Stack.Screen name="(main)" />
          </Stack>
        </AppProviders>
      </RootErrorBoundary>
    </GestureHandlerRootView>
  );
}
