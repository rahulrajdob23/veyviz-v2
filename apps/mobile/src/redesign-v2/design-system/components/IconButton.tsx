import React from 'react';
import { Pressable } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../theme';

// accessibilityLabel is required, never optional - every icon must announce a name.
export function IconButton({
  icon,
  accessibilityLabel,
  onPress,
}: {
  icon: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => ({
        width: theme.touch.minimum,
        height: theme.touch.minimum,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: theme.radius.pill,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <MaterialIcons name={icon as never} size={22} color={theme.color.text2} />
    </Pressable>
  );
}
