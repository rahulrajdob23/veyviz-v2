import React from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ImageStyle,
} from 'react-native';
import type { AuthSession } from '@veyviz/mobile-runtime';
import { privateAlertMediaCache } from './privateAlertMediaCache';

export function PrivateAlertImage(props: {
  alertId: string;
  path: string;
  session: AuthSession;
  accessibilityLabel: string;
  style?: StyleProp<ImageStyle>;
}) {
  const [state, setState] = React.useState<
    | { status: 'loading' }
    | { status: 'ready'; uri: string }
    | { status: 'error'; message: string; retryable: boolean }
  >({ status: 'loading' });
  const sequence = React.useRef(0);

  const load = React.useCallback(async () => {
    const current = ++sequence.current;
    setState({ status: 'loading' });
    const result = await privateAlertMediaCache.load({
      session: props.session,
      alertId: props.alertId,
      kind: 'preview',
      path: props.path,
    });
    if (current !== sequence.current) return;
    setState(
      result.ok
        ? { status: 'ready', uri: result.data.uri }
        : { status: 'error', message: result.error.message, retryable: result.error.retryable },
    );
  }, [props.alertId, props.path, props.session]);

  React.useEffect(() => {
    void load();
    return () => {
      sequence.current += 1;
    };
  }, [load]);

  if (state.status === 'ready') {
    return (
      <Image
        accessibilityLabel={props.accessibilityLabel}
        resizeMode="cover"
        source={{ uri: state.uri }}
        style={[styles.frame, props.style]}
      />
    );
  }
  return (
    <View
      accessibilityLabel={props.accessibilityLabel}
      style={[styles.frame, styles.state, props.style]}
    >
      {state.status === 'loading' ? (
        <ActivityIndicator color="#60a5fa" />
      ) : (
        <Text style={styles.message}>{state.message}</Text>
      )}
      {state.status === 'error' && state.retryable ? (
        <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.retry}>
          <Text style={styles.retryText}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    aspectRatio: 16 / 9,
    backgroundColor: '#111827',
    borderRadius: 10,
    overflow: 'hidden',
    width: '100%',
  },
  state: { alignItems: 'center', justifyContent: 'center', padding: 12 },
  message: { color: '#cbd5e1', textAlign: 'center' },
  retry: { marginTop: 8, padding: 8 },
  retryText: { color: '#60a5fa', fontWeight: '700' },
});
