import { Pressable, StyleSheet, View } from 'react-native';
import { VeyvizText } from './VeyvizText';
import { colors, dimensions, radii, spacing } from './theme';

export function SelectionCard({
  title,
  subtitle,
  selected,
  onPress,
}: {
  readonly title: string;
  readonly subtitle?: string;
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
      <View style={[styles.radio, selected && styles.radioSelected]}>
        {selected ? <View style={styles.radioDot} /> : null}
      </View>
      <View style={styles.copy}>
        <VeyvizText variant="bodyLarge" style={styles.title}>
          {title}
        </VeyvizText>
        {subtitle ? (
          <VeyvizText variant="label" tone="secondary">
            {subtitle}
          </VeyvizText>
        ) : null}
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
  selected: { borderColor: colors.primary, borderLeftWidth: 3 },
  pressed: { backgroundColor: colors.surfaceContainerHigh },
  radio: {
    alignItems: 'center',
    borderColor: colors.outline,
    borderRadius: radii.circle,
    borderWidth: 2,
    height: dimensions.minimumTouchTarget / 2,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget / 2,
  },
  radioSelected: { borderColor: colors.primary },
  radioDot: { backgroundColor: colors.primary, borderRadius: radii.circle, height: 10, width: 10 },
  copy: { flex: 1, gap: 3 },
  title: { fontWeight: '600' },
});
