import type { ReactNode } from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  View,
  type ImageSourcePropType,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { borders, colors, radii, spacing, type ThemeColor } from '../theme';
import { StatusIndicator } from './StatusIndicator';
import { VeyvizText } from './VeyvizText';

export interface MediaCardProps extends Omit<PressableProps, 'children' | 'style'> {
  readonly title: string;
  readonly subtitle?: string;
  readonly source?: ImageSourcePropType;
  readonly imageAccessibilityLabel?: string;
  readonly imageFallback?: ReactNode;
  readonly statusLabel?: string;
  readonly statusTone?: Extract<ThemeColor, 'success' | 'warning' | 'critical' | 'textSecondary'>;
  readonly timestamp?: string;
  readonly metadata?: ReactNode;
  readonly actions?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
}

export function MediaCard({
  title,
  subtitle,
  source,
  imageAccessibilityLabel = title,
  imageFallback,
  statusLabel,
  statusTone = 'success',
  timestamp,
  metadata,
  actions,
  disabled = false,
  style,
  ...pressableProps
}: MediaCardProps) {
  return (
    <Pressable
      {...pressableProps}
      accessibilityLabel={title}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      style={({ pressed }) => [
        styles.container,
        statusLabel ? { borderLeftColor: colors[statusTone] } : undefined,
        pressed ? styles.pressed : undefined,
        disabled ? styles.disabled : undefined,
        style,
      ]}
    >
      <View style={styles.media}>
        {source ? (
          <Image accessibilityLabel={imageAccessibilityLabel} resizeMode="cover" source={source} style={styles.image} />
        ) : (
          <View style={styles.fallback}>{imageFallback}</View>
        )}
      </View>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <VeyvizText variant="bodyLg" color="textPrimary" weight="600" numberOfLines={2} style={styles.title}>
            {title}
          </VeyvizText>
          {timestamp ? (
            <VeyvizText variant="monoLabelSm" color="textSecondary" numberOfLines={1}>
              {timestamp}
            </VeyvizText>
          ) : null}
        </View>
        {subtitle ? (
          <VeyvizText variant="bodyMd" color="textSecondary" numberOfLines={2}>
            {subtitle}
          </VeyvizText>
        ) : null}
        {statusLabel ? <StatusIndicator label={statusLabel} tone={statusTone} uppercase /> : null}
        {metadata}
        {actions ? <View style={styles.actions}>{actions}</View> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderLeftWidth: borders.critical,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    overflow: 'hidden',
  },
  media: {
    aspectRatio: 16 / 9,
    backgroundColor: colors.surfaceContainerLowest,
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: borders.hairline,
    width: '100%',
  },
  image: {
    height: '100%',
    width: '100%',
  },
  fallback: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  body: {
    gap: spacing.unit,
    padding: spacing.sm,
  },
  titleRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.stackSm,
    justifyContent: 'space-between',
  },
  title: {
    flex: 1,
    minWidth: 0,
  },
  actions: {
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    marginTop: spacing.unit,
    paddingTop: spacing.stackSm,
  },
  pressed: {
    opacity: 0.86,
  },
  disabled: {
    opacity: 0.5,
  },
});
