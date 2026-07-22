import { ActivityIndicator, Pressable, StyleSheet, type PressableProps } from 'react-native';
import { VeyvizText } from './VeyvizText';
import { colors, dimensions, radii, spacing } from './theme';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function ActionButton({
  label,
  loading = false,
  variant = 'primary',
  disabled = false,
  ...props
}: Omit<PressableProps, 'children' | 'style'> & {
  readonly label: string;
  readonly loading?: boolean;
  readonly variant?: ButtonVariant;
}) {
  const unavailable = disabled || loading || !props.onPress;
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
        <ActivityIndicator
          color={variant === 'primary' ? colors.onPrimaryContainer : colors.primary}
        />
      ) : (
        <VeyvizText
          variant="bodyLarge"
          tone={variant === 'primary' ? 'primary' : variant === 'danger' ? 'critical' : 'accent'}
          style={[styles.label, variant === 'primary' && styles.primaryLabel]}
        >
          {label}
        </VeyvizText>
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
  primary: { backgroundColor: colors.primaryContainer, borderColor: colors.primaryContainer },
  secondary: { backgroundColor: colors.surfaceContainer, borderColor: colors.borderMuted },
  ghost: { backgroundColor: colors.transparent, borderColor: colors.borderMuted },
  danger: { backgroundColor: colors.transparent, borderColor: colors.critical },
  label: { fontWeight: '700', textAlign: 'center' },
  primaryLabel: { color: colors.onPrimaryContainer },
  pressed: { opacity: 0.82 },
  disabled: { opacity: 0.5 },
});
