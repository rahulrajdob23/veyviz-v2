import type { ComponentProps } from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps } from 'react-native';
import { VeyvizText } from './VeyvizText';
import { colors, dimensions, radii, spacing } from './theme';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

/**
 * Vigilant Guard action: 4px radius, never pill-shaped. Primary is solid blue
 * with dark text; secondary and ghost are a 1px outline with primary text;
 * unavailable actions drop to 30% opacity and stop responding to touch.
 */
export function ActionButton({
  label,
  loading = false,
  variant = 'primary',
  disabled = false,
  icon,
  ...props
}: Omit<PressableProps, 'children' | 'style'> & {
  readonly label: string;
  readonly loading?: boolean;
  readonly variant?: ButtonVariant;
  readonly icon?: ComponentProps<typeof MaterialIcons>['name'];
}) {
  const unavailable = disabled || loading || !props.onPress;
  const contentColor =
    variant === 'primary'
      ? colors.onPrimaryContainer
      : variant === 'danger'
        ? colors.critical
        : colors.primary;
  return (
    <Pressable
      {...props}
      accessibilityLabel={props.accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: unavailable }}
      disabled={unavailable}
      style={({ pressed }) => [
        styles.base,
        styles[variant],
        pressed && !unavailable && styles.pressed,
        unavailable && styles.disabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={contentColor} />
      ) : (
        <View style={styles.content}>
          <VeyvizText
            variant="bodyLarge"
            tone={variant === 'primary' ? 'primary' : variant === 'danger' ? 'critical' : 'accent'}
            style={[styles.label, variant === 'primary' && styles.primaryLabel]}
          >
            {label}
          </VeyvizText>
          {icon ? <MaterialIcons color={contentColor} name={icon} size={18} /> : null}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    borderRadius: radii.lg,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.largeActionHeight,
    minWidth: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.md,
  },
  content: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  primary: { backgroundColor: colors.primaryContainer, borderColor: colors.primaryContainer },
  secondary: { backgroundColor: colors.surfaceContainer, borderColor: colors.borderMuted },
  ghost: { backgroundColor: colors.transparent, borderColor: colors.borderMuted },
  danger: { backgroundColor: colors.transparent, borderColor: colors.critical },
  label: { fontWeight: '700', textAlign: 'center' },
  primaryLabel: { color: colors.onPrimaryContainer },
  pressed: { opacity: 0.82 },
  disabled: { opacity: 0.3 },
});
