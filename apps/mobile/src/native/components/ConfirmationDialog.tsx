import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  findNodeHandle,
  Modal,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

import { colors, dimensions, radii, spacing } from '../theme';
import { ActionButton } from './ActionButton';
import { VeyvizText } from './VeyvizText';

export interface ConfirmationDialogProps {
  readonly visible: boolean;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly destructive?: boolean;
  readonly busy?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function ConfirmationDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmationDialogProps) {
  const titleRef = useRef<View>(null);
  const { width, fontScale } = useWindowDimensions();
  const [reduceMotion, setReduceMotion] = useState(false);
  const stacked = width < 390 || fontScale >= 1.3;

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <Modal
      animationType={reduceMotion ? 'none' : 'fade'}
      onRequestClose={() => {
        if (!busy) onCancel();
      }}
      onShow={() => {
        const node = findNodeHandle(titleRef.current);
        if (node) AccessibilityInfo.setAccessibilityFocus(node);
      }}
      presentationStyle="overFullScreen"
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View
        accessibilityViewIsModal
        importantForAccessibility="yes"
        style={styles.backdrop}
        testID="confirmation-dialog"
      >
        <View style={styles.dialog}>
          <View
            accessible
            accessibilityLiveRegion="assertive"
            accessibilityRole="alert"
            ref={titleRef}
          >
            <VeyvizText variant="headlineLgMobile" color="textPrimary" weight="700">
              {title}
            </VeyvizText>
          </View>
          <ScrollView contentContainerStyle={styles.messageContent} showsVerticalScrollIndicator>
            <VeyvizText color="textSecondary">{message}</VeyvizText>
          </ScrollView>
          <View style={[styles.actions, stacked && styles.actionsStacked]} testID="confirmation-dialog.actions">
            <ActionButton
              disabled={busy}
              fullWidth={stacked}
              label={cancelLabel}
              onPress={onCancel}
              testID="confirmation-dialog.cancel"
              variant="secondary"
            />
            <ActionButton
              fullWidth={stacked}
              label={confirmLabel}
              loading={busy}
              onPress={onConfirm}
              testID="confirmation-dialog.confirm"
              variant={destructive ? 'danger' : 'primary'}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    alignItems: 'center',
    backgroundColor: colors.scrim,
    flex: 1,
    justifyContent: 'center',
    padding: spacing.gutterMobile,
  },
  dialog: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.outlineVariant,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.stackMd,
    maxHeight: '86%',
    maxWidth: 520,
    padding: spacing.stackLg,
    width: '100%',
  },
  messageContent: { paddingBottom: spacing.unit },
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackSm,
    justifyContent: 'flex-end',
    minHeight: dimensions.minimumTouchTarget,
  },
  actionsStacked: { alignItems: 'stretch', flexDirection: 'column-reverse' },
});

export default ConfirmationDialog;
