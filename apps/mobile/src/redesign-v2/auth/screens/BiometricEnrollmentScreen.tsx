import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx
import React, { useEffect } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';

import { logoMark } from '../../design-system/brand';
import { Icon, PrimaryButton, SecondaryButton } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { BiometricAvailability } from '../biometricState';

const LOGO_SIZE = 48;

// The design's own soft circle behind the fingerprint (prototype line 137: a
// 104px box with the filled circle inset 14px, so the circle itself is 76, and
// a 56px glyph inside it). Local constants for the same reason LOGO_SIZE is
// one - no other screen draws this exact circle, so it is not a shared token.
const SENSOR_SIZE = 76;
const SENSOR_ICON_SIZE = 56;

// The tick on a benefit row (prototype line 145: an 18px mark).
const BENEFIT_ICON_SIZE = 18;

// The design caps the explanation at 280px (prototype line 142). Without it the
// sentence runs the full width of a large phone and the eye loses the line it
// was on between one line and the next.
const BODY_MAX_WIDTH = 280;

// The two promises this screen exists to make. They are reasons to say yes, not
// more of the paragraph above them, so each gets its own bordered row and its
// own tick - see the row markup below.
const BENEFITS = ['fasterAccess', 'passwordBackup'];

// A prompt for a feature the device cannot run is a dead end, not an offer.
// canOfferEnrollment() in biometricState.ts already answers this; this screen
// only renders the derived availability, it never re-derives the decision.
export function BiometricEnrollmentScreen({
  availability,
  screenLockAvailable = false,
  onEnable,
  onEnableScreenLock,
  onSkip,
  busy = false,
  recoveryNotice,
  recoveryKey,
  recoveryRequired = false,
}: {
  availability: BiometricAvailability;
  screenLockAvailable?: boolean;
  onEnable: () => void;
  onEnableScreenLock?: () => void;
  onSkip: () => void;
  busy?: boolean;
  recoveryNotice?: string;
  recoveryKey?: string;
  recoveryRequired?: boolean;
}) {
  const { t } = useTranslation('auth');
  const theme = useTheme();
  const offerable = availability === 'available';
  const offerScreenLock = screenLockAvailable && Boolean(onEnableScreenLock);

  useEffect(() => {
    // No hardware, or hardware with nothing enrolled: the feature does not
    // exist for this user. Skip past it rather than showing a control that
    // can never succeed.
    if (!offerable && !offerScreenLock) onSkip();
  }, [offerable, offerScreenLock, onSkip]);

  if (!offerable && !offerScreenLock) return null;

  return (
    // A ScrollView, not a fixed centred View. At Android's larger font settings
    // the explanation grows to four or five lines and the column outgrew the
    // screen: "Not now" - and eventually "Enable fingerprint" - clipped off the
    // bottom, leaving the owner a question with no visible way to answer it.
    // flexGrow:1 keeps the layout filling the screen when it fits, and lets it
    // scroll when it does not.
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.color.bg }}
      contentContainerStyle={{
        flexGrow: 1,
        alignItems: 'center',
        paddingHorizontal: theme.spacing.lg,
        paddingVertical: theme.spacing.xl,
        gap: theme.spacing.sm,
      }}
    >
      <Image
        accessible={false}
        source={logoMark(theme.scheme)}
        style={{ width: LOGO_SIZE, height: LOGO_SIZE }}
      />

      {/* The design's focal point. Before, a small left-aligned glyph sat at the
          top corner of a card and nothing on the screen drew the eye first. */}
      <View
        style={{
          width: SENSOR_SIZE,
          height: SENSOR_SIZE,
          borderRadius: theme.radius.pill,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.color.primarySoft,
          marginTop: theme.spacing.xs,
        }}
      >
        <Icon color={theme.color.primary} name={offerable ? 'fingerprint' : 'lock'} size={SENSOR_ICON_SIZE} />
      </View>

      {/* The one question the screen asks, at the same size as every other
          full-screen heading in this flow (AccountDiscoveryScreen and
          FingerprintUnlockScreen both use fontSize.title). It was `section`,
          2pt above the paragraph under it, so the question read as another
          sentence rather than the headline. */}
      <Text
        accessibilityRole="header"
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.title,
          fontWeight: theme.fontWeight.bold,
          fontFamily: theme.fontFamily.bold,
          textAlign: 'center',
        }}
      >
        {t(offerScreenLock ? 'chooseUnlock' : 'enrollmentHeading')}
      </Text>

      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.body,
          fontFamily: theme.fontFamily.regular,
          textAlign: 'center',
          maxWidth: BODY_MAX_WIDTH,
        }}
      >
        {t(offerScreenLock ? 'screenLockBody' : 'enrollmentBody')}
      </Text>

      {recoveryNotice ? (
        <Text
          style={{
            color: theme.color.warning,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.medium,
            textAlign: 'center',
            maxWidth: BODY_MAX_WIDTH,
          }}
        >
          {t(recoveryKey ?? 'protectionLost', { defaultValue: t('protectionLost') })}
        </Text>
      ) : null}

      {/* Each promise in its own bordered row with a tick, so the two reasons to
          say yes are separable from the paragraph by a border, a mark, a weight
          and a size. As four identically-styled grey lines, the reassurance
          this screen exists to deliver vanished into the copy. The tick is the
          design's own circled mark (prototype line 145), which is `all-clear`
          in the design system's icons - not the bare `check` tick. */}
      <View style={{ width: '100%', gap: theme.spacing.xs, marginTop: theme.spacing.sm }}>
        {BENEFITS.map((benefit) => (
          <View
            key={t(benefit)}
            testID="enrollment-benefit"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: theme.spacing.sm,
              padding: theme.spacing.sm,
              borderRadius: theme.radius.md,
              borderWidth: 1,
              borderColor: theme.color.border,
              backgroundColor: theme.color.surface,
            }}
          >
            <Icon color={theme.color.healthy} name="all-clear" size={BENEFIT_ICON_SIZE} />
            {/* flex:1 so a longer promise wraps inside the row instead of
                running off the edge at a large system font. */}
            <Text
              style={{
                flex: 1,
                color: theme.color.text2,
                fontSize: theme.fontSize.label,
                fontWeight: theme.fontWeight.medium,
                fontFamily: theme.fontFamily.medium,
              }}
            >
              {t(benefit)}
            </Text>
          </View>
        ))}
      </View>

      {/* The design's own spacer (prototype line 152). It pushes the two
          controls to the bottom of the screen where the thumb is, and separates
          them from the copy so "Enable fingerprint" no longer reads as a fifth
          line of the paragraph. When the copy is too tall to leave any spare
          room it collapses to nothing and the whole column scrolls instead. */}
      <View style={{ flex: 1, minHeight: theme.spacing.lg }} />

      <View style={{ width: '100%', gap: theme.spacing.sm }}>
        {offerable ? <PrimaryButton busy={busy} label={t('enableFingerprint')} onPress={onEnable} /> : null}
        {offerScreenLock && onEnableScreenLock ? <PrimaryButton busy={busy} label={t('enableScreenLock')} onPress={onEnableScreenLock} /> : null}
        <SecondaryButton label={recoveryRequired ? t('continueSession') : t('notNow')} onPress={onSkip} />
      </View>
    </ScrollView>
  );
}
