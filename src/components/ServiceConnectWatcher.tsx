/**
 * @file: src/components/ServiceConnectWatcher.tsx
 * @description:
 *   Перехват deep-link автоподключения службы:
 *   `taxisphere-driver://connect?server=https://...&name=...&city=...`
 *   (также поддерживается существующая схема `taxi-sphere-driver://`).
 *
 *   Если водитель не авторизован — служба подставляется сразу.
 *   Если сессия активна и сервер совпадает — показывается уведомление.
 *   Если сессия активна и сервер отличается — спрашиваем подтверждение,
 *   и только после согласия делаем чистый logout (сокет + токены + кэш),
 *   переключаем службу и переводим на экран входа.
 *
 *   Живёт внутри `AppProviders`, как `OrderCanceledWatcher`, чтобы иметь
 *   доступ к диалогам `useConfirm` и `useNotify`.
 * @dependencies: expo-linking, expo-router, @/lib/service-discovery,
 *                @/lib/constants, @/lib/query-client, @/services/socket.service,
 *                @/stores/auth.store, @/stores/settings.store, @/components/ui
 */

import { useEffect, useRef } from 'react';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { getApiUrl, resetSocketUrlCache } from '@/lib/constants';
import { queryClient } from '@/lib/query-client';
import {
  formatServiceLabel,
  parseDriverConnectUrl,
  type ParsedDriverConnect,
} from '@/lib/service-discovery';
import { socketService } from '@/services/socket.service';
import { useAuthStore } from '@/stores/auth.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useConfirm, useNotify, type ConfirmOptions } from '@/components/ui';

export const DEDUPE_WINDOW_MS = 2_000;

export interface HandledEntry {
  url: string;
  at: number;
}

export type ServiceConnectOutcome =
  | 'ignored'
  | 'deduped'
  | 'connected'
  | 'already_connected'
  | 'canceled'
  | 'switched';

export interface ServiceConnectDeps {
  lastHandledRef: { current: HandledEntry | null };
  now?: () => number;
  isCancelled?: () => boolean;
  isAuthenticated: () => boolean;
  getCurrentServerUrl: () => string;
  setService: (service: ParsedDriverConnect) => void;
  resetSocketUrlCache: () => void;
  disconnectSocket: () => void;
  logout: () => Promise<void>;
  clearQueryCache: () => void;
  redirectToLogin: () => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  notify: (title: string, message?: string) => Promise<void>;
}

/** Привести URL сервера к каноническому виду для сравнения (схема/хост/путь). */
export function normalizeServerUrlForCompare(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host}${cleanPath}`.toLowerCase();
  } catch {
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
}

/**
 * Обработать входящий deep-link подключения службы с учётом активной сессии.
 */
export async function processDriverConnectUrl(
  rawUrl: string | null,
  deps: ServiceConnectDeps,
): Promise<ServiceConnectOutcome> {
  if (deps.isCancelled?.() || !rawUrl) return 'ignored';
  const parsed = parseDriverConnectUrl(rawUrl);
  if (!parsed) return 'ignored';

  const now = deps.now ? deps.now() : Date.now();
  if (
    deps.lastHandledRef.current &&
    deps.lastHandledRef.current.url === rawUrl &&
    now - deps.lastHandledRef.current.at < DEDUPE_WINDOW_MS
  ) {
    return 'deduped';
  }
  deps.lastHandledRef.current = { url: rawUrl, at: now };

  const targetLabel =
    formatServiceLabel(parsed.serviceName, parsed.serviceCity, parsed.serverUrl) ??
    parsed.serverUrl;

  if (!deps.isAuthenticated()) {
    deps.setService(parsed);
    deps.resetSocketUrlCache();
    void deps.notify('Служба подключена', `Подключена служба ${targetLabel}`);
    return 'connected';
  }

  const currentNormalized = normalizeServerUrlForCompare(deps.getCurrentServerUrl());
  const incomingNormalized = normalizeServerUrlForCompare(parsed.serverUrl);
  if (currentNormalized && incomingNormalized === currentNormalized) {
    void deps.notify('Эта служба уже подключена', targetLabel);
    return 'already_connected';
  }

  const confirmed = await deps.confirm({
    title: 'Сменить службу?',
    message: `Сменить службу на ${targetLabel}? Текущая сессия будет завершена.`,
    confirmLabel: 'Сменить',
    cancelLabel: 'Отмена',
    variant: 'danger',
  });
  if (!confirmed || deps.isCancelled?.()) {
    return 'canceled';
  }

  deps.disconnectSocket();
  await deps.logout();
  deps.clearQueryCache();
  deps.setService(parsed);
  deps.resetSocketUrlCache();
  deps.redirectToLogin();
  return 'switched';
}

export function ServiceConnectWatcher() {
  const confirm = useConfirm();
  const notify = useNotify();
  const lastHandledRef = useRef<HandledEntry | null>(null);

  useEffect(() => {
    let cancelled = false;
    const cleanups: (() => void)[] = [];

    const handleUrl = (rawUrl: string | null) => {
      void processDriverConnectUrl(rawUrl, {
        lastHandledRef,
        isCancelled: () => cancelled,
        isAuthenticated: () => useAuthStore.getState().isAuthenticated(),
        getCurrentServerUrl: () => getApiUrl(),
        setService: (service) => useSettingsStore.getState().setService(service),
        resetSocketUrlCache,
        disconnectSocket: () => socketService.disconnect(),
        logout: () => useAuthStore.getState().logout(),
        clearQueryCache: () => queryClient.clear(),
        redirectToLogin: () => router.replace('/(auth)/phone'),
        confirm,
        notify,
      });
    };

    const runWhenReady = (fn: () => void) => {
      let fired = false;
      const tryRun = () => {
        if (cancelled || fired) return;
        if (!useSettingsStore.persist.hasHydrated()) return;
        if (!useAuthStore.getState().isReady) return;
        fired = true;
        fn();
      };

      tryRun();
      if (fired) return;

      if (!useSettingsStore.persist.hasHydrated()) {
        const unsubSettings = useSettingsStore.persist.onFinishHydration(() => {
          unsubSettings();
          tryRun();
        });
        cleanups.push(unsubSettings);
      }

      if (!useAuthStore.getState().isReady) {
        const unsubAuth = useAuthStore.subscribe((state) => {
          if (state.isReady) {
            unsubAuth();
            tryRun();
          }
        });
        cleanups.push(unsubAuth);
      }
    };

    runWhenReady(() => {
      void Linking.getInitialURL()
        .then((initialUrl) => handleUrl(initialUrl))
        .catch(() => {
          // Игнорируем ошибку чтения initial URL, чтобы не мешать запуску.
        });
    });

    const subscription = Linking.addEventListener('url', ({ url }) => {
      runWhenReady(() => handleUrl(url));
    });

    return () => {
      cancelled = true;
      subscription.remove();
      for (const cleanup of cleanups) cleanup();
    };
  }, [confirm, notify]);

  return null;
}
