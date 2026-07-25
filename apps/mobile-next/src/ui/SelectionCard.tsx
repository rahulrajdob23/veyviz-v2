import type { ComponentProps } from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { VeyvizText } from './VeyvizText';
import { colors, dimensions, radii, spacing } from './theme';

/**
 * Selection/site picker row. The active choice is marked with a blue checkmark
 * on the trailing edge, per the Vigilant Guard picker; unselected rows keep an
 * empty outline so the column of indicators stays scannable.
 */
export function SelectionCard({
  title,
  subtitle,
  meta,
  icon,
  selected,
  onPress,
}: {
  readonly title: string;
  readonly subtitle?: string;
  /** Operational metadata (ids, counts) rendered in the monospaced face. */
  readonly meta?: string;
  readonly icon?: ComponentProps<typeof MaterialIcons>['name'];
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={[title, subtitle, selected ? 'Selected' : 'Not selected']
        .filter(Boolean)
        .join('. ')}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.card, selected && styles.selected, pressed && styles.pressed]}
    >
      {icon ? (
        <MaterialIcons
          color={selected ? colors.primaryContainer : colors.textSecondary}
          name={icon}
          size={22}
        />
      ) : null}
      <View style={styles.copy}>
        <VeyvizText variant="bodyLarge" style={styles.title}>
          {title}
        </VeyvizText>
        {meta ? (
          <VeyvizText variant="label" tone="secondary">
            {meta}
          </VeyvizText>
        ) : null}
        {subtitle ? (
          <VeyvizText variant="label" tone="secondary">
            {subtitle}
          </VeyvizText>
        ) : null}
      </View>
      <View style={[styles.check, selected && styles.checkSelected]}>
        {selected ? <MaterialIcons color={colors.primaryContainer} name="check" size={16} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 62,
    padding: spacing.sm,
  },
  selected: { borderColor: colors.primaryContainer, borderLeftWidth: 3 },
  pressed: { backgroundColor: colors.surfaceContainerHigh },
  check: {
    alignItems: 'center',
    borderColor: colors.outline,
    borderRadius: radii.circle,
    borderWidth: 1,
    height: dimensions.minimumTouchTarget / 2,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget / 2,
  },
  checkSelected: { borderColor: colors.primaryContainer },
  copy: { flex: 1, gap: 3 },
  title: { fontWeight: '600' },
});
