import { useState, type ComponentProps, type ReactNode } from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { VeyvizText } from './VeyvizText';
import { colors, dimensions, radii, spacing, typography } from './theme';

/**
 * Vigilant Guard text field: base-tone fill inside a 1px outline, 4px radius,
 * and a single-pixel blue outline while focused so the active field is obvious
 * on a dim display. Error state replaces the focus outline, never stacks on it.
 */
export function TextField({
  label,
  errorMessage,
  editable = true,
  icon,
  trailing,
  onBlur,
  onFocus,
  ...props
}: TextInputProps & {
  readonly label: string;
  readonly errorMessage?: string;
  readonly icon?: ComponentProps<typeof MaterialIcons>['name'];
  /** Optional action rendered on the label line, e.g. a recovery link. */
  readonly trailing?: ReactNode;
}) {
  const [focused, setFocused] = useState(false);
  const handleFocus: NonNullable<TextInputProps['onFocus']> = (event) => {
    setFocused(true);
    onFocus?.(event);
  };
  const handleBlur: NonNullable<TextInputProps['onBlur']> = (event) => {
    setFocused(false);
    onBlur?.(event);
  };
  return (
    <View style={styles.wrapper}>
      <View style={styles.labelRow}>
        {icon ? <MaterialIcons color={colors.textSecondary} name={icon} size={14} /> : null}
        <VeyvizText variant="label" tone="secondary" style={styles.label}>
          {label}
        </VeyvizText>
        <View style={styles.labelSpacer} />
        {trailing}
      </View>
      <TextInput
        {...props}
        accessibilityLabel={props.accessibilityLabel ?? label}
        editable={editable}
        onBlur={handleBlur}
        onFocus={handleFocus}
        placeholderTextColor={colors.outline}
        selectionColor={colors.primary}
        style={[
          styles.input,
          focused && styles.inputFocused,
          errorMessage && styles.inputError,
          !editable && styles.disabled,
        ]}
      />
      {errorMessage ? (
        <View style={styles.errorRow}>
          <MaterialIcons color={colors.critical} name="error-outline" size={14} />
          <VeyvizText
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            style={styles.errorText}
            tone="critical"
          >
            {errorMessage}
          </VeyvizText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.xs },
  labelRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs, minHeight: 20 },
  labelSpacer: { flex: 1 },
  label: { letterSpacing: 0.5, textTransform: 'uppercase' },
  input: {
    ...typography.bodyLarge,
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    color: colors.onSurface,
    minHeight: dimensions.largeActionHeight,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  inputFocused: { borderColor: colors.primaryContainer },
  inputError: { borderColor: colors.critical },
  disabled: { opacity: 0.5 },
  errorRow: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.xs },
  errorText: { flex: 1 },
});
