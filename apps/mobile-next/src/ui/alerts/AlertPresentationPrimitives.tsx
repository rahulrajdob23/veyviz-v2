import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

export type AlertSeverity = 'info' | 'low' | 'medium' | 'high' | 'critical';

export function AlertTopBar(props: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  onFilters?: () => void;
  filtersOpen?: boolean;
}) {
  return (
    <View style={styles.topBar}>
      {props.onBack ? (
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          onPress={props.onBack}
          style={styles.iconButton}
        >
          <MaterialIcons color={palette.primary} name="arrow-back" size={24} />
        </Pressable>
      ) : (
        <View style={styles.shield}>
          <MaterialIcons color={palette.primary} name="shield" size={23} />
        </View>
      )}
      <View style={styles.titleCopy}>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {props.title}
        </Text>
        {props.subtitle ? (
          <Text numberOfLines={1} style={styles.subtitle}>
            {props.subtitle}
          </Text>
        ) : null}
      </View>
      {props.onFilters ? (
        <Pressable
          accessibilityLabel={props.filtersOpen ? 'Close alert filters' : 'Open alert filters'}
          accessibilityRole="button"
          onPress={props.onFilters}
          style={styles.iconButton}
        >
          <MaterialIcons
            color={props.filtersOpen ? palette.primary : palette.muted}
            name="filter-list"
            size={24}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

export function SeveritySummary(props: {
  rows: ReadonlyArray<{ severity: string; count?: number }>;
  total?: number;
  selected?: string;
  onSelect(severity?: string): void;
}) {
  const ordered = ['critical', 'high', 'medium'] as const;
  return (
    <View accessibilityLabel="Alert severity summary" style={styles.summary}>
      {ordered.map((severity) => {
        const row = props.rows.find((item) => item.severity.toLowerCase() === severity);
        const selected = props.selected === severity;
        return (
          <Pressable
            accessibilityLabel={`${sentenceCase(severity)} alerts${row?.count === undefined ? '' : ` ${row.count}`}`}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            key={severity}
            onPress={() => props.onSelect(selected ? undefined : severity)}
            style={[styles.summaryCard, selected && { borderColor: severityColor(severity) }]}
          >
            <Text style={styles.summaryLabel}>{sentenceCase(severity)}</Text>
            <View style={styles.summaryCountRow}>
              <Text style={[styles.summaryCount, { color: severityColor(severity) }]}>
                {row?.count ?? '—'}
              </Text>
              <Text style={styles.summaryActive}>ACTIVE</Text>
            </View>
          </Pressable>
        );
      })}
      {props.total !== undefined ? (
        <Text accessibilityLabel={`Total alerts ${props.total}`} style={styles.total}>
          {props.total} TOTAL
        </Text>
      ) : null}
    </View>
  );
}

export function AlertSection(props: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {props.title.toUpperCase()}
      </Text>
      {props.children}
    </View>
  );
}

export function AlertMediaMessage(props: { message: string; tone?: 'normal' | 'error' }) {
  return (
    <View accessibilityLabel="Alert evidence state" style={styles.mediaState}>
      <MaterialIcons
        color={props.tone === 'error' ? palette.critical : palette.muted}
        name="perm-media"
        size={34}
      />
      <Text style={props.tone === 'error' ? styles.mediaError : styles.mediaMessage}>
        {props.message}
      </Text>
    </View>
  );
}

export function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  return (
    <Text
      style={[
        styles.badge,
        { color: severityColor(severity), borderColor: severityColor(severity) },
      ]}
    >
      {severity.toUpperCase()}
    </Text>
  );
}

export function severityColor(severity: string) {
  if (severity === 'critical') return palette.critical;
  if (severity === 'high') return palette.high;
  if (severity === 'medium') return palette.warning;
  return palette.primary;
}
function sentenceCase(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
export const alertPalette = {
  background: '#0B0E11',
  surface: '#1D2023',
  surfaceLow: '#191C1F',
  surfaceHigh: '#272A2E',
  border: '#30363D',
  text: '#F0F6FC',
  muted: '#8B949E',
  primary: '#A2C9FF',
  critical: '#F85149',
  high: '#FB923C',
  warning: '#E3B341',
  success: '#3FB950',
  onPrimary: '#003A6B',
};
const palette = alertPalette;
const styles = StyleSheet.create({
  topBar: {
    alignItems: 'center',
    backgroundColor: palette.surface,
    borderBottomColor: palette.border,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 10,
    minHeight: 58,
    paddingHorizontal: 16,
  },
  shield: { alignItems: 'center', height: 44, justifyContent: 'center', width: 36 },
  iconButton: { alignItems: 'center', height: 48, justifyContent: 'center', width: 48 },
  titleCopy: { flex: 1, minWidth: 0 },
  title: { color: palette.text, fontSize: 20, fontWeight: '800' },
  subtitle: { color: palette.muted, fontSize: 11, fontWeight: '600', marginTop: 2 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 16, paddingBottom: 10 },
  summaryCard: {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 8,
    borderWidth: 1,
    flex: 1,
    minWidth: 96,
    padding: 11,
  },
  summaryLabel: { color: palette.muted, fontSize: 11, fontWeight: '700' },
  summaryCountRow: { alignItems: 'baseline', flexDirection: 'row', gap: 5, marginTop: 4 },
  summaryCount: { fontSize: 23, fontWeight: '800' },
  summaryActive: { color: palette.muted, fontSize: 8, fontWeight: '800' },
  total: { color: palette.muted, fontSize: 9, fontWeight: '800', width: '100%' },
  section: {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 10,
    borderWidth: 1,
    gap: 10,
    padding: 15,
  },
  sectionTitle: {
    color: palette.primary,
    fontFamily: 'JetBrains Mono',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  mediaState: {
    alignItems: 'center',
    aspectRatio: 16 / 9,
    backgroundColor: palette.surfaceLow,
    borderColor: palette.border,
    borderRadius: 8,
    borderWidth: 1,
    gap: 10,
    justifyContent: 'center',
    padding: 18,
  },
  mediaMessage: { color: palette.muted, lineHeight: 19, textAlign: 'center' },
  mediaError: { color: '#FCA5A5', lineHeight: 19, textAlign: 'center' },
  badge: {
    borderRadius: 4,
    borderWidth: 1,
    fontSize: 9,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
});
