import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { colors, dimensions, radii, spacing } from '../theme';
import { VeyvizText } from './VeyvizText';

export type ActionButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
export type ActionButtonSize = 'compact' | 'default' | 'large';

export interface ActionButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly variant?: ActionButtonVariant;
  readonly size?: ActionButtonSize;
  readonly leadingIcon?: ReactNode;
  readonly trailingIcon?: ReactNode;
  readonly loading?: boolean;
  readonly fullWidth?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}

const heightBySize: Record<ActionButtonSize, number> = {
  compact: dimensions.controlHeight,
  default: dimensions.actionHeight,
  large: dimensions.largeActionHeight,
};

export function ActionButton({
  label,
  accessibilityLabel = label,
  variant = 'primary',
  size = 'default',
  leadingIcon,
  trailingIcon,
  loading = false,
  fullWidth = false,
  disabled = false,
  style,
  ...pressableProps
}: ActionButtonProps) {
  const isDisabled = disabled || loading || !pressableProps.onPress;
  const foreground =
    variant === 'primary'
      ? 'onPrimaryContainer'
      : variant === 'danger'
        ? 'surfaceContainerLowest'
        : variant === 'ghost'
          ? 'primary'
          : 'textPrimary';

  return (
    <Pressable
      {...pressableProps}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: isDisabled }}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.base,
        styles[variant],
        { minHeight: heightBySize[size] },
        fullWidth ? styles.fullWidth : undefined,
        pressed && !isDisabled ? styles.pressed : undefined,
        isDisabled ? styles.disabled : undefined,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={colors[foreground]} />
      ) : (
        <View style={styles.content}>
          {leadingIcon}
          <VeyvizText variant="bodyLg" color={foreground} weight="700" numberOfLines={2} style={styles.label}>
            {label}
          </VeyvizText>
          {trailingIcon}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radii.lg,
    justifyContent: 'center',
    minWidth: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
  },
  primary: {
    backgroundColor: colors.primaryContainer,
    borderColor: colors.primaryContainer,
    borderWidth: 1,
  },
  secondary: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderWidth: 1,
  },
  danger: {
    backgroundColor: colors.critical,
    borderColor: colors.critical,
    borderWidth: 1,
  },
  ghost: {
    backgroundColor: colors.transparent,
    borderColor: colors.borderMuted,
    borderWidth: 1,
  },
  content: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackSm,
    justifyContent: 'center',
    minWidth: 0,
  },
  label: { flexShrink: 1, minWidth: 0, textAlign: 'center' },
  fullWidth: {
    alignSelf: 'stretch',
  },
  pressed: {
    opacity: 0.82,
  },
  disabled: {
    opacity: 0.5,
  },
});
