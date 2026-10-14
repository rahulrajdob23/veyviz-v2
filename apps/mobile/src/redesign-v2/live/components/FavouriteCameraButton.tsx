import React from 'react';
import { Pressable, Text } from 'react-native';
import { useTheme } from '../../design-system/theme';

export function FavouriteCameraButton({ name, selected, pending, loading = false, compact = false, disabled, onPress }: {
  name: string; selected: boolean | null; pending: boolean; loading?: boolean; compact?: boolean; disabled?: boolean; onPress: () => void;
}) {
  const theme = useTheme();
  const unavailable = selected === null;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={`${name}. ${pending ? 'Saving favourite' : loading ? 'Loading favourites' : unavailable ? 'Favourites unavailable' : selected ? 'Remove from favourites' : 'Add to favourites'}`}
      accessibilityState={{ checked: selected ?? undefined, busy: pending || loading, disabled: disabled || unavailable || pending }}
      disabled={disabled || unavailable || pending}
      onPress={onPress}
      style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: compact ? 'center' : undefined, paddingHorizontal: compact ? 0 : theme.spacing.sm }}
    >
      <Text style={{ color: selected ? theme.color.primary : theme.color.text2, opacity: compact && unavailable ? 0.45 : 1, fontSize: compact ? theme.fontSize.section : theme.fontSize.label, fontFamily: theme.fontFamily.medium }}>
        {compact ? (pending || loading ? '…' : selected ? '★' : '☆') : pending ? 'Saving…' : loading ? 'Loading favourites…' : unavailable ? 'Favourite unavailable' : selected ? '★ Favourite' : '☆ Add favourite'}
      </Text>
    </Pressable>
  );
}
