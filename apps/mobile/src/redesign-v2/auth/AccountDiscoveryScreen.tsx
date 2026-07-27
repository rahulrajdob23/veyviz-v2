// apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx
import React, { useState } from 'react';
import {
  Image,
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
import { PrimaryButton, TextField } from '../design-system/components';
import { useTheme } from '../design-system/theme';

const DISCOVERY_FAILURE = 'We could not find an account for that address.';
const LOGO_WIDTH = 180;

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
    setBusy(true);
    setError(undefined);
    const result = await onDiscover(trimmedEmail);
    setBusy(false);
    if (!result.ok) {
      setTenants([]);
      setError(DISCOVERY_FAILURE);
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
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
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
          }}
        >
          Sign in to Veyviz
        </Text>

        <TextField
          autoComplete="email"
          error={error}
          keyboardType="email-address"
          label="Email or username"
          onChangeText={setEmail}
          value={email}
        />

        <PrimaryButton
          busy={busy}
          disabled={trimmedEmail.length === 0}
          disabledHint={
            trimmedEmail.length === 0 ? 'Enter your email or username to continue.' : undefined
          }
          label="Continue"
          onPress={discover}
        />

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
              minHeight: theme.touch.minimum,
              justifyContent: 'center',
              padding: theme.spacing.md,
              borderRadius: theme.radius.lg,
              borderWidth: 1,
              borderColor: theme.color.border,
              backgroundColor: theme.color.surface,
            }}
          >
            {/* Human workspace name only. The tenant identifier is never rendered. */}
            <Text style={{ color: theme.color.text, fontSize: theme.fontSize.body }}>
              {tenant.displayLabel}
            </Text>
          </Pressable>
        ))}

        <View style={{ height: theme.spacing.lg }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
