import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { borders, colors, dimensions, radii, spacing } from '../theme';
import { StatusIndicator } from './StatusIndicator';
import { VeyvizText } from './VeyvizText';

export interface ScopeRowProps extends Omit<PressableProps, 'children' | 'style'> {
  readonly title: string;
  readonly subtitle?: string;
  readonly statusLabel?: string;
  readonly statusTone?: 'success' | 'warning' | 'critical' | 'textSecondary';
  readonly leadingIcon?: ReactNode;
  readonly trailingAccessory?: ReactNode;
  readonly selected?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}

export function ScopeRow({
  title,
  subtitle,
  statusLabel,
  statusTone = 'textSecondary',
  leadingIcon,
  trailingAccessory,
  selected = false,
  disabled = false,
  style,
  ...pressableProps
}: ScopeRowProps) {
  return (
    <Pressable
      {...pressableProps}
      accessibilityLabel={title}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled: Boolean(disabled) }}
      disabled={disabled}
      style={({ pressed }) => [
        styles.container,
        selected ? styles.selected : undefined,
        pressed ? styles.pressed : undefined,
        disabled ? styles.disabled : undefined,
        style,
      ]}
    >
      {leadingIcon}
      <View style={styles.content}>
        <VeyvizText
          variant="bodyMd"
          color={selected ? 'primary' : 'textPrimary'}
          weight="600"
          numberOfLines={2}
        >
          {title}
        </VeyvizText>
        {subtitle ? (
          <VeyvizText variant="monoLabelSm" color="onSurfaceVariant" numberOfLines={2}>
            {subtitle}
          </VeyvizText>
        ) : null}
        {statusLabel ? <StatusIndicator label={statusLabel} tone={statusTone} /> : null}
      </View>
      {trailingAccessory}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 72,
    padding: spacing.sm,
  },
  selected: {
    borderColor: colors.primary,
    borderLeftWidth: borders.emphasis,
  },
  content: {
    flex: 1,
    gap: spacing.half,
    minHeight: dimensions.minimumTouchTarget,
    minWidth: 0,
    justifyContent: 'center',
  },
  pressed: {
    backgroundColor: colors.surfaceContainerHigh,
  },
  disabled: {
    opacity: 0.5,
  },
});
