import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, SafeAreaView, StatusBar, StyleSheet } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import {
  START_SCREEN_ID,
  getScreen,
  getScreenActions,
  resolveBottomTab,
} from './src/stitch/screenRegistry';
import { buildExactScreenSource, buildNavigationBridgeScript } from './src/stitch/screenHost';
import type { ScreenId, VeyvizWebViewMessage } from './src/stitch/types';

export default function App() {
  const [screenId, setScreenId] = useState<ScreenId>(START_SCREEN_ID);
  const historyRef = useRef<ScreenId[]>([]);

  const screen = getScreen(screenId);
  const webViewSource = useMemo(() => buildExactScreenSource(screen), [screen]);
  const injectedJavaScript = useMemo(
    () => buildNavigationBridgeScript(getScreenActions(screenId)),
    [screenId],
  );

  const navigate = (target: ScreenId) => {
    historyRef.current = [...historyRef.current, screenId];
    setScreenId(target);
  };

  const goBack = () => {
    const previous = historyRef.current.at(-1);
    if (previous) {
      historyRef.current = historyRef.current.slice(0, -1);
      setScreenId(previous);
      return true;
    }

    const tabRoot = resolveBottomTab(screenId);
    if (tabRoot && tabRoot !== screenId) {
      setScreenId(tabRoot);
      return true;
    }

    if (screenId !== START_SCREEN_ID) {
      setScreenId(START_SCREEN_ID);
      return true;
    }

    return false;
  };

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => subscription.remove();
  }, [screenId]);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as VeyvizWebViewMessage;

      if (message.type === 'navigate') {
        navigate(message.target);
        return;
      }

      if (message.type === 'back') {
        goBack();
        return;
      }

      if (message.type === 'disabled') {
        Alert.alert('Backend pending', message.reason ?? 'This action is intentionally disabled in Phase 1.');
      }
    } catch {
      // Ignore non-Veyviz messages from the exact Stitch screen.
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" />
      <WebView
        key={screenId}
        originWhitelist={['*']}
        source={webViewSource}
        injectedJavaScript={injectedJavaScript}
        onMessage={handleMessage}
        javaScriptEnabled
        domStorageEnabled
        bounces={false}
        allowsBackForwardNavigationGestures
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        style={styles.webView}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  webView: {
    flex: 1,
  },
});
