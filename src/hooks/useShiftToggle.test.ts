/**
 * @file: src/hooks/useShiftToggle.test.ts
 * @description:
 *   Unit-тесты порядка вызовов и обработки ошибок в `executeShiftToggle`:
 *   - при выходе на линию `setStatus('online')` гарантированно завершается
 *     ДО вызова `setAcceptingOrders(true)`;
 *   - при ошибке `go-online` (например, не привязан автомобиль)
 *     `setAcceptingOrders(true)` не вызывается;
 *   - на заказе меняется только `acceptingOrders`.
 * @dependencies: vitest, ./useShiftToggle
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useDriverStatus', () => ({
  useDriverStatus: vi.fn(),
}));

vi.mock('@/hooks/useAcceptingOrders', () => ({
  useAcceptingOrders: vi.fn(),
}));

// eslint-disable-next-line import/first
import { executeShiftToggle } from '@/hooks/useShiftToggle';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('executeShiftToggle', () => {
  it('при выходе на линию ждёт завершения setStatus("online") ДО setAcceptingOrders(true)', async () => {
    const calls: string[] = [];
    const goOnline = createDeferred<{ status: string }>();

    const setStatus = vi.fn(async (next: string) => {
      calls.push(`setStatus:${next}:start`);
      const res = await goOnline.promise;
      calls.push(`setStatus:${next}:done`);
      return res;
    });
    const setAcceptingOrders = vi.fn(async (next: boolean) => {
      calls.push(`setAcceptingOrders:${next}`);
      return { status: 'online', acceptingOrders: next };
    });

    const togglePromise = executeShiftToggle({
      onOrder: false,
      status: 'offline',
      effectiveStatus: 'offline',
      accepting: false,
      setStatus,
      setAcceptingOrders,
    });

    // Пока go-online не завершился, setAcceptingOrders вызываться не должен.
    await Promise.resolve();
    expect(setStatus).toHaveBeenCalledWith('online');
    expect(setAcceptingOrders).not.toHaveBeenCalled();

    goOnline.resolve({ status: 'online' });
    const outcome = await togglePromise;

    expect(outcome).toBe('updated');
    expect(calls).toEqual([
      'setStatus:online:start',
      'setStatus:online:done',
      'setAcceptingOrders:true',
    ]);
  });

  it('не вызывает setAcceptingOrders(true), если go-online завершился ошибкой (например, нет авто)', async () => {
    const setStatus = vi.fn(async () => {
      throw new Error('К профилю водителя не привязан автомобиль');
    });
    const setAcceptingOrders = vi.fn(async () => ({
      status: 'online',
      acceptingOrders: true,
    }));

    const outcome = await executeShiftToggle({
      onOrder: false,
      status: 'offline',
      effectiveStatus: 'offline',
      accepting: false,
      setStatus,
      setAcceptingOrders,
    });

    expect(outcome).toBe('status_failed');
    expect(setStatus).toHaveBeenCalledOnce();
    expect(setStatus).toHaveBeenCalledWith('online');
    expect(setAcceptingOrders).not.toHaveBeenCalled();
  });

  it('при выходе на линию с уже включённым acceptingOrders меняет только status', async () => {
    const setStatus = vi.fn(async () => ({ status: 'online' }));
    const setAcceptingOrders = vi.fn(async () => ({
      status: 'online',
      acceptingOrders: true,
    }));

    const outcome = await executeShiftToggle({
      onOrder: false,
      status: 'offline',
      effectiveStatus: 'offline',
      accepting: true,
      setStatus,
      setAcceptingOrders,
    });

    expect(outcome).toBe('updated');
    expect(setStatus).toHaveBeenCalledWith('online');
    expect(setAcceptingOrders).not.toHaveBeenCalled();
  });

  it('при status=online и accepting=false включает только acceptingOrders(true)', async () => {
    const setStatus = vi.fn(async () => ({ status: 'online' }));
    const setAcceptingOrders = vi.fn(async () => ({
      status: 'online',
      acceptingOrders: true,
    }));

    const outcome = await executeShiftToggle({
      onOrder: false,
      status: 'online',
      effectiveStatus: 'busy',
      accepting: false,
      setStatus,
      setAcceptingOrders,
    });

    expect(outcome).toBe('updated');
    expect(setStatus).not.toHaveBeenCalled();
    expect(setAcceptingOrders).toHaveBeenCalledWith(true);
  });

  it('при переходе в "занят" ждёт setStatus("busy") и не трогает acceptingOrders при ошибке', async () => {
    const calls: string[] = [];
    const setStatusOk = vi.fn(async (next: string) => {
      calls.push(`setStatus:${next}`);
      return { status: next };
    });
    const setAcceptingOk = vi.fn(async (next: boolean) => {
      calls.push(`setAcceptingOrders:${next}`);
      return { status: 'busy', acceptingOrders: next };
    });

    const okOutcome = await executeShiftToggle({
      onOrder: false,
      status: 'online',
      effectiveStatus: 'online',
      accepting: true,
      setStatus: setStatusOk,
      setAcceptingOrders: setAcceptingOk,
    });
    expect(okOutcome).toBe('updated');
    expect(calls).toEqual(['setStatus:busy', 'setAcceptingOrders:false']);

    const setStatusFail = vi.fn(async () => {
      throw new Error('Нет связи');
    });
    const setAcceptingNever = vi.fn(async () => ({
      status: 'busy',
      acceptingOrders: false,
    }));
    const failOutcome = await executeShiftToggle({
      onOrder: false,
      status: 'online',
      effectiveStatus: 'online',
      accepting: true,
      setStatus: setStatusFail,
      setAcceptingOrders: setAcceptingNever,
    });
    expect(failOutcome).toBe('status_failed');
    expect(setAcceptingNever).not.toHaveBeenCalled();
  });

  it('на заказе меняет только acceptingOrders и не вызывает setStatus', async () => {
    const setStatus = vi.fn(async () => ({ status: 'online' }));
    const setAcceptingOrders = vi.fn(async () => ({
      status: 'on_order',
      acceptingOrders: false,
    }));

    const outcome = await executeShiftToggle({
      onOrder: true,
      status: 'on_order',
      effectiveStatus: 'on_order',
      accepting: true,
      setStatus,
      setAcceptingOrders,
    });

    expect(outcome).toBe('updated');
    expect(setStatus).not.toHaveBeenCalled();
    expect(setAcceptingOrders).toHaveBeenCalledWith(false);
  });

  it('возвращает accepting_failed при ошибке setAcceptingOrders без необработанного отклонения', async () => {
    const setStatus = vi.fn(async () => ({ status: 'online' }));
    const setAcceptingOrders = vi.fn(async () => {
      throw new Error('Ошибка сети');
    });

    const outcome = await executeShiftToggle({
      onOrder: false,
      status: 'offline',
      effectiveStatus: 'offline',
      accepting: false,
      setStatus,
      setAcceptingOrders,
    });

    expect(outcome).toBe('accepting_failed');
    expect(setStatus).toHaveBeenCalledWith('online');
    expect(setAcceptingOrders).toHaveBeenCalledWith(true);
  });
});
