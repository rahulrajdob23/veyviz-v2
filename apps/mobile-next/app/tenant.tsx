import { useEffect, useState } from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { useMobileSession } from '../src/providers/SessionProvider';
import { useTenantDiscovery } from '../src/providers/TenantProvider';
import {
  ActionButton,
  EntryScreen,
  ScreenCard,
  ScreenHeading,
  SelectionCard,
  TextField,
  VeyvizText,
  colors,
  spacing,
} from '../src/ui';

export default function TenantScreen() {
  const router = useRouter();
  const mobileSession = useMobileSession();
  const { status, tenants, selectedTenantId, error, discover, selectTenant } = useTenantDiscovery();
  const [email, setEmail] = useState('');
  const loading = status === 'loading';

  useEffect(() => {
    if (status === 'ready' && tenants.length === 1 && selectedTenantId) {
      router.replace('/login');
    }
  }, [router, selectedTenantId, status, tenants.length]);

  if (mobileSession.status === 'authenticated') return <Redirect href="/" />;

  const continueToSignIn = () => {
    if (!selectedTenantId) return;
    router.replace('/login');
  };

  return (
    <EntryScreen>
      <ScreenCard accent="primary">
        <ScreenHeading
          copy="Enter your work email to continue to secure sign-in."
          title="Sign in to Veyviz"
        />
        <TextField
          accessibilityLabel="Work email"
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          editable={!loading}
          errorMessage={error ?? undefined}
          icon="alternate-email"
          importantForAutofill="noExcludeDescendants"
          keyboardType="email-address"
          label="Work email"
          onChangeText={setEmail}
          onSubmitEditing={loading ? undefined : () => void discover(email)}
          placeholder="name@company.com"
          returnKeyType="search"
          textContentType="none"
          value={email}
        />
        <ActionButton
          icon="arrow-forward"
          label="Continue"
          loading={loading}
          onPress={() => void discover(email)}
        />
      </ScreenCard>

      {tenants.length > 0 ? (
        <ScreenCard>
          <View style={styles.listHeading}>
            <VeyvizText variant="label" tone="secondary" style={styles.uppercase}>
              Authorized workspaces
            </VeyvizText>
            <VeyvizText tone="secondary">
              This account can access more than one workspace.
            </VeyvizText>
          </View>
          <View accessibilityLabel="Authorized workspaces" style={styles.workspaceList}>
            {tenants.map((tenant) => (
              <SelectionCard
                icon="business"
                key={tenant.tenantId}
                onPress={() => selectTenant(tenant.tenantId)}
                selected={selectedTenantId === tenant.tenantId}
                subtitle={
                  selectedTenantId === tenant.tenantId ? 'Selected account' : 'Select account'
                }
                title={tenant.displayLabel}
              />
            ))}
          </View>
          <ActionButton
            disabled={!selectedTenantId}
            icon="arrow-forward"
            label="Continue to secure sign-in"
            onPress={continueToSignIn}
          />
        </ScreenCard>
      ) : null}

      <View style={styles.privacy}>
        <MaterialIcons color={colors.primary} name="lock" size={16} style={styles.lockMark} />
        <VeyvizText tone="secondary" style={styles.privacyCopy}>
          Your email is used only to find the workspaces you are allowed to sign in to.
        </VeyvizText>
      </View>
    </EntryScreen>
  );
}

const styles = StyleSheet.create({
  listHeading: { gap: spacing.xs },
  uppercase: { letterSpacing: 0.6, textTransform: 'uppercase' },
  workspaceList: { gap: spacing.sm },
  privacy: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  lockMark: { marginTop: 2 },
  privacyCopy: { flex: 1 },
});
