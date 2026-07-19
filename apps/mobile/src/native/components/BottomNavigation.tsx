import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { borders, colors, dimensions, spacing } from '../theme';
import { VeyvizText } from './VeyvizText';

export interface BottomNavigationItem<T extends string> {
  readonly key: T;
  readonly label: string;
  readonly icon: ReactNode;
  readonly selectedIcon?: ReactNode;
  readonly badge?: boolean;
}

export interface BottomNavigationProps<T extends string> {
  readonly items: readonly BottomNavigationItem<T>[];
  readonly selectedKey: T;
  readonly onSelect: (key: T) => void;
  readonly style?: StyleProp<ViewStyle>;
}

export function BottomNavigation<T extends string>({
  items,
  selectedKey,
  onSelect,
  style,
}: BottomNavigationProps<T>) {
  return (
    <View accessibilityRole="tablist" style={[styles.container, style]}>
      {items.map((item) => {
        const selected = item.key === selectedKey;
        return (
          <Pressable
            key={item.key}
            accessibilityLabel={item.label}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onSelect(item.key)}
            style={({ pressed }) => [styles.item, pressed ? styles.pressed : undefined]}
          >
            <View style={[styles.iconWrap, selected && styles.selectedIconWrap]}>
              {selected && item.selectedIcon ? item.selectedIcon : item.icon}
              {item.badge ? <View style={styles.badge} /> : null}
            </View>
            <VeyvizText
              variant="monoLabelSm"
              color={selected ? 'primary' : 'textSecondary'}
              numberOfLines={2}
            >
              {item.label}
            </VeyvizText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderTopColor: colors.outlineVariant,
    borderTopWidth: borders.hairline,
    flexDirection: 'row',
    minHeight: dimensions.bottomNavHeight,
    justifyContent: 'space-around',
    paddingHorizontal: spacing.stackSm,
    paddingVertical: spacing.unit,
    width: '100%',
  },
  item: {
    alignItems: 'center',
    flex: 1,
    gap: spacing.half,
    minHeight: dimensions.bottomNavHeight,
    justifyContent: 'center',
    minWidth: 0,
  },
  iconWrap: {
    alignItems: 'center',
    height: 24,
    justifyContent: 'center',
    position: 'relative',
    width: 28,
  },
  selectedIconWrap: {
    backgroundColor: colors.primaryMuted,
    borderRadius: 16,
    height: 30,
    width: 56,
  },
  badge: {
    backgroundColor: colors.critical,
    borderColor: colors.surfaceContainer,
    borderRadius: dimensions.statusDot,
    borderWidth: 1,
    height: 7,
    position: 'absolute',
    right: 0,
    top: 0,
    width: 7,
  },
  pressed: {
    opacity: 0.68,
  },
});
