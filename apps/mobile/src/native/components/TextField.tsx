import type { ReactNode } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { colors, dimensions, radii, spacing, typography } from '../theme';
import { VeyvizText } from './VeyvizText';

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  readonly label?: string;
  readonly accessibilityLabel: string;
  readonly leadingIcon?: ReactNode;
  readonly trailingAccessory?: ReactNode;
  readonly errorMessage?: string;
  readonly containerStyle?: StyleProp<ViewStyle>;
}

export function TextField({
  label,
  accessibilityLabel,
  leadingIcon,
  trailingAccessory,
  errorMessage,
  editable = true,
  containerStyle,
  ...inputProps
}: TextFieldProps) {
  return (
    <View style={[styles.wrapper, containerStyle]}>
      {label ? (
        <VeyvizText variant="monoLabelLg" color="onSurfaceVariant" uppercase>
          {label}
        </VeyvizText>
      ) : null}
      <View style={[styles.field, errorMessage ? styles.fieldError : undefined, !editable ? styles.disabled : undefined]}>
        {leadingIcon}
        <TextInput
          {...inputProps}
          accessibilityLabel={accessibilityLabel}
          editable={editable}
          placeholderTextColor={colors.textSecondary}
          selectionColor={colors.primary}
          style={styles.input}
        />
        {trailingAccessory}
      </View>
      {errorMessage ? (
        <VeyvizText
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          variant="monoLabelSm"
          color="critical"
        >
          {errorMessage}
        </VeyvizText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: spacing.stackSm,
  },
  field: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: dimensions.actionHeight,
    paddingHorizontal: spacing.sm,
  },
  fieldError: {
    borderColor: colors.critical,
  },
  input: {
    ...typography.bodyMd,
    color: colors.textPrimary,
    flex: 1,
    minHeight: dimensions.controlHeight,
    padding: 0,
  },
  disabled: {
    opacity: 0.5,
  },
});
