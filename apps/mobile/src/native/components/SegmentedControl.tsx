import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, dimensions, radii, spacing } from '../theme';
import { VeyvizText } from './VeyvizText';

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  readonly options: readonly SegmentOption<T>[];
  readonly value: T;
  readonly onValueChange: (value: T) => void;
  readonly accessibilityLabel: string;
  readonly style?: StyleProp<ViewStyle>;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  accessibilityLabel,
  style,
}: SegmentedControlProps<T>) {
  return (
    <View accessibilityLabel={accessibilityLabel} accessibilityRole="tablist" style={[styles.container, style]}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityLabel={option.label}
            accessibilityRole="tab"
            accessibilityState={{ selected, disabled: option.disabled }}
            disabled={option.disabled}
            onPress={() => onValueChange(option.value)}
            style={({ pressed }) => [
              styles.segment,
              selected ? styles.selected : undefined,
              pressed ? styles.pressed : undefined,
              option.disabled ? styles.disabled : undefined,
            ]}
          >
            <VeyvizText
              variant="monoLabelSm"
              color={selected ? 'onPrimary' : 'textSecondary'}
              uppercase
              numberOfLines={2}
            >
              {option.label}
            </VeyvizText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.unit,
    minHeight: dimensions.controlHeight,
    padding: spacing.unit,
  },
  segment: {
    alignItems: 'center',
    borderRadius: radii.default,
    flex: 1,
    justifyContent: 'center',
    minHeight: dimensions.compactControlHeight - spacing.stackSm,
    paddingHorizontal: spacing.stackSm,
  },
  selected: {
    backgroundColor: colors.primary,
  },
  pressed: {
    opacity: 0.76,
  },
  disabled: {
    opacity: 0.5,
  },
});
