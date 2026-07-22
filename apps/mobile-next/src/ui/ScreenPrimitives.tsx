import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { VeyvizText } from './VeyvizText';
import { colors, dimensions, radii, shadows, spacing } from './theme';

// React Native requires a static CommonJS asset reference for bundling local images.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const veyvizLogo = require('../../assets/branding/app-icon.png');

export function EntryScreen({ children }: { readonly children: ReactNode }) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.safeArea}
      >
        <ScrollView
          contentContainerStyle={styles.entryCanvas}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.entryContent}>
            <BrandHeader />
            {children}
            <SecurityFooter />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function ContentScreen({ children }: { readonly children: ReactNode }) {
  return <SafeAreaView style={styles.safeArea}>{children as never}</SafeAreaView>;
}

export function BrandHeader() {
  return (
    <View style={styles.identity}>
      <Image
        accessibilityLabel="Veyviz"
        resizeMode="contain"
        source={veyvizLogo}
        style={styles.logo}
      />
      <VeyvizText variant="headline" tone="accent" style={styles.brand}>
        VEYVIZ
      </VeyvizText>
      <VeyvizText variant="label" tone="secondary" style={styles.portalLabel}>
        SECURITY OPERATIONS CENTER PORTAL
      </VeyvizText>
    </View>
  );
}

export function SecurityFooter() {
  return (
    <View accessibilityLabel="Secure Veyviz connection" style={styles.securityFooter}>
      <View style={styles.statusDot} />
      <VeyvizText variant="label" tone="secondary">
        SECURE CONNECTION
      </VeyvizText>
    </View>
  );
}

export function ScreenCard({
  children,
  accent,
  style,
}: {
  readonly children: ReactNode;
  readonly accent?: 'primary' | 'warning' | 'critical';
  readonly style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        styles.card,
        accent === 'primary' && styles.primaryAccent,
        accent === 'warning' && styles.warningAccent,
        accent === 'critical' && styles.criticalAccent,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function ScreenHeading({ title, copy }: { readonly title: string; readonly copy: string }) {
  return (
    <View style={styles.heading}>
      <VeyvizText variant="headline" style={styles.headingText}>
        {title}
      </VeyvizText>
      <VeyvizText variant="bodyLarge" tone="secondary">
        {copy}
      </VeyvizText>
    </View>
  );
}

export function StateScreen({
  code,
  title,
  message,
  contextTitle,
  contextRows,
  primaryAction,
  secondaryAction,
  busy = false,
  tone = 'critical',
}: {
  readonly code: string;
  readonly title: string;
  readonly message: string;
  readonly contextTitle: string;
  readonly contextRows: readonly (readonly [string, string])[];
  readonly primaryAction: ReactNode;
  readonly secondaryAction?: ReactNode;
  readonly busy?: boolean;
  readonly tone?: 'critical' | 'warning';
}) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = width < 420 || fontScale >= 1.3;
  return (
    <ContentScreen>
      <ScrollView contentContainerStyle={styles.stateCanvas} showsVerticalScrollIndicator={false}>
        <View style={styles.stateContent}>
          <ScreenCard accent={tone}>
            <View
              accessible
              accessibilityLiveRegion="assertive"
              accessibilityRole="alert"
              style={styles.stateHero}
            >
              <View style={[styles.stateIcon, tone === 'warning' && styles.stateIconWarning]}>
                <VeyvizText variant="title" tone={tone}>
                  !
                </VeyvizText>
              </View>
              <VeyvizText variant="headline" style={styles.centerText}>
                {title}
              </VeyvizText>
              <VeyvizText variant="bodyLarge" tone="secondary" style={styles.centerText}>
                {message}
              </VeyvizText>
              <VeyvizText variant="label" tone="secondary">
                {code}
              </VeyvizText>
            </View>
          </ScreenCard>
          <ScreenCard>
            <VeyvizText variant="title">{contextTitle}</VeyvizText>
            {contextRows.map(([label, value]) => (
              <View key={label} style={styles.contextRow}>
                <VeyvizText variant="label" tone="secondary" style={styles.contextLabel}>
                  {label.toUpperCase()}
                </VeyvizText>
                <VeyvizText variant="label" style={styles.contextValue}>
                  {value}
                </VeyvizText>
              </View>
            ))}
          </ScreenCard>
          <View
            accessibilityState={{ busy }}
            style={[styles.stateActions, stacked && styles.stateActionsStacked]}
          >
            {secondaryAction}
            {primaryAction}
          </View>
        </View>
      </ScrollView>
    </ContentScreen>
  );
}

export function LoadingScreen({
  title,
  message,
}: {
  readonly title: string;
  readonly message: string;
}) {
  return (
    <ContentScreen>
      <View accessibilityLabel={title} style={styles.loadingCanvas}>
        <ScreenCard accent="primary" style={styles.loadingCard}>
          <ActivityIndicator color={colors.primary} size="large" />
          <VeyvizText variant="title" style={styles.centerText}>
            {title}
          </VeyvizText>
          <VeyvizText tone="secondary" style={styles.centerText}>
            {message}
          </VeyvizText>
        </ScreenCard>
      </View>
    </ContentScreen>
  );
}

const styles = StyleSheet.create({
  safeArea: { backgroundColor: colors.surfaceDim, flex: 1 },
  entryCanvas: { flexGrow: 1, justifyContent: 'center', padding: spacing.md },
  entryContent: {
    alignSelf: 'center',
    gap: spacing.lg,
    maxWidth: dimensions.contentMaxWidth,
    paddingVertical: spacing.lg,
    width: '100%',
  },
  identity: { alignItems: 'center' },
  logo: { height: 54, width: 54 },
  brand: { letterSpacing: 2, marginTop: spacing.xs },
  portalLabel: { letterSpacing: 1.1, marginTop: spacing.xs, textAlign: 'center' },
  securityFooter: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    paddingTop: spacing.sm,
  },
  statusDot: { backgroundColor: colors.success, borderRadius: radii.circle, height: 8, width: 8 },
  card: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.outlineVariant,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.md,
    padding: spacing.md,
    ...shadows.card,
  },
  primaryAccent: { borderLeftColor: colors.primaryContainer, borderLeftWidth: 4 },
  warningAccent: { borderLeftColor: colors.warning, borderLeftWidth: 4 },
  criticalAccent: { borderLeftColor: colors.critical, borderLeftWidth: 4 },
  heading: { gap: spacing.sm },
  headingText: { fontSize: 22, lineHeight: 30 },
  stateCanvas: { flexGrow: 1, justifyContent: 'center', padding: spacing.md },
  stateContent: {
    alignSelf: 'center',
    gap: spacing.md,
    maxWidth: dimensions.contentMaxWidth,
    width: '100%',
  },
  stateHero: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
  stateIcon: {
    alignItems: 'center',
    borderColor: colors.critical,
    borderRadius: radii.circle,
    borderWidth: 2,
    height: 52,
    justifyContent: 'center',
    width: 52,
  },
  stateIconWarning: { borderColor: colors.warning },
  centerText: { textAlign: 'center' },
  contextRow: {
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
  },
  contextLabel: { flex: 1 },
  contextValue: { flex: 1, textAlign: 'right' },
  stateActions: { flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end' },
  stateActionsStacked: { flexDirection: 'column-reverse' },
  loadingCanvas: { flex: 1, justifyContent: 'center', padding: spacing.md },
  loadingCard: {
    alignItems: 'center',
    alignSelf: 'center',
    maxWidth: dimensions.contentMaxWidth,
    paddingVertical: spacing.lg,
    width: '100%',
  },
});
