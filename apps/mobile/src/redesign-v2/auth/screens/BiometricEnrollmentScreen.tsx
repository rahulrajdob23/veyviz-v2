// apps/mobile/src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx
import React, { useEffect } from 'react';
import { Image, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { logoMark } from '../../design-system/brand';
import { PrimaryButton, SecondaryButton } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { BiometricAvailability } from '../biometricState';

const LOGO_SIZE = 48;

// A prompt for a feature the device cannot run is a dead end, not an offer.
// canOfferEnrollment() in biometricState.ts already answers this; this screen
// only renders the derived availability, it never re-derives the decision.
export function BiometricEnrollmentScreen({
  availability,
  onEnable,
  onSkip,
  busy = false,
}: {
  availability: BiometricAvailability;
  onEnable: () => void;
  onSkip: () => void;
  busy?: boolean;
}) {
  const theme = useTheme();
  const offerable = availability === 'available';
  // Three identical body lines; without fontFamily the phone drew them in Roboto
  // while the buttons beside them were already Inter.
  const bodyStyle = {
    color: theme.color.text2,
    fontSize: theme.fontSize.body,
    fontFamily: theme.fontFamily.regular,
  };

  useEffect(() => {
    // No hardware, or hardware with nothing enrolled: the feature does not
    // exist for this user. Skip past it rather than showing a control that
    // can never succeed.
    if (!offerable) onSkip();
  }, [offerable, onSkip]);

  if (!offerable) return null;

  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        padding: theme.spacing.md,
        gap: theme.spacing.lg,
        backgroundColor: theme.color.bg,
      }}
    >
      <Image
        accessible={false}
        source={logoMark(theme.scheme)}
        style={{ width: LOGO_SIZE, height: LOGO_SIZE, alignSelf: 'center' }}
      />
      <View
        style={{
          gap: theme.spacing.sm,
          padding: theme.spacing.lg,
          borderRadius: theme.radius.xl,
          borderWidth: 1,
          borderColor: theme.color.border,
          backgroundColor: theme.color.surface,
        }}
      >
        <MaterialIcons name={'fingerprint' as never} size={40} color={theme.color.primary} />
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
            fontFamily: theme.fontFamily.bold,
          }}
        >
          Use fingerprint next time?
        </Text>
        <Text style={bodyStyle}>
          Unlock Veyviz faster on this device. Your password is never stored, and your fingerprint
          never leaves your phone.
        </Text>
        <Text style={bodyStyle}>Faster access to your portfolio</Text>
        <Text style={bodyStyle}>Password remains your backup, always</Text>
        <PrimaryButton busy={busy} label="Enable fingerprint" onPress={onEnable} />
        <SecondaryButton label="Not now" onPress={onSkip} />
      </View>
    </View>
  );
}
