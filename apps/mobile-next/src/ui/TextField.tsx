import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { VeyvizText } from './VeyvizText';
import { colors, dimensions, radii, spacing, typography } from './theme';

export function TextField({
  label,
  errorMessage,
  editable = true,
  ...props
}: TextInputProps & { readonly label: string; readonly errorMessage?: string }) {
  return (
    <View style={styles.wrapper}>
      <VeyvizText variant="label" tone="secondary" style={styles.label}>
        {label}
      </VeyvizText>
      <TextInput
        {...props}
        accessibilityLabel={props.accessibilityLabel ?? label}
        editable={editable}
        placeholderTextColor={colors.outline}
        selectionColor={colors.primary}
        style={[styles.input, errorMessage && styles.inputError, !editable && styles.disabled]}
      />
      {errorMessage ? (
        <VeyvizText accessibilityLiveRegion="polite" accessibilityRole="alert" tone="critical">
          {errorMessage}
        </VeyvizText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.sm },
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
  inputError: { borderColor: colors.critical },
  disabled: { opacity: 0.5 },
});
