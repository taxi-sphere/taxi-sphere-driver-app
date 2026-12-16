/**
 * @file: src/components/order/OrderChatModal.tsx
 * @description:
 *   Модальная шторка встроенного чата водителя с пассажиром по активному заказу.
 *   Поддерживает подгрузку ранних сообщений (`beforeId`), быстрые фразы в 1 тап,
 *   оптимистичную отправку, тёмную и светлую темы, работу с клавиатурой.
 * @dependencies: react-native, @expo/vector-icons, react-native-safe-area-context,
 *                @/hooks/useKeyboardHeight, @/lib/haptics, @/lib/theme,
 *                @/components/ui, @/types/order-chat
 * @created: 2026-12-16 (HQ-017B)
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeyboardHeight } from '@/hooks/useKeyboardHeight';
import { ORDER_CHAT_MAX_LENGTH } from '@/schemas/order-chat.schema';
import { haptics } from '@/lib/haptics';
import { formatTime } from '@/lib/utils';
import {
  icon as iconTokens,
  radius,
  spacing,
  text,
  touch,
  useTheme,
  useThemedStyles,
  type Theme,
} from '@/lib/theme';
import { AppText, Button } from '@/components/ui';
import type { OrderChatMessageDto } from '@/types/order-chat';

export const DRIVER_QUICK_REPLIES = [
  'Подъезжаю',
  'Ожидаю на месте',
  'Какой подъезд?',
  'Выходите, пожалуйста',
] as const;

export interface OrderChatModalProps {
  visible: boolean;
  orderNumber?: number | null;
  clientName?: string | null;
  messages: OrderChatMessageDto[];
  optimisticIds?: Record<string, string>;
  hasMore: boolean;
  isLoading: boolean;
  isLoadingOlder: boolean;
  sending: boolean;
  error: string | null;
  sendError: string | null;
  onClose: () => void;
  onLoadOlder: () => Promise<void>;
  onRetry: () => Promise<void>;
  onSend: (text: string) => Promise<boolean>;
}

export function OrderChatModal({
  visible,
  orderNumber,
  clientName,
  messages,
  optimisticIds = {},
  hasMore,
  isLoading,
  isLoadingOlder,
  sending,
  error,
  sendError,
  onClose,
  onLoadOlder,
  onRetry,
  onSend,
}: OrderChatModalProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();

  const [draft, setDraft] = useState('');
  const listRef = useRef<FlatList<OrderChatMessageDto> | null>(null);
  const prevVisibleRef = useRef(false);
  const prevLastMessageIdRef = useRef<string | null>(null);

  const lastMessageId = messages[messages.length - 1]?.id ?? null;

  useEffect(() => {
    const justOpened = visible && !prevVisibleRef.current;
    const newestChanged = visible && lastMessageId !== prevLastMessageIdRef.current;
    prevVisibleRef.current = visible;
    prevLastMessageIdRef.current = lastMessageId;

    if ((justOpened || newestChanged) && messages.length > 0) {
      const timer = setTimeout(() => {
        listRef.current?.scrollToEnd({ animated: !justOpened });
      }, 60);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [visible, lastMessageId, messages.length]);

  const handleSend = useCallback(
    async (customText?: string) => {
      const raw = customText ?? draft;
      const value = raw.trim();
      if (!value || sending) return;

      haptics.tap();
      if (!customText) {
        setDraft('');
      }

      const ok = await onSend(value);
      if (!ok && !customText) {
        setDraft(value);
      }
    },
    [draft, sending, onSend],
  );

  const canSend = draft.trim().length > 0 && !sending;
  const androidKeyboardPad = Platform.OS === 'android' ? keyboardHeight : 0;
  const bottomInsetPad = keyboardHeight > 0 ? spacing.sm : Math.max(insets.bottom, spacing.md);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.backdrop, { paddingBottom: androidKeyboardPad }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Закрыть чат"
          />

          <View
            testID="order-chat-sheet"
            style={[
              styles.sheet,
              { paddingBottom: bottomInsetPad },
            ]}
          >
            {/* Шапка */}
            <View style={styles.header}>
              <View style={styles.headerMeta}>
                <AppText variant="heading" numberOfLines={1}>
                  {clientName ? `Чат · ${clientName}` : 'Чат с пассажиром'}
                </AppText>
                {orderNumber != null ? (
                  <AppText variant="caption" tone="muted">
                    Заказ № {orderNumber}
                  </AppText>
                ) : null}
              </View>

              <Pressable
                testID="order-chat-close"
                onPress={onClose}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Закрыть чат"
                style={({ pressed }) => [
                  styles.closeButton,
                  { opacity: pressed ? 0.75 : 1 },
                ]}
              >
                <Ionicons name="close" size={iconTokens.md} color={colors.textPrimary} />
              </Pressable>
            </View>

            {/* Лента сообщений */}
            {isLoading && messages.length === 0 ? (
              <View style={styles.centered}>
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            ) : error && messages.length === 0 ? (
              <View style={styles.centered}>
                <AppText variant="bodyStrong" center>
                  Не удалось загрузить чат
                </AppText>
                <AppText variant="caption" tone="muted" center>
                  {error}
                </AppText>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => void onRetry()}
                  style={styles.retryBtn}
                >
                  Повторить
                </Button>
              </View>
            ) : (
              <FlatList
                ref={listRef}
                data={messages}
                keyExtractor={(item) => item.id}
                style={styles.list}
                contentContainerStyle={[
                  styles.listContent,
                  messages.length === 0 && styles.listContentEmpty,
                ]}
                keyboardShouldPersistTaps="handled"
                maintainVisibleContentPosition={
                  Platform.OS !== 'web' ? { minIndexForVisible: 0 } : undefined
                }
                ListHeaderComponent={
                  hasMore ? (
                    <View style={styles.loadOlderWrap}>
                      <Pressable
                        testID="order-chat-load-older"
                        onPress={() => void onLoadOlder()}
                        disabled={isLoadingOlder}
                        hitSlop={6}
                        accessibilityRole="button"
                        accessibilityLabel="Загрузить ранние сообщения"
                        style={({ pressed }) => [
                          styles.loadOlderBtn,
                          { opacity: pressed || isLoadingOlder ? 0.7 : 1 },
                        ]}
                      >
                        {isLoadingOlder ? (
                          <ActivityIndicator size="small" color={colors.primary} />
                        ) : (
                          <AppText variant="caption" weight="700" tone="secondary">
                            Загрузить ранние
                          </AppText>
                        )}
                      </Pressable>
                    </View>
                  ) : null
                }
                ListEmptyComponent={
                  <View style={styles.centered}>
                    <Ionicons
                      name="chatbubbles-outline"
                      size={iconTokens.xl}
                      color={colors.textMuted}
                    />
                    <AppText variant="bodyStrong" center>
                      Сообщений пока нет
                    </AppText>
                    <AppText variant="caption" tone="muted" center>
                      Выберите фразу ниже или напишите пассажиру
                    </AppText>
                  </View>
                }
                renderItem={({ item }) => (
                  <OrderMessageRow
                    message={item}
                    isPending={Boolean(optimisticIds[item.id])}
                  />
                )}
              />
            )}

            {/* Быстрые фразы водителя */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={styles.quickScroll}
              contentContainerStyle={styles.quickRow}
            >
              {DRIVER_QUICK_REPLIES.map((phrase) => (
                <Pressable
                  key={phrase}
                  onPress={() => void handleSend(phrase)}
                  disabled={sending}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel={`Быстрая фраза: ${phrase}`}
                  style={({ pressed }) => [
                    styles.quickChip,
                    { opacity: pressed || sending ? 0.7 : 1 },
                  ]}
                >
                  <AppText variant="caption" weight="600" tone="primary">
                    {phrase}
                  </AppText>
                </Pressable>
              ))}
            </ScrollView>

            {sendError ? (
              <AppText variant="caption" tone="danger" style={styles.sendError}>
                {sendError}
              </AppText>
            ) : null}

            {/* Поле ввода */}
            <View style={styles.composer}>
              <TextInput
                testID="order-chat-input"
                style={[
                  styles.input,
                  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as never) : null,
                ]}
                value={draft}
                onChangeText={setDraft}
                placeholder="Сообщение пассажиру"
                placeholderTextColor={colors.textMuted}
                multiline
                maxLength={ORDER_CHAT_MAX_LENGTH}
                accessibilityLabel="Сообщение пассажиру"
                onKeyPress={
                  Platform.OS === 'web'
                    ? (e) => {
                        const nativeEvent = e.nativeEvent as {
                          key?: string;
                          shiftKey?: boolean;
                        };
                        if (nativeEvent.key === 'Enter' && !nativeEvent.shiftKey) {
                          e.preventDefault?.();
                          void handleSend();
                        }
                      }
                    : undefined
                }
              />
              <Pressable
                testID="order-chat-send"
                onPress={() => void handleSend()}
                disabled={!canSend}
                accessibilityRole="button"
                accessibilityLabel="Отправить сообщение"
                accessibilityState={{ disabled: !canSend }}
                style={({ pressed }) => [
                  styles.sendButton,
                  {
                    backgroundColor: canSend ? colors.primary : colors.surfaceSunken,
                    opacity: pressed && canSend ? 0.82 : 1,
                  },
                ]}
              >
                {sending ? (
                  <ActivityIndicator size="small" color={colors.textInverse} />
                ) : (
                  <Ionicons
                    name="send"
                    size={iconTokens.md}
                    color={canSend ? colors.textInverse : colors.textMuted}
                  />
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function OrderMessageRow({
  message,
  isPending,
}: {
  message: OrderChatMessageDto;
  isPending: boolean;
}) {
  const styles = useThemedStyles(createStyles);

  if (message.senderRole === 'system') {
    return (
      <View style={styles.systemRow}>
        <AppText variant="caption" tone="muted" center>
          {message.text} · {formatTime(message.createdAt)}
        </AppText>
      </View>
    );
  }

  const isMine = message.senderRole === 'driver';
  const isDispatcher = message.senderRole === 'dispatcher';

  return (
    <View style={[styles.bubbleRow, isMine ? styles.rowMine : styles.rowTheirs]}>
      <View
        style={[
          styles.bubble,
          isMine
            ? styles.bubbleMine
            : isDispatcher
              ? styles.bubbleDispatcher
              : styles.bubbleTheirs,
          isPending && styles.bubblePending,
        ]}
      >
        {isDispatcher ? (
          <AppText variant="caption" tone="info" weight="700" style={styles.authorLabel}>
            Диспетчер
          </AppText>
        ) : null}
        <AppText variant="body" style={isMine ? styles.textMine : undefined}>
          {message.text}
        </AppText>
        <AppText
          variant="caption"
          tone={isMine ? undefined : 'muted'}
          style={[styles.time, isMine ? styles.timeMine : undefined]}
        >
          {isPending ? 'Отправка…' : formatTime(message.createdAt)}
        </AppText>
      </View>
    </View>
  );
}

const createStyles = (t: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    backdrop: {
      flex: 1,
      backgroundColor: t.colors.scrim,
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: t.colors.surfaceElevated,
      borderTopLeftRadius: radius.xxl,
      borderTopRightRadius: radius.xxl,
      borderTopWidth: 1,
      borderColor: t.colors.border,
      height: '78%',
      maxHeight: 680,
      paddingTop: spacing.md,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.colors.border,
      gap: spacing.md,
    },
    headerMeta: { flex: 1, gap: 2 },
    closeButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.colors.surfaceSunken,
    },

    centered: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.xl,
      gap: spacing.xs,
    },
    retryBtn: { marginTop: spacing.sm },

    list: { flex: 1 },
    listContent: {
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      gap: spacing.sm,
    },
    listContentEmpty: { flexGrow: 1 },
    loadOlderWrap: {
      alignItems: 'center',
      marginBottom: spacing.xs,
    },
    loadOlderBtn: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs + 2,
      borderRadius: radius.pill,
      backgroundColor: t.colors.surfaceSunken,
      borderWidth: 1,
      borderColor: t.colors.border,
      minHeight: 32,
      justifyContent: 'center',
    },

    systemRow: {
      paddingVertical: spacing.xs,
      paddingHorizontal: spacing.md,
      alignItems: 'center',
    },
    bubbleRow: { flexDirection: 'row' },
    rowMine: { justifyContent: 'flex-end' },
    rowTheirs: { justifyContent: 'flex-start' },
    bubble: {
      maxWidth: '82%',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.lg,
      gap: 2,
    },
    bubbleMine: { backgroundColor: t.colors.primary },
    bubbleTheirs: { backgroundColor: t.colors.surfaceSunken },
    bubbleDispatcher: {
      backgroundColor: t.colors.surfaceSunken,
      borderLeftWidth: 3,
      borderLeftColor: t.colors.info,
    },
    bubblePending: { opacity: 0.78 },
    authorLabel: { marginBottom: 2 },
    textMine: { color: t.colors.textInverse },
    time: { alignSelf: 'flex-end' },
    timeMine: { color: t.colors.textInverse, opacity: 0.78 },

    quickScroll: { flexGrow: 0 },
    quickRow: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.xs,
      paddingBottom: spacing.sm,
      gap: spacing.sm,
    },
    quickChip: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs + 2,
      borderRadius: radius.pill,
      backgroundColor: t.colors.surfaceSunken,
      borderWidth: 1,
      borderColor: t.colors.border,
      minHeight: 34,
      justifyContent: 'center',
    },

    sendError: {
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.xs,
    },

    composer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.colors.border,
    },
    input: {
      flex: 1,
      minHeight: touch.min,
      maxHeight: 112,
      borderWidth: 1,
      borderColor: t.colors.borderStrong,
      borderRadius: radius.lg,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm + 2,
      paddingBottom: spacing.sm + 2,
      fontSize: text.body.fontSize,
      color: t.colors.textPrimary,
      backgroundColor: t.colors.background,
    },
    sendButton: {
      width: touch.min,
      height: touch.min,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
