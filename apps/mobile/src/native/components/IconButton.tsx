import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { colors, dimensions, radii } from '../theme';

export interface IconButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  readonly icon: ReactNode;
  readonly accessibilityLabel: string;
  readonly selected?: boolean;
  readonly notification?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}

export function IconButton({
  icon,
  accessibilityLabel,
  selected = false,
  notification = false,
  disabled = false,
  style,
  ...pressableProps
}: IconButtonProps) {
  return (
    <Pressable
      {...pressableProps}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: Boolean(disabled) }}
      disabled={disabled}
      style={({ pressed }) => [
        styles.base,
        selected ? styles.selected : undefined,
        pressed ? styles.pressed : undefined,
        disabled ? styles.disabled : undefined,
        style,
      ]}
    >
      {icon}
      {notification ? <ReactNativeNotificationDot /> : null}
    </Pressable>
  );
}

function ReactNativeNotificationDot() {
  return <View pointerEvents="none" style={styles.notificationDot} />;
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    height: dimensions.iconButton,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
    position: 'relative',
    width: dimensions.iconButton,
  },
  selected: {
    backgroundColor: colors.surfaceVariant,
    borderRadius: radii.full,
  },
  notificationDot: {
    backgroundColor: colors.critical,
    borderColor: colors.surfaceContainer,
    borderRadius: radii.circle,
    borderWidth: 2,
    height: dimensions.statusDot,
    position: 'absolute',
    right: 7,
    top: 7,
    width: dimensions.statusDot,
  },
  pressed: {
    opacity: 0.72,
  },
  disabled: {
    opacity: 0.5,
  },
});
