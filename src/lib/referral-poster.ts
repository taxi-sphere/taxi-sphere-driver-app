/**
 * @file: src/lib/referral-poster.ts
 * @description:
 *   Платформенные действия для реферального экрана без лишних зависимостей:
 *   - копирование кода / ссылки (web clipboard или системное Share-меню);
 *   - сохранение/открытие SVG-таблички A6 (web Blob download,
 *     Android `expo-file-system/legacy` + `expo-intent-launcher`,
 *     iOS `expo-file-system/legacy` + `Share.share`).
 * @dependencies: react-native, expo-file-system/legacy, expo-intent-launcher, ./referral
 */

import { Platform, Share } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { sanitizeFileNameSegment } from './referral';

export type CopyResult = 'copied' | 'shared' | 'unavailable';

export type PosterActionResult =
  | { ok: true; mode: 'downloaded' | 'opened' | 'shared' }
  | { ok: false; message: string };

/**
 * Копирует текст в буфер на web. На native (без `expo-clipboard`) открывает
 * системное меню «Поделиться», где доступна кнопка «Копировать».
 */
export async function copyReferralText(value: string): Promise<CopyResult> {
  const text = value.trim();
  if (!text) return 'unavailable';

  if (Platform.OS === 'web') {
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (clipboard && typeof clipboard.writeText === 'function') {
        await clipboard.writeText(text);
        return 'copied';
      }
    } catch {
      // Переходим к Share fallback
    }
  }

  try {
    await Share.share({ message: text });
    return 'shared';
  } catch {
    return 'unavailable';
  }
}

/**
 * Сохраняет SVG-табличку и открывает системный просмотр/печать или скачивание.
 * Не падает, если на устройстве нет просмотрщика SVG — возвращает понятный текст.
 */
export async function saveOrShareReferralPoster(
  svg: string,
  code: string,
): Promise<PosterActionResult> {
  const fileName = `referral-${sanitizeFileNameSegment(code)}.svg`;

  if (Platform.OS === 'web') {
    try {
      const doc = (globalThis as { document?: Document }).document;
      if (!doc || typeof URL === 'undefined' || typeof Blob === 'undefined') {
        return { ok: false, message: 'Сохранение файла недоступно в этом браузере.' };
      }
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = doc.createElement('a');
      link.href = url;
      link.download = fileName;
      doc.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { ok: true, mode: 'downloaded' };
    } catch {
      return { ok: false, message: 'Не удалось сохранить SVG-табличку.' };
    }
  }

  try {
    if (!FileSystem.cacheDirectory) {
      return { ok: false, message: 'Хранилище приложения недоступно.' };
    }

    const fileUri = `${FileSystem.cacheDirectory}${fileName}`;
    await FileSystem.writeAsStringAsync(fileUri, svg, {
      encoding: FileSystem.EncodingType.UTF8,
    });

    if (Platform.OS === 'android') {
      const contentUri = await FileSystem.getContentUriAsync(fileUri);
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: contentUri,
        type: 'image/svg+xml',
        flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
      });
      return { ok: true, mode: 'opened' };
    }

    await Share.share({
      title: 'QR-табличка в салон',
      url: fileUri,
    });
    return { ok: true, mode: 'shared' };
  } catch {
    return {
      ok: false,
      message:
        'Не удалось открыть файл в другом приложении. Покажите QR-код с экрана или сохраните табличку через веб-версию.',
    };
  }
}
