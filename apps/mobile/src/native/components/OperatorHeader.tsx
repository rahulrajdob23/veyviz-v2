import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { borders, colors, dimensions, spacing } from '../theme';
import { VeyvizText } from './VeyvizText';

export interface OperatorHeaderProps {
  readonly title: string;
  readonly leading?: ReactNode;
  readonly actions?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
}

export function OperatorHeader({ title, leading, actions, style }: OperatorHeaderProps) {
  return (
    <View accessibilityRole="header" style={[styles.container, style]}>
      <View style={styles.identity}>
        {leading}
        <VeyvizText variant="headlineLgMobile" color="primary" numberOfLines={2} style={styles.title}>
          {title}
        </VeyvizText>
      </View>
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderBottomColor: colors.outlineVariant,
    borderBottomWidth: borders.hairline,
    flexDirection: 'row',
    minHeight: dimensions.appBarHeight,
    justifyContent: 'space-between',
    paddingHorizontal: spacing.gutterMobile,
    paddingVertical: spacing.unit,
    width: '100%',
  },
  identity: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing.stackSm,
    minWidth: 0,
  },
  title: {
    flexShrink: 1,
  },
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.unit,
  },
});
