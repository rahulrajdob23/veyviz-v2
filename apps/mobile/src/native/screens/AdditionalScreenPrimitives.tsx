import type { ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { MaterialIcon, VeyvizText } from '../components';
import { borders, colors, dimensions, radii, spacing } from '../theme';

export function AdditionalScreenLayout(props: {
  readonly title: string;
  readonly subtitle?: string;
  readonly onBack: () => void;
  readonly headerAction?: ReactNode;
  readonly children: ReactNode;
  readonly contentStyle?: StyleProp<ViewStyle>;
  readonly scrollEnabled?: boolean;
}) {
  const { width, fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.15 || width <= 360;
  const tablet = width >= 768;
  return (
    <View style={styles.screen}>
      <View style={[styles.header, largeText && styles.headerLargeText]}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={8}
          onPress={props.onBack}
          style={styles.iconButton}
        >
          <MaterialIcon name="arrow-back" size={26} tone="primary" />
        </Pressable>
        <View style={styles.headerCopy}>
          <VeyvizText variant="headlineLgMobile" color="textPrimary" weight="700">
            {props.title}
          </VeyvizText>
          {props.subtitle ? (
            <VeyvizText variant="monoLabelSm" color="textSecondary">
              {props.subtitle}
            </VeyvizText>
          ) : null}
        </View>
        {props.headerAction ?? <View style={styles.iconButton} />}
      </View>
      {props.scrollEnabled === false ? (
        <View style={[styles.flexContent, tablet && styles.tabletContent, props.contentStyle]}>
          {props.children}
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[
            styles.content,
            tablet && styles.tabletContent,
            props.contentStyle,
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {props.children}
        </ScrollView>
      )}
    </View>
  );
}

export function ScreenCard(props: {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly accent?: 'primary' | 'critical' | 'warning' | 'success';
}) {
  return (
    <View
      style={[styles.card, props.accent ? styles[`${props.accent}Accent`] : undefined, props.style]}
    >
      {props.children}
    </View>
  );
}

export function ScreenSectionTitle(props: {
  readonly title: string;
  readonly icon?: string;
  readonly trailing?: ReactNode;
}) {
  return (
    <View style={styles.sectionTitle}>
      {props.icon ? <MaterialIcon name={props.icon} size={21} tone="primary" /> : null}
      <VeyvizText
        variant="headlineLgMobile"
        color="textPrimary"
        weight="700"
        style={styles.sectionTitleText}
      >
        {props.title}
      </VeyvizText>
      {props.trailing}
    </View>
  );
}

export function ScreenRow(props: {
  readonly icon: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly value?: string;
  readonly onPress?: () => void;
  readonly critical?: boolean;
  readonly trailing?: ReactNode;
}) {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.5;
  const content = (
    <>
      <View style={styles.rowIcon}>
        <MaterialIcon
          name={props.icon}
          size={22}
          tone={props.critical ? 'critical' : 'textSecondary'}
        />
      </View>
      <View style={styles.rowCopy}>
        <VeyvizText variant="bodyLg" color={props.critical ? 'error' : 'textPrimary'} weight="600">
          {props.title}
        </VeyvizText>
        {props.subtitle ? <VeyvizText color="textSecondary">{props.subtitle}</VeyvizText> : null}
      </View>
      {props.value ? (
        <VeyvizText variant="monoLabelLg" color="textSecondary" style={styles.rowValue}>
          {props.value}
        </VeyvizText>
      ) : null}
      <View style={styles.rowTrailing}>
        {props.trailing ??
          (props.onPress ? (
            <MaterialIcon name="chevron-right" size={22} tone="textSecondary" />
          ) : null)}
      </View>
    </>
  );
  return props.onPress ? (
    <Pressable
      accessibilityLabel={[props.title, props.subtitle, props.value].filter(Boolean).join('. ')}
      accessibilityRole="button"
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.row,
        largeText && styles.rowLargeText,
        pressed && styles.pressed,
      ]}
    >
      {content}
    </Pressable>
  ) : (
    <View style={[styles.row, largeText && styles.rowLargeText]}>{content}</View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  header: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: borders.hairline,
    flexDirection: 'row',
    minHeight: dimensions.appBarHeight,
    paddingHorizontal: spacing.stackSm,
  },
  headerLargeText: { alignItems: 'flex-start', paddingVertical: spacing.stackSm },
  headerCopy: { flex: 1, minWidth: 0, paddingHorizontal: spacing.stackSm },
  iconButton: {
    alignItems: 'center',
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  content: { gap: spacing.stackMd, padding: spacing.gutterMobile, paddingBottom: spacing.xl },
  flexContent: { flex: 1, minHeight: 0 },
  tabletContent: { alignSelf: 'center', maxWidth: 760, width: '100%' },
  card: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.outlineVariant,
    borderRadius: radii.xl,
    borderWidth: borders.hairline,
    gap: spacing.stackMd,
    overflow: 'hidden',
    padding: spacing.stackMd,
  },
  primaryAccent: { borderLeftColor: colors.primaryContainer, borderLeftWidth: borders.critical },
  criticalAccent: { borderLeftColor: colors.critical, borderLeftWidth: borders.critical },
  warningAccent: { borderLeftColor: colors.warning, borderLeftWidth: borders.critical },
  successAccent: { borderLeftColor: colors.success, borderLeftWidth: borders.critical },
  sectionTitle: { alignItems: 'center', flexDirection: 'row', gap: spacing.stackSm },
  sectionTitleText: { flex: 1 },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: 62,
    paddingHorizontal: spacing.stackSm,
    paddingVertical: spacing.stackSm,
  },
  rowIcon: { alignItems: 'center', justifyContent: 'center', width: 32 },
  rowCopy: { flex: 1, minWidth: 0 },
  rowValue: { flexShrink: 1, maxWidth: '40%', textAlign: 'right' },
  rowLargeText: { alignItems: 'flex-start' },
  rowTrailing: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
  },
  pressed: { backgroundColor: colors.surfaceContainerHigh },
});
