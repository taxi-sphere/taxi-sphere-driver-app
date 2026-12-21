/**
 * @file: src/components/ServiceConnectWatcher.test.ts
 * @description:
 *   Unit-тесты логики обработки deep-link смены службы в `ServiceConnectWatcher`:
 *   - неавторизованный водитель: мгновенное подключение;
 *   - авторизован на том же сервере: короткое уведомление без выхода;
 *   - авторизован на другом сервере: confirm с чистым logout при согласии и
 *     сохранением текущей службы при отмене.
 * @dependencies: vitest, ./ServiceConnectWatcher
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-linking', () => ({
  getInitialURL: vi.fn().mockResolvedValue(null),
  addEventListener: vi.fn(() => ({ remove: vi.fn() })),
}));

vi.mock('expo-router', () => ({
  router: { replace: vi.fn() },
}));

vi.mock('@/lib/constants', () => ({
  getApiUrl: vi.fn(() => 'https://current.example.com'),
  resetSocketUrlCache: vi.fn(),
}));

vi.mock('@/lib/query-client', () => ({
  queryClient: { clear: vi.fn() },
}));

vi.mock('@/services/socket.service', () => ({
  socketService: { disconnect: vi.fn() },
}));

vi.mock('@/stores/auth.store', () => ({
  useAuthStore: Object.assign(vi.fn(), {
    getState: () => ({ isReady: true, isAuthenticated: () => false, logout: vi.fn() }),
    subscribe: vi.fn(() => vi.fn()),
  }),
}));

vi.mock('@/stores/settings.store', () => ({
  useSettingsStore: Object.assign(vi.fn(), {
    getState: () => ({ setService: vi.fn() }),
    persist: {
      hasHydrated: () => true,
      onFinishHydration: vi.fn(() => vi.fn()),
    },
  }),
}));

vi.mock('@/components/ui', () => ({
  useConfirm: () => vi.fn(),
  useNotify: () => vi.fn(),
}));

// eslint-disable-next-line import/first
import {
  normalizeServerUrlForCompare,
  processDriverConnectUrl,
  type ServiceConnectDeps,
} from '@/components/ServiceConnectWatcher';

function makeDeps(overrides: Partial<ServiceConnectDeps> = {}) {
  const order: string[] = [];
  const deps: ServiceConnectDeps = {
    lastHandledRef: { current: null },
    now: () => 10_000,
    isAuthenticated: () => false,
    getCurrentServerUrl: () => 'https://current.example.com',
    setService: vi.fn(() => {
      order.push('setService');
    }),
    resetSocketUrlCache: vi.fn(() => {
      order.push('resetSocketUrlCache');
    }),
    disconnectSocket: vi.fn(() => {
      order.push('disconnectSocket');
    }),
    logout: vi.fn(async () => {
      order.push('logout');
    }),
    clearQueryCache: vi.fn(() => {
      order.push('clearQueryCache');
    }),
    redirectToLogin: vi.fn(() => {
      order.push('redirectToLogin');
    }),
    confirm: vi.fn(async () => true),
    notify: vi.fn(async () => {}),
    ...overrides,
  };
  return { deps, order };
}

describe('normalizeServerUrlForCompare', () => {
  it('нормализует регистр хоста, стандартный порт и завершающие слеши', () => {
    expect(normalizeServerUrlForCompare('HTTPS://Example.COM:443///')).toBe(
      'https://example.com',
    );
    expect(normalizeServerUrlForCompare('https://example.com')).toBe(
      'https://example.com',
    );
    expect(normalizeServerUrlForCompare('   ')).toBe('');
  });
});

describe('processDriverConnectUrl', () => {
  it('для неавторизованного водителя сразу сохраняет службу и уведомляет', async () => {
    const { deps } = makeDeps({ isAuthenticated: () => false });
    const url =
      'taxisphere-driver://connect?server=https%3A%2F%2Fnew.example.org&name=%D0%A1%D0%B5%D0%B2%D0%B5%D1%80&city=%D0%A2%D0%BE%D0%BC%D1%81%D0%BA';

    const outcome = await processDriverConnectUrl(url, deps);

    expect(outcome).toBe('connected');
    expect(deps.setService).toHaveBeenCalledWith({
      serverUrl: 'https://new.example.org',
      serviceName: 'Север',
      serviceCity: 'Томск',
    });
    expect(deps.resetSocketUrlCache).toHaveBeenCalledOnce();
    expect(deps.notify).toHaveBeenCalledWith(
      'Служба подключена',
      'Подключена служба Север · Томск',
    );
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.logout).not.toHaveBeenCalled();
    expect(deps.disconnectSocket).not.toHaveBeenCalled();
  });

  it('для авторизованного водителя на том же сервере только уведомляет без выхода', async () => {
    const { deps } = makeDeps({
      isAuthenticated: () => true,
      getCurrentServerUrl: () => 'https://current.example.com/',
    });
    const url =
      'taxisphere-driver://connect?server=https%3A%2F%2FCURRENT.example.com%3A443%2F&name=%D0%A2%D0%B5%D1%81%D1%82';

    const outcome = await processDriverConnectUrl(url, deps);

    expect(outcome).toBe('already_connected');
    expect(deps.notify).toHaveBeenCalledWith('Эта служба уже подключена', 'Тест');
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.logout).not.toHaveBeenCalled();
    expect(deps.disconnectSocket).not.toHaveBeenCalled();
    expect(deps.setService).not.toHaveBeenCalled();
  });

  it('при активной сессии на другом сервере и отмене оставляет текущую службу нетронутой', async () => {
    const { deps } = makeDeps({
      isAuthenticated: () => true,
      getCurrentServerUrl: () => 'https://current.example.com',
      confirm: vi.fn(async () => false),
    });
    const url =
      'taxisphere-driver://connect?server=https%3A%2F%2Fother.example.org&name=%D0%92%D0%BE%D1%81%D1%82%D0%BE%D0%BA';

    const outcome = await processDriverConnectUrl(url, deps);

    expect(outcome).toBe('canceled');
    expect(deps.confirm).toHaveBeenCalledWith({
      title: 'Сменить службу?',
      message: 'Сменить службу на Восток? Текущая сессия будет завершена.',
      confirmLabel: 'Сменить',
      cancelLabel: 'Отмена',
      variant: 'danger',
    });
    expect(deps.disconnectSocket).not.toHaveBeenCalled();
    expect(deps.logout).not.toHaveBeenCalled();
    expect(deps.clearQueryCache).not.toHaveBeenCalled();
    expect(deps.setService).not.toHaveBeenCalled();
    expect(deps.redirectToLogin).not.toHaveBeenCalled();
  });

  it('при активной сессии на другом сервере и подтверждении делает чистый logout и переводит на вход', async () => {
    const { deps, order } = makeDeps({
      isAuthenticated: () => true,
      getCurrentServerUrl: () => 'https://current.example.com',
      confirm: vi.fn(async () => true),
    });
    const url =
      'taxisphere-driver://connect?server=https%3A%2F%2Fother.example.org';

    const outcome = await processDriverConnectUrl(url, deps);

    expect(outcome).toBe('switched');
    expect(deps.confirm).toHaveBeenCalledWith({
      title: 'Сменить службу?',
      message: 'Сменить службу на other.example.org? Текущая сессия будет завершена.',
      confirmLabel: 'Сменить',
      cancelLabel: 'Отмена',
      variant: 'danger',
    });
    expect(deps.setService).toHaveBeenCalledWith({
      serverUrl: 'https://other.example.org',
      serviceName: null,
      serviceCity: null,
    });
    expect(order).toEqual([
      'disconnectSocket',
      'logout',
      'clearQueryCache',
      'setService',
      'resetSocketUrlCache',
      'redirectToLogin',
    ]);
  });

  it('игнорирует невалидный URL и дедуплицирует повтор в окне 2 секунд', async () => {
    let time = 1_000;
    const { deps } = makeDeps({
      now: () => time,
      isAuthenticated: () => false,
    });

    expect(await processDriverConnectUrl('https://not-a-deep-link.example', deps)).toBe(
      'ignored',
    );

    const url = 'taxisphere-driver://connect?server=https%3A%2F%2Fnew.example.org';
    expect(await processDriverConnectUrl(url, deps)).toBe('connected');
    time = 2_500;
    expect(await processDriverConnectUrl(url, deps)).toBe('deduped');
    time = 3_500;
    expect(await processDriverConnectUrl(url, deps)).toBe('connected');
    expect(deps.setService).toHaveBeenCalledTimes(2);
  });
});
