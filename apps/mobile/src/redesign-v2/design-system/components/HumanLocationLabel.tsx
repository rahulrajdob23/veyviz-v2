import React from 'react';
import { Text } from 'react-native';

import { useTheme } from '../theme';

// Renders only the human names supplied. Never falls back to an identifier.
export function HumanLocationLabel({
  site,
  floor,
  zone,
}: {
  site: string;
  floor?: string;
  zone?: string;
}) {
  const theme = useTheme();
  const chain = [site, floor, zone].filter((part): part is string => Boolean(part && part.trim()));
  return (
    <Text
      numberOfLines={2}
      style={{
        color: theme.color.text2,
        fontSize: theme.fontSize.label,
        fontFamily: theme.fontFamily.regular,
      }}
    >
      {chain.join(' \u00B7 ')}
    </Text>
  );
}
