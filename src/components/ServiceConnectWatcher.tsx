/**
 * @file: src/components/ServiceConnectWatcher.tsx
 * @description:
 *   Перехват deep-link автоподключения службы:
 *   `taxisphere-driver://connect?server=https://...&name=...&city=...`
 *   (также поддерживается существующая схема `taxi-sphere-driver://`).
 *
 *   Живёт внутри `AppProviders`, как `OrderCanceledWatcher`, чтобы иметь
 *   доступ к диалогу уведомлений `useNotify`.
 * @dependencies: expo-linking, @/lib/service-discovery, @/lib/constants,
 *                @/stores/settings.store, @/components/ui
 */

import { useEffect, useRef } from 'react';
import * as Linking from 'expo-linking';
import { resetSocketUrlCache } from '@/lib/constants';
import { formatServiceLabel, parseDriverConnectUrl } from '@/lib/service-discovery';
import { useSettingsStore } from '@/stores/settings.store';
import { useNotify } from '@/components/ui';

const DEDUPE_WINDOW_MS = 2_000;

interface HandledEntry {
  url: string;
  at: number;
}

export function ServiceConnectWatcher() {
  const notify = useNotify();
  const lastHandledRef = useRef<HandledEntry | null>(null);

  useEffect(() => {
    let cancelled = false;
    const cleanups: (() => void)[] = [];

    const handleUrl = (rawUrl: string | null) => {
      if (cancelled || !rawUrl) return;
      const parsed = parseDriverConnectUrl(rawUrl);
      if (!parsed) return;

      const now = Date.now();
      if (
        lastHandledRef.current &&
        lastHandledRef.current.url === rawUrl &&
        now - lastHandledRef.current.at < DEDUPE_WINDOW_MS
      ) {
        return;
      }
      lastHandledRef.current = { url: rawUrl, at: now };

      useSettingsStore.getState().setService(parsed);
      resetSocketUrlCache();

      const label =
        formatServiceLabel(parsed.serviceName, parsed.serviceCity, parsed.serverUrl) ??
        parsed.serverUrl;
      void notify('Служба подключена', `Подключена служба ${label}`);
    };

    const runAfterHydration = (fn: () => void) => {
      if (useSettingsStore.persist.hasHydrated()) {
        fn();
        return;
      }
      const unsub = useSettingsStore.persist.onFinishHydration(() => {
        unsub();
        if (!cancelled) fn();
      });
      cleanups.push(unsub);
    };

    runAfterHydration(() => {
      void Linking.getInitialURL()
        .then((initialUrl) => handleUrl(initialUrl))
        .catch(() => {
          // Игнорируем ошибку чтения initial URL, чтобы не мешать запуску.
        });
    });

    const subscription = Linking.addEventListener('url', ({ url }) => {
      runAfterHydration(() => handleUrl(url));
    });

    return () => {
      cancelled = true;
      subscription.remove();
      for (const cleanup of cleanups) cleanup();
    };
  }, [notify]);

  return null;
}
