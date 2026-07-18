import { useEffect, useState } from 'react';
import { AccessibilityInfo, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { borders, colors, dimensions, spacing } from '../theme';
import { MaterialIcon } from './MaterialIcon';
import { VeyvizText } from './VeyvizText';

export interface OperationalFilterOption {
  readonly key: string;
  readonly label: string;
  readonly icon?: string;
  readonly tone?: 'primary' | 'critical' | 'warning' | 'textSecondary';
}

export interface OperationalFilterSheetProps {
  readonly visible: boolean;
  readonly title: string;
  readonly sectionLabel: string;
  readonly options: readonly OperationalFilterOption[];
  readonly selectedKey: string;
  readonly onApply: (key: string) => void;
  readonly onClose: () => void;
}

export function OperationalFilterSheet({
  visible,
  title,
  sectionLabel,
  options,
  selectedKey,
  onApply,
  onClose,
}: OperationalFilterSheetProps) {
  const [draftKey, setDraftKey] = useState(selectedKey);
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    if (visible) setDraftKey(selectedKey);
  }, [selectedKey, visible]);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduceMotion,
    );
    return () => subscription.remove();
  }, []);

  return (
    <Modal animationType={reduceMotion ? "none" : "slide"} onRequestClose={onClose} transparent visible={visible}>
      <SafeAreaView edges={['top', 'right', 'bottom', 'left']} style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close filters"
          accessibilityRole="button"
          onPress={onClose}
          style={styles.dismissArea}
        />
        <View accessibilityViewIsModal style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerTitle}>
              <MaterialIcon name="filter-list" size={22} tone="primary" />
              <VeyvizText variant="headlineLgMobile" color="textPrimary" weight="700">
                {title}
              </VeyvizText>
            </View>
            <Pressable
              accessibilityLabel="Close filters"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onClose}
              style={styles.iconButton}
            >
              <MaterialIcon name="close" size={22} tone="textSecondary" />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.optionContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
          >
            <VeyvizText variant="monoLabelSm" color="onSurfaceVariant" uppercase>
              {sectionLabel}
            </VeyvizText>
            <View style={styles.options}>
              {options.map((option) => {
              const selected = draftKey === option.key;
              return (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  key={option.key}
                  onPress={() => setDraftKey(option.key)}
                  style={({ pressed }) => [
                    styles.option,
                    selected && styles.optionSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  {option.icon ? (
                    <MaterialIcon
                      name={option.icon}
                      size={18}
                      tone={selected ? (option.tone ?? 'primary') : 'textSecondary'}
                    />
                  ) : null}
                  <VeyvizText
                    variant="monoLabelSm"
                    color={selected ? (option.tone ?? 'primary') : 'onSurface'}
                    weight={selected ? '700' : '500'}
                  >
                    {option.label}
                  </VeyvizText>
                </Pressable>
              );
              })}
            </View>
          </ScrollView>

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setDraftKey(options[0]?.key ?? selectedKey)}
              style={({ pressed }) => [styles.reset, pressed && styles.pressed]}
            >
              <VeyvizText variant="monoLabelLg" color="primary">
                Reset
              </VeyvizText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onApply(draftKey);
                onClose();
              }}
              style={({ pressed }) => [styles.apply, pressed && styles.pressed]}
            >
              <VeyvizText variant="monoLabelLg" color="onPrimaryContainer" weight="700">
                Apply filters
              </VeyvizText>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(11, 14, 17, 0.78)' },
  dismissArea: { flex: 1 },
  sheet: {
    width: '100%',
    maxHeight: '80%',
    gap: spacing.stackMd,
    padding: spacing.gutterMobile,
    paddingTop: spacing.stackSm,
    borderTopWidth: borders.hairline,
    borderTopColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainerLow,
  },
  handle: {
    width: 42,
    height: 4,
    alignSelf: 'center',
    marginBottom: spacing.stackSm,
    backgroundColor: colors.outlineVariant,
  },
  header: {
    minHeight: dimensions.minimumTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.stackSm,
  },
  headerTitle: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.stackSm,
  },
  iconButton: {
    width: dimensions.minimumTouchTarget,
    height: dimensions.minimumTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionContent: { gap: spacing.stackMd, paddingBottom: spacing.stackSm },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackSm },
  option: {
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.stackSm,
    borderWidth: borders.hairline,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainer,
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: colors.primaryMuted },
  actions: {
    flexDirection: 'row',
    gap: spacing.stackSm,
    paddingTop: spacing.stackSm,
    borderTopWidth: borders.hairline,
    borderTopColor: colors.borderMuted,
  },
  reset: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: borders.hairline,
    borderColor: colors.borderMuted,
  },
  apply: {
    flex: 2,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryContainer,
  },
  pressed: { opacity: 0.78 },
});
