import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, TextInput, View } from 'react-native';

import { useTheme } from '../theme';
import { Icon } from './Icon';

export function TextField({
  label,
  value,
  onChangeText,
  secureTextEntry = false,
  onToggleSecure,
  error,
  keyboardType,
  autoComplete,
  autoFocus,
  placeholder,
}: {
  label: string;
  value: string;
  onChangeText: (next: string) => void;
  secureTextEntry?: boolean;
  onToggleSecure?: () => void;
  error?: string;
  keyboardType?: 'default' | 'email-address';
  autoComplete?: 'email' | 'username' | 'password' | 'off';
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const theme = useTheme();
  const { t, i18n } = useTranslation();
  return (
    <View style={{ gap: 4 }}>
      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.label,
          // The prototype sets this label at 600; 400 was thin enough to
          // wash out on a bright screen outdoors, which is when a security
          // app actually gets opened.
          fontFamily: theme.fontFamily.semibold,
          fontWeight: theme.fontWeight.semibold,
        }}
      >
        {label}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: theme.touch.minimum,
          borderWidth: 1,
          borderColor: error ? theme.color.danger : theme.color.border,
          borderRadius: theme.radius.md,
          backgroundColor: theme.color.surface,
          paddingHorizontal: theme.spacing.sm,
        }}
      >
        <TextInput
          // The rejection travels with the field. Without it a screen reader
          // moving back to the password box after a failed sign-in heard only
          // "Password" and never learned what had gone wrong.
          accessibilityLabel={error ? `${label}. ${error}` : label}
          autoCapitalize="none"
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          importantForAutofill={autoComplete === 'off' ? 'no' : autoComplete ? 'yes' : undefined}
          keyboardType={keyboardType}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.color.text3}
          secureTextEntry={secureTextEntry}
          style={{
            flex: 1,
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.regular,
            writingDirection: autoComplete === 'email' || autoComplete === 'username' || autoComplete === 'password' ? 'ltr' : i18n.language === 'ar' ? 'rtl' : 'ltr',
            textAlign: autoComplete === 'email' || autoComplete === 'username' || autoComplete === 'password' ? 'left' : i18n.language === 'ar' ? 'right' : 'left',
          }}
          value={value}
        />
        {onToggleSecure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(secureTextEntry ? 'showPassword' : 'hidePassword')}
            hitSlop={12}
            onPress={onToggleSecure}
          >
            <Icon
              color={theme.color.text3}
              name={secureTextEntry ? 'reveal' : 'conceal'}
              size={20}
            />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        // Announced as soon as it appears, so the reason a sign-in was rejected
        // is spoken rather than left sitting silently under the field.
        <Text
          accessibilityLiveRegion="assertive"
          accessibilityRole="alert"
          style={{
            color: theme.color.danger,
            fontSize: theme.fontSize.label,
            // Medium, not the regular 400 the label tier shipped at — a
            // rejection reason needs to survive a bright screen outdoors too.
            fontFamily: theme.fontFamily.medium,
          }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}
