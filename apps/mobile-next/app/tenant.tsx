import { useState } from 'react';
import {
  ActivityIndicator,
  Button,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useTenantDiscovery } from '../src/providers/TenantProvider';

export default function TenantScreen() {
  const router = useRouter();
  const { status, tenants, selectedTenantId, error, discover, selectTenant } = useTenantDiscovery();
  const [email, setEmail] = useState('');
  const loading = status === 'loading';

  const continueToSignIn = () => {
    if (!selectedTenantId) return;
    router.replace('/login');
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Find your Veyviz account</Text>
      <Text style={styles.copy}>
        Enter your work email to see the accounts you are allowed to sign in to.
      </Text>
      <TextInput
        accessibilityLabel="Work email"
        autoCapitalize="none"
        autoComplete="email"
        editable={!loading}
        keyboardType="email-address"
        onChangeText={setEmail}
        onSubmitEditing={() => void discover(email)}
        placeholder="name@company.com"
        returnKeyType="search"
        style={styles.input}
        value={email}
      />
      {loading ? (
        <ActivityIndicator />
      ) : (
        <Button title="Find my account" onPress={() => void discover(email)} />
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {tenants.map((tenant) => (
        <Pressable
          accessibilityRole="button"
          key={tenant.tenantId}
          onPress={() => selectTenant(tenant.tenantId)}
          style={[styles.row, selectedTenantId === tenant.tenantId && styles.selected]}
        >
          <Text style={styles.rowTitle}>{tenant.displayLabel}</Text>
          <Text style={styles.rowHint}>
            {selectedTenantId === tenant.tenantId ? 'Selected account' : 'Select account'}
          </Text>
        </Pressable>
      ))}
      {selectedTenantId ? <Button title="Continue to sign in" onPress={continueToSignIn} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: 16, justifyContent: 'center', padding: 24 },
  title: { fontSize: 24, fontWeight: '700' },
  copy: { color: '#4b5563' },
  input: { borderColor: '#9ca3af', borderRadius: 8, borderWidth: 1, padding: 12 },
  error: { color: '#b91c1c' },
  row: { borderColor: '#d1d5db', borderRadius: 8, borderWidth: 1, gap: 4, padding: 14 },
  selected: { borderColor: '#2563eb', borderWidth: 2 },
  rowTitle: { fontSize: 16, fontWeight: '600' },
  rowHint: { color: '#4b5563', fontSize: 12 },
});
