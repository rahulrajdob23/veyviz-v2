import { useEffect, useMemo, useState } from 'react';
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
  readonly disabled?: boolean;
}

export interface OperationalFilterSection {
  readonly key: string;
  readonly label: string;
  readonly options: readonly OperationalFilterOption[];
}

export interface OperationalFilterSheetProps {
  readonly visible: boolean;
  readonly title: string;
  readonly sectionLabel?: string;
  readonly options?: readonly OperationalFilterOption[];
  readonly selectedKey?: string;
  readonly onApply?: (key: string) => void;
  readonly sections?: readonly OperationalFilterSection[];
  readonly selectedValues?: Readonly<Record<string, string>>;
  readonly onApplyValues?: (values: Readonly<Record<string, string>>) => void;
  readonly onClose: () => void;
}

export function OperationalFilterSheet(props: OperationalFilterSheetProps) {
  const sections = useMemo<readonly OperationalFilterSection[]>(
    () =>
      props.sections ?? [
        { key: 'primary', label: props.sectionLabel ?? 'Filters', options: props.options ?? [] },
      ],
    [props.options, props.sectionLabel, props.sections],
  );
  const committed = useMemo<Readonly<Record<string, string>>>(
    () =>
      props.selectedValues ?? { primary: props.selectedKey ?? sections[0]?.options[0]?.key ?? '' },
    [props.selectedKey, props.selectedValues, sections],
  );
  const [draft, setDraft] = useState<Readonly<Record<string, string>>>(committed);
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    if (props.visible) setDraft(committed);
  }, [committed, props.visible]);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => subscription.remove();
  }, []);

  const activeCount = sections.reduce((count, section) => {
    const defaultKey = section.options.find((option) => !option.disabled)?.key;
    return count + (draft[section.key] && draft[section.key] !== defaultKey ? 1 : 0);
  }, 0);
  const reset = () =>
    setDraft(
      Object.fromEntries(
        sections.map((section) => [
          section.key,
          section.options.find((option) => !option.disabled)?.key ?? '',
        ]),
      ),
    );

  return (
    <Modal
      animationType={reduceMotion ? 'none' : 'slide'}
      onRequestClose={props.onClose}
      transparent
      visible={props.visible}
    >
      <SafeAreaView edges={['top', 'right', 'bottom', 'left']} style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close filters"
          accessibilityRole="button"
          onPress={props.onClose}
          style={styles.dismissArea}
        />
        <View accessibilityViewIsModal style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerTitle}>
              <MaterialIcon name="filter-list" size={22} tone="primary" />
              <View style={styles.titleCopy}>
                <VeyvizText variant="headlineLgMobile" color="textPrimary" weight="700">
                  {props.title}
                </VeyvizText>
                <VeyvizText variant="monoLabelSm" color="textSecondary">
                  {activeCount
                    ? `${activeCount} filter${activeCount === 1 ? '' : 's'} applied`
                    : 'All authorized results'}
                </VeyvizText>
              </View>
            </View>
            <Pressable
              accessibilityLabel="Close filters"
              accessibilityRole="button"
              hitSlop={8}
              onPress={props.onClose}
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
            {sections.map((section) => (
              <View
                key={section.key}
                style={styles.section}
                testID={`filters.section.${section.key}`}
              >
                <VeyvizText variant="monoLabelSm" color="onSurfaceVariant" uppercase>
                  {section.label}
                </VeyvizText>
                <View style={styles.options}>
                  {section.options.map((option) => {
                    const selected = draft[section.key] === option.key;
                    return (
                      <Pressable
                        accessibilityLabel={`${section.label}: ${option.label}`}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected, disabled: option.disabled }}
                        disabled={option.disabled}
                        key={option.key}
                        onPress={() =>
                          setDraft((current) => ({ ...current, [section.key]: option.key }))
                        }
                        style={({ pressed }) => [
                          styles.option,
                          selected && styles.optionSelected,
                          option.disabled && styles.optionDisabled,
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
              </View>
            ))}
          </ScrollView>

          <View style={styles.actions}>
            <Pressable
              accessibilityLabel="Reset all filters"
              accessibilityRole="button"
              onPress={reset}
              style={({ pressed }) => [styles.reset, pressed && styles.pressed]}
            >
              <VeyvizText variant="monoLabelLg" color="primary">
                Reset all
              </VeyvizText>
            </Pressable>
            <Pressable
              accessibilityLabel={`Apply filters${activeCount ? `, ${activeCount} selected` : ''}`}
              accessibilityRole="button"
              onPress={() => {
                if (props.onApplyValues) props.onApplyValues(draft);
                else props.onApply?.(draft.primary ?? '');
                props.onClose();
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
    maxHeight: '88%',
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
  titleCopy: { flex: 1, minWidth: 0, gap: 2 },
  iconButton: {
    width: dimensions.minimumTouchTarget,
    height: dimensions.minimumTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionContent: { gap: spacing.stackLg, paddingBottom: spacing.stackSm },
  section: { gap: spacing.stackSm },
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
  optionDisabled: { opacity: 0.62 },
  actions: {
    flexDirection: 'row',
    gap: spacing.stackSm,
    paddingTop: spacing.stackSm,
    borderTopWidth: borders.hairline,
    borderTopColor: colors.borderMuted,
  },
  reset: {
    flex: 1,
    minHeight: dimensions.minimumTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: borders.hairline,
    borderColor: colors.borderMuted,
  },
  apply: {
    flex: 2,
    minHeight: dimensions.minimumTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryContainer,
  },
  pressed: { opacity: 0.78 },
});
