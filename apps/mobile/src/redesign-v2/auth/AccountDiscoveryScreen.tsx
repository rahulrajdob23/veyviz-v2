// apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx
import React, { useEffect, useRef, useState } from 'react';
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

const INCOMPLETE_DISCOVERY = 'Some businesses could not be checked. You can choose a listed business or try again.';
const DISCOVERY_FAILURE = 'We could not find an account for that address.';
// The two honest things that can be said when the lookup itself never got an answer. The
// screen used to print whatever text came back instead, and what comes back is written for
// engineers, not for the owner: a flat network hands over the phone's own "Network request
// failed", and a server that refuses the request hands over its problem key verbatim -
// "problem.detail.validationFailed" on the very first screen of the app.
const CONNECTION_FAILURE = 'We could not reach Veyviz. Check your connection and try again.';
// A refusal, not a dropped request. Pressing the same button against the same address will
// bring back the same refusal, so this sentence must not send the owner round that loop -
// and the "Try again" control is withheld with it.
const LOOKUP_FAILURE =
  'Something went wrong at our end and we could not look up that account. Trying again now will not help - please come back in a few minutes.';
const LOGO_WIDTH = 180;
// A sample address for the placeholder only - never a real person's, and never
// sent anywhere. The design reference shows a name-like address; this is a
// neutral stand-in for it.
const EMAIL_PLACEHOLDER = 'you@company.com';

export function AccountDiscoveryScreen({
  onDiscover,
  initialEmail,
  onSelectTenant,
  notice,
}: {
  onDiscover: (email: string) => Promise<MobileApiResult<MobileTenantDiscovery>>;
  onSelectTenant: (input: { tenantId: string; tenantLabel: string; email: string }) => void;
  notice?: string;
  initialEmail?: string;
}) {
  const theme = useTheme();
  const [email, setEmail] = useState(initialEmail ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  // Transport failures and incomplete scans can be retried; definitive refusals or no-match answers cannot.
  const [canRetry, setCanRetry] = useState(false);
  const [incomplete, setIncomplete] = useState(false);
  const [tenants, setTenants] = useState<MobileTenantDiscovery['tenants']>([]);
  const discoveryRequest = useRef(0);

  useEffect(() => () => { discoveryRequest.current += 1; }, []);
  useEffect(() => {
    if (!initialEmail) return;
    changeEmail(initialEmail);
    void discover(initialEmail.trim());
  }, [initialEmail, onDiscover]);

  function changeEmail(value: string) {
    discoveryRequest.current += 1;
    setEmail(value);
    setBusy(false);
    setTenants([]);
    setIncomplete(false);
    setError(undefined);
    setCanRetry(false);
  }

  const trimmedEmail = email.trim();

  async function discover(address = trimmedEmail) {
    const request = ++discoveryRequest.current;
    // The results strip that appears on success used to render underneath the
    // Continue button, right where the keyboard was still covering it - the
    // owner saw no visible change and assumed the tap had done nothing.
    // Dismissing here clears that hiding place before the results ever draw.
    Keyboard.dismiss();
    setBusy(true);
    setIncomplete(false);
    setCanRetry(false);
    setError(undefined);
    const result = await onDiscover(address);
    if (request !== discoveryRequest.current) return;
    setBusy(false);
    if (!result.ok) {
      if (result.error.code === 'MOBILE_CONTEXT_CHANGED') return;
      // A transport failure ("could not reach the server") is a different
      // claim than "no account uses that address" - showing DISCOVERY_FAILURE
      // for both sent an owner on a weak connection off retyping an address
      // that was never wrong. The client already tells the two apart, in
      // result.error.retryable: a dropped, timed-out or overloaded request is
      // worth trying again, an outright refusal is not. That flag is what
      // chooses the sentence now - the server's own words never reach the
      // screen, because neither the owner nor anyone else can read them.
      setTenants([]);
      setCanRetry(result.error.retryable);
      setError(result.error.retryable ? CONNECTION_FAILURE : LOOKUP_FAILURE);
      return;
    }
    // A tenant with an empty id can never be signed into safely - an empty tenant
    // silently authenticates against the wrong realm - so it is filtered out here
    // rather than ever reaching a pressable choice.
    const usable = result.data.tenants.filter((tenant) => tenant.tenantId.trim().length > 0);
    const partial = Array.isArray(result.meta.warnings) && result.meta.warnings.some(warning => warning === 'discovery_incomplete' || warning === 'catalog_unavailable');
    if (usable.length === 0) {
      setTenants([]);
      // Only a complete empty answer establishes that no business matches.
      setCanRetry(partial);
      setError(partial ? 'We could not finish checking businesses for this login. Try again.' : DISCOVERY_FAILURE);
      return;
    }
    setIncomplete(partial);
    setCanRetry(partial);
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
        {notice ? <Text accessibilityRole="alert" style={{ color: theme.color.warning, fontFamily: theme.fontFamily.regular }}>{notice}</Text> : null}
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
          onChangeText={changeEmail}
          placeholder={EMAIL_PLACEHOLDER}
          value={email}
        />

        {/* A failed lookup with no retry left the owner nowhere to go but back
            into the field to guess a different address. "Try again" replays
            the same address - the right move when the phone, not the address,
            was the problem, and only then. Drawn for every error, it promised
            a way forward after a refusal and after an address nobody uses,
            where pressing it can only bring back the very same answer. */}
        {incomplete ? <Text accessibilityRole="alert" style={{ color: theme.color.warning, fontSize: theme.fontSize.body, fontFamily: theme.fontFamily.regular }}>{INCOMPLETE_DISCOVERY}</Text> : null}
        {(error || incomplete) && canRetry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Try again"
            onPress={() => void discover()}
            // An 18px line of text was the whole target, on the one screen an owner reaches
            // when something has already gone wrong. Every other link in this flow is a full
            // touch target; this one now is too.
            hitSlop={12}
            style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
          >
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
          onPress={() => void discover()}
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
