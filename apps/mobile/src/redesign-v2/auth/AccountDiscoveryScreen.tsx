// apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx
import React, { useState } from 'react';
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';

// MobileApiResult lives in mobileApiClient; veyvizPorts consumes it but does not re-export it.
import type { MobileApiResult } from '../../services/mobileApiClient';
import type { MobileTenantDiscovery } from '../../services/veyvizPorts';
import { horizontalLogo, horizontalLogoHeight } from '../design-system/brand';
import { Avatar, PrimaryButton, TextField } from '../design-system/components';
import { useTheme } from '../design-system/theme';

const DISCOVERY_FAILURE = 'We could not find an account for that address.';
const LOGO_WIDTH = 180;
// A sample address for the placeholder only - never a real person's, and never
// sent anywhere. The design reference shows a name-like address; this is a
// neutral stand-in for it.
const EMAIL_PLACEHOLDER = 'you@company.com';

export function AccountDiscoveryScreen({
  onDiscover,
  onSelectTenant,
}: {
  onDiscover: (email: string) => Promise<MobileApiResult<MobileTenantDiscovery>>;
  onSelectTenant: (input: { tenantId: string; tenantLabel: string; email: string }) => void;
}) {
  const theme = useTheme();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [tenants, setTenants] = useState<MobileTenantDiscovery['tenants']>([]);

  const trimmedEmail = email.trim();

  async function discover() {
    // The results strip that appears on success used to render underneath the
    // Continue button, right where the keyboard was still covering it - the
    // owner saw no visible change and assumed the tap had done nothing.
    // Dismissing here clears that hiding place before the results ever draw.
    Keyboard.dismiss();
    setBusy(true);
    setError(undefined);
    const result = await onDiscover(trimmedEmail);
    setBusy(false);
    if (!result.ok) {
      // A transport failure ("could not reach the server") is a different
      // claim than "no account uses that address" - showing DISCOVERY_FAILURE
      // for both sent an owner on a weak connection off retyping an address
      // that was never wrong. The client already tells the two apart in
      // result.error.message; use that instead of guessing which one happened.
      setTenants([]);
      setError(result.error.message);
      return;
    }
    // A tenant with an empty id can never be signed into safely - an empty tenant
    // silently authenticates against the wrong realm - so it is filtered out here
    // rather than ever reaching a pressable choice.
    const usable = result.data.tenants.filter((tenant) => tenant.tenantId.trim().length > 0);
    if (usable.length === 0) {
      setTenants([]);
      setError(DISCOVERY_FAILURE);
      return;
    }
    setTenants(usable);
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.color.bg }}
    >
      <ScrollView
        // flexGrow lets the trailing spacer (below) actually push the footer
        // line to the bottom of a tall screen instead of it floating mid-page
        // right under a form that only fills the top half.
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
      >
        <Image
          accessibilityLabel="Veyviz logo"
          resizeMode="contain"
          source={horizontalLogo(theme.scheme)}
          style={{
            alignSelf: 'center',
            width: LOGO_WIDTH,
            height: horizontalLogoHeight(LOGO_WIDTH),
          }}
        />

        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.title,
            fontWeight: theme.fontWeight.bold,
            fontFamily: theme.fontFamily.bold,
          }}
        >
          Welcome back
        </Text>
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          Enter your email to find the businesses you can access.
        </Text>

        <TextField
          autoComplete="email"
          error={error}
          keyboardType="email-address"
          label="Email or username"
          onChangeText={setEmail}
          placeholder={EMAIL_PLACEHOLDER}
          value={email}
        />

        {/* A failed lookup with no retry left the owner nowhere to go but back
            into the field to guess a different address. "Try again" replays
            the same address - the right move when the phone, not the address,
            was the problem. */}
        {error ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={discover}>
            <Text
              style={{
                color: theme.color.primary,
                fontSize: theme.fontSize.label,
                fontWeight: theme.fontWeight.semibold,
                fontFamily: theme.fontFamily.semibold,
              }}
            >
              Try again
            </Text>
          </Pressable>
        ) : null}

        {/* Results sit directly under the field that produced them and above
            Continue, as the design has it - previously they rendered below
            the button, in the strip the keyboard was still covering, so a
            successful search looked like nothing had happened. */}
        {tenants.length > 0 ? (
          <View
            style={{
              borderWidth: 1,
              borderColor: theme.color.border,
              borderRadius: theme.radius.lg,
              backgroundColor: theme.color.surface,
              overflow: 'hidden',
            }}
          >
            <Text
              style={{
                color: theme.color.text2,
                fontSize: theme.fontSize.label,
                fontFamily: theme.fontFamily.regular,
                padding: theme.spacing.md,
                paddingBottom: theme.spacing.sm,
              }}
            >
              {tenants.length} business{tenants.length === 1 ? '' : 'es'} found for this login
            </Text>
            {tenants.map((tenant) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tenant.displayLabel}
                key={tenant.tenantId}
                onPress={() =>
                  onSelectTenant({
                    tenantId: tenant.tenantId,
                    tenantLabel: tenant.displayLabel,
                    email: trimmedEmail,
                  })
                }
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: theme.spacing.sm,
                  minHeight: theme.touch.minimum,
                  padding: theme.spacing.md,
                  borderTopWidth: 1,
                  borderTopColor: theme.color.border,
                }}
              >
                <Avatar name={tenant.displayLabel} />
                {/* Human workspace name only. The tenant identifier is never rendered.
                    Discovery only carries { tenantId, displayLabel } - there is no role
                    field here to show beside it without inventing one. */}
                <Text
                  style={{
                    color: theme.color.text,
                    fontSize: theme.fontSize.body,
                    fontFamily: theme.fontFamily.regular,
                  }}
                >
                  {tenant.displayLabel}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <PrimaryButton
          busy={busy}
          disabled={trimmedEmail.length === 0}
          disabledHint={
            trimmedEmail.length === 0 ? 'Enter your email or username to continue.' : undefined
          }
          label="Continue"
          onPress={discover}
        />

        <View style={{ flex: 1, minHeight: theme.spacing.lg }} />
        <Text
          style={{
            color: theme.color.text3,
            fontSize: theme.fontSize.caption,
            fontFamily: theme.fontFamily.regular,
            textAlign: 'center',
          }}
        >
          Protected by end-to-end encryption
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
