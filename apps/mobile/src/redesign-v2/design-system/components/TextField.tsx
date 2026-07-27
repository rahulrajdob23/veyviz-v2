import React from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../theme';

export function TextField({
  label,
  value,
  onChangeText,
  secureTextEntry = false,
  onToggleSecure,
  error,
  keyboardType,
  autoComplete,
  placeholder,
}: {
  label: string;
  value: string;
  onChangeText: (next: string) => void;
  secureTextEntry?: boolean;
  onToggleSecure?: () => void;
  error?: string;
  keyboardType?: 'default' | 'email-address';
  autoComplete?: 'email' | 'password' | 'off';
  placeholder?: string;
}) {
  const theme = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.label,
          fontFamily: theme.fontFamily.regular,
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
          accessibilityLabel={label}
          autoCapitalize="none"
          autoComplete={autoComplete}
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
          }}
          value={value}
        />
        {onToggleSecure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={secureTextEntry ? 'Show password' : 'Hide password'}
            hitSlop={12}
            onPress={onToggleSecure}
          >
            <MaterialIcons
              name={(secureTextEntry ? 'visibility' : 'visibility-off') as never}
              size={20}
              color={theme.color.text3}
            />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text
          style={{
            color: theme.color.danger,
            fontSize: theme.fontSize.label,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}
