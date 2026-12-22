/**
 * @file: app/(main)/settings/server.tsx
 * @description:
 *   Сервер и обновления: адрес сервера, проверка обновлений, beta-канал.
 *
 *   Адрес сервера — настройка для наладки, а не для водителя, поэтому она
 *   спрятана в раздел и снабжена предупреждением: неверный адрес отрезает
 *   приложение от службы целиком.
 *
 * @dependencies:
 *   - @/hooks/useAppUpdate
 *   - @/stores/update-request.store
 *   - @/components/settings
 * @created: 2026-09-10 (1.5.53)
 */

import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { useSettingsStore } from '@/stores/settings.store';
import { useAppUpdate } from '@/hooks/useAppUpdate';
import { useUpdateRequestStore } from '@/stores/update-request.store';
import { resetSocketUrlCache } from '@/lib/constants';
import {
  formatServiceLabel,
  resolveManualServerInput,
} from '@/lib/service-discovery';
import { usableChangelog } from '@/lib/utils';
import { icon as iconTokens, useTheme, useThemedStyles } from '@/lib/theme';
import {
  AppText,
  Button,
  Divider,
  Screen,
  useConfirm,
  useNotify,
} from '@/components/ui';
import { ServicePickerModal } from '@/components/ServicePickerModal';
import {
  InfoRow,
  Section,
  SectionHint,
  SettingSwitch,
  createSettingsStyles,
} from '@/components/settings';

export default function ServerSettingsScreen() {
  const { colors } = useTheme();
  const styles = useThemedStyles(createSettingsStyles);
  const confirm = useConfirm();
  const notify = useNotify();

  const {
    serverUrl,
    serviceName,
    serviceCity,
    setServerUrl,
    betaChannel,
    setBetaChannel,
  } = useSettingsStore();
  const { channel, latest, hasUpdate, checking, refresh } = useAppUpdate();
  const requestUpdate = useUpdateRequestStore((st) => st.request);

  const [serverInput, setServerInput] = useState(serverUrl);
  const [pickerVisible, setPickerVisible] = useState(false);

  useEffect(() => {
    setServerInput(serverUrl);
  }, [serverUrl]);

  const serviceLabel =
    formatServiceLabel(serviceName, serviceCity, serverUrl) ?? 'Автоопределение';

  const handleSaveServer = () => {
    const trimmed = serverInput.trim();
    if (!trimmed) {
      setServerUrl('');
      resetSocketUrlCache();
      void notify('Сохранено', 'Используется автоопределение');
      return;
    }

    const resolved = resolveManualServerInput(trimmed);
    if (!resolved.ok) {
      void notify('Проверьте адрес', resolved.error);
      return;
    }

    setServerUrl(resolved.url);
    resetSocketUrlCache();
    setServerInput(resolved.url);
    void notify('Сохранено', `Сервер: ${resolved.url}`);
  };

  const handleBetaToggle = async (next: boolean) => {
    if (next) {
      // Явное согласие: бета может быть нестабильной, и водитель должен
      // понимать, на что соглашается.
      const ok = await confirm({
        title: 'Включить beta-канал?',
        message:
          'Beta-версии могут содержать нестабильные функции и баги. ' +
          'Обычно они выпускаются на несколько дней раньше основных релизов ' +
          'для проверки. Если что-то сломается — выключите этот переключатель ' +
          'и переустановите основную (production) версию через админку.',
        confirmLabel: 'Включить',
        variant: 'danger',
      });
      if (ok) {
        setBetaChannel(true);
        void refresh();
      }
    } else {
      setBetaChannel(false);
      void refresh();
    }
  };

  const handleCheckNow = async () => {
    await refresh();
    if (hasUpdate && latest) {
      const currentVersion = Constants.expoConfig?.version ?? '—';
      const sizeMb = latest.apkSizeBytes
        ? Math.round(latest.apkSizeBytes / 1024 / 1024)
        : null;
      const parts = [
        `Текущая версия: ${currentVersion}`,
        `Новая версия: ${latest.latestVersion}`,
        sizeMb ? `Размер: ~${sizeMb} МБ` : null,
        // Ссылку на GitHub вместо описания водителю не показываем — см.
        // usableChangelog.
        usableChangelog(latest.changelog)
          ? `\nЧто нового:\n${usableChangelog(latest.changelog)}`
          : null,
      ].filter(Boolean);
      const ok = await confirm({
        title: 'Доступно обновление',
        message: parts.join('\n'),
        confirmLabel: 'Обновить',
      });
      if (ok) {
        // Скачивание ведёт AppUpdateNotifier — он смонтирован в корневом
        // layout и показывает модалку с прогрессом.
        requestUpdate(latest);
      }
    } else {
      await notify('Обновлений нет', 'У вас последняя версия.');
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ headerShown: true, headerTitle: 'Сервер и обновления' }} />

      <ScrollView contentContainerStyle={styles.content}>
        <Section title="Обновления">
          <InfoRow label="Версия" value={Constants.expoConfig?.version ?? '?'} />
          <Divider />
          <InfoRow label="Канал" value={channel === 'beta' ? 'Beta' : 'Основной'} />
          <Divider />
          <Pressable
            style={styles.row}
            onPress={() => void handleCheckNow()}
            disabled={checking}
            accessibilityRole="button"
            accessibilityLabel="Проверить обновления"
          >
            <AppText variant="body" tone="brand">
              {checking ? 'Проверяю…' : 'Проверить обновления'}
            </AppText>
            {checking ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Ionicons name="refresh" size={iconTokens.md} color={colors.primary} />
            )}
          </Pressable>
          <Divider />
          <SettingSwitch
            label="Beta-канал"
            hint="Предварительные версии раньше остальных. Могут быть нестабильны."
            value={betaChannel}
            onValueChange={(next) => void handleBetaToggle(next)}
          />
        </Section>

        <Section title="Служба такси">
          <InfoRow label="Текущая" value={serviceLabel} />
          <Divider />
          <View style={styles.serverBlock}>
            <Button
              onPress={() => setPickerVisible(true)}
              variant="outline"
              icon="business-outline"
              fullWidth
            >
              Сменить службу
            </Button>
          </View>
        </Section>

        <Section title="Адрес сервера">
          <View style={styles.serverBlock}>
            <TextInput
              style={styles.input}
              value={serverInput}
              onChangeText={setServerInput}
              placeholder="Код (123456) или адрес сервера"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              accessibilityLabel="Адрес сервера"
            />
            <Button onPress={handleSaveServer} variant="secondary" fullWidth>
              Сохранить
            </Button>
          </View>
          <SectionHint>
            Меняйте только по указанию службы: с неверным адресом приложение
            перестанет получать заказы. Пустое поле — адрес определяется сам.
          </SectionHint>
        </Section>
      </ScrollView>

      <ServicePickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        onSelected={({ serverUrl: nextUrl, serviceName: nextName, serviceCity: nextCity }) => {
          const label = formatServiceLabel(nextName, nextCity, nextUrl) ?? nextUrl;
          void notify('Служба обновлена', label);
        }}
      />
    </Screen>
  );
}
