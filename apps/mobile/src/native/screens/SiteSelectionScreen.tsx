import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { MaterialIcon, VeyvizText } from '../components';
import { colors, fontFamilies } from '../theme';

interface GlyphProps {
  readonly name: string;
  readonly size?: number;
  readonly color?: string;
  readonly filled?: boolean;
}

const materialNames: Readonly<Record<string, string>> = {
  lan: 'lan',
  check_circle: 'check-circle',
  radio_button_unchecked: 'radio-button-unchecked',
  arrow_back: 'arrow-back',
  help_outline: 'help-outline',
  search: 'search',
  corporate_fare: 'corporate-fare',
  expand_less: 'expand-less',
  expand_more: 'expand-more',
  hub: 'hub',
  apartment: 'apartment',
  videocam: 'videocam',
  report_problem: 'report-problem',
  arrow_forward: 'arrow-forward',
};

function Icon({ name, size = 24, color = colors.onSurfaceVariant, filled }: GlyphProps) {
  return (
    <MaterialIcon
      color={color}
      filled={filled}
      name={materialNames[name] ?? 'circle'}
      size={size}
    />
  );
}

const fonts = { inter: fontFamilies.sans, mono: fontFamilies.mono };

export type SiteId = string;

export interface SiteSelectionSite {
  readonly id: SiteId;
  readonly name?: string;
  readonly organizationName?: string;
  readonly subtitle?: string;
  readonly buildingName?: string;
  readonly status?: string;
}

export interface SiteSelectionScreenProps {
  readonly searchQuery: string;
  readonly selectedSiteId: SiteId | null;
  readonly sites?: readonly SiteSelectionSite[];
  readonly tenantName?: string;
  readonly organizationName?: string;
  readonly onlineCameraCount?: number;
  readonly activeFaultCount?: number;
  readonly organizationExpanded?: boolean;
  readonly tenantExpanded: boolean;
  readonly northCampusExpanded: boolean;
  readonly westRimExpanded: boolean;
  readonly onSearchQueryChange: (value: string) => void;
  readonly onSelectSite: (siteId: SiteId) => void;
  readonly onTenantExpandedChange: (expanded: boolean) => void;
  readonly onOrganizationExpandedChange?: (expanded: boolean) => void;
  readonly onNorthCampusExpandedChange: (expanded: boolean) => void;
  readonly onWestRimExpandedChange: (expanded: boolean) => void;
  readonly onEnterDashboard: () => void;
  readonly onBack: () => void;
  readonly onHelp: () => void;
}

interface SiteRowProps {
  readonly id: SiteId;
  readonly title: string;
  readonly subtitle?: string;
  readonly selected: boolean;
  readonly onPress: (id: SiteId) => void;
}

interface SiteGroup {
  readonly name: string;
  readonly sites: readonly SiteSelectionSite[];
}

export function groupVisibleSites(
  sites: readonly SiteSelectionSite[],
  searchQuery: string,
  defaultOrganizationName: string,
): readonly SiteGroup[] {
  const term = searchQuery.trim().toLowerCase();
  const groups = new Map<string, SiteSelectionSite[]>();

  for (const site of sites) {
    const organization = site.organizationName?.trim() || defaultOrganizationName;
    const searchable = [
      organization,
      site.id,
      site.name,
      site.subtitle,
      site.buildingName,
      site.status,
    ]
      .filter((value): value is string => Boolean(value))
      .join(' ')
      .toLowerCase();
    if (term && !searchable.includes(term)) continue;

    const group = groups.get(organization) ?? [];
    group.push(site);
    groups.set(organization, group);
  }

  return Array.from(groups.entries(), ([name, groupedSites]) => ({ name, sites: groupedSites }));
}

function SiteRow({ id, title, subtitle, selected, onPress }: SiteRowProps) {
  return (
    <Pressable
      accessibilityLabel={`Select ${title}`}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={() => onPress(id)}
      style={[styles.siteRow, selected && styles.siteRowSelected]}
    >
      <Icon name="lan" size={23} color={colors.onSurfaceVariant} />
      <View style={styles.siteCopy}>
        <Text style={[styles.siteTitle, selected && styles.selectedText]}>{title}</Text>
        {subtitle ? <Text style={styles.siteSubtitle}>{subtitle}</Text> : null}
      </View>
      <Icon
        name={selected ? 'check_circle' : 'radio_button_unchecked'}
        size={24}
        color={selected ? colors.primary : colors.outlineVariant}
        filled={selected}
      />
    </Pressable>
  );
}

export function SiteSelectionScreen({
  searchQuery,
  selectedSiteId,
  sites = [],
  onlineCameraCount,
  activeFaultCount,
  tenantName = 'Tenant Workspace',
  organizationName = 'Authorized Sites',
  organizationExpanded,
  tenantExpanded,
  northCampusExpanded,
  onSearchQueryChange,
  onSelectSite,
  onTenantExpandedChange,
  onOrganizationExpandedChange,
  onNorthCampusExpandedChange,
  onEnterDashboard,
  onBack,
  onHelp,
}: SiteSelectionScreenProps) {
  const groups = groupVisibleSites(sites, searchQuery, organizationName);
  const selectedSite = sites.find((site) => site.id === selectedSiteId);
  const currentScope = selectedSite?.name?.trim() || selectedSite?.id || 'Select Site';
  const sitesExpanded = organizationExpanded ?? northCampusExpanded;
  const [expandedOrganizations, setExpandedOrganizations] = React.useState<
    Readonly<Record<string, boolean>>
  >({});
  const isOrganizationExpanded = (name: string) => expandedOrganizations[name] ?? sitesExpanded;
  const toggleOrganization = (name: string) =>
    setExpandedOrganizations((current) => ({
      ...current,
      [name]: !(current[name] ?? sitesExpanded),
    }));

  return (
    <View style={styles.safeArea}>
      <View style={styles.header}>
        <View style={styles.headerStart}>
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            onPress={onBack}
            style={styles.headerIconButton}
          >
            <Icon name="arrow_back" size={25} color={colors.primary} />
          </Pressable>
          <VeyvizText variant="headlineLgMobile" color="primary" style={styles.headerTitle}>
            Select Scope
          </VeyvizText>
        </View>
        <Pressable
          accessibilityLabel="Help"
          accessibilityRole="button"
          onPress={onHelp}
          style={styles.headerIconButton}
        >
          <Icon name="help_outline" size={25} color={colors.onSurfaceVariant} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        <View style={styles.searchWrap}>
          <Icon name="search" size={18} color={colors.onSurfaceVariant} />
          <TextInput
            accessibilityLabel="Search scopes"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={onSearchQueryChange}
            placeholder="Search organizations, sites, or buildings..."
            placeholderTextColor={colors.outline}
            style={styles.searchInput}
            value={searchQuery}
          />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View accessibilityLabel="Scope breadcrumb" style={styles.breadcrumb}>
            <Text style={styles.crumb}>{tenantName}</Text>
            <Text style={styles.chevron}>›</Text>
            <Text style={styles.crumb}>{organizationName}</Text>
            <Text style={styles.chevron}>›</Text>
            <Text style={styles.currentCrumb}>{currentScope}</Text>
          </View>
        </ScrollView>

        <View style={styles.tenantCard}>
          <Pressable
            accessibilityLabel={`${tenantName} tenant`}
            accessibilityRole="button"
            accessibilityState={{ expanded: tenantExpanded }}
            onPress={() => onTenantExpandedChange(!tenantExpanded)}
            style={styles.tenantHeader}
          >
            <Icon name="corporate_fare" size={22} color={colors.primary} />
            <View style={styles.flexCopy}>
              <Text style={styles.tenantTitle}>{tenantName}</Text>
              <Text style={styles.levelLabel}>TENANT LEVEL</Text>
            </View>
            <Icon
              name={tenantExpanded ? 'expand_less' : 'expand_more'}
              size={25}
              color={colors.onSurfaceVariant}
            />
          </Pressable>

          {tenantExpanded ? (
            <View style={styles.organizationList}>
              {groups.map((group) => (
                <View key={group.name} style={styles.organizationCard}>
                  <Pressable
                    accessibilityLabel={group.name}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isOrganizationExpanded(group.name) }}
                    onPress={() => toggleOrganization(group.name)}
                    style={styles.organizationHeader}
                  >
                    <Icon name="hub" size={24} color={colors.primary} />
                    <View style={styles.flexCopy}>
                      <Text style={styles.organizationTitle}>{group.name}</Text>
                      <Text style={styles.statusLabel}>
                        {group.sites.length} authorized{' '}
                        {group.sites.length === 1 ? 'site' : 'sites'}
                      </Text>
                    </View>
                    <Icon
                      name={isOrganizationExpanded(group.name) ? 'expand_less' : 'expand_more'}
                      size={24}
                      color={colors.primary}
                    />
                  </Pressable>
                  {isOrganizationExpanded(group.name) ? (
                    <View style={styles.siteList}>
                      {group.sites.map((site) => (
                        <React.Fragment key={site.id}>
                          <SiteRow
                            id={site.id}
                            onPress={onSelectSite}
                            selected={selectedSiteId === site.id}
                            subtitle={
                              site.subtitle ||
                              `ID: ${site.id}${site.status ? ` • ${site.status}` : ''}`
                            }
                            title={site.name?.trim() || site.id}
                          />
                          {site.buildingName ? (
                            <View style={styles.buildingRow}>
                              <Icon name="apartment" size={16} color={colors.onSurfaceVariant} />
                              <Text style={styles.buildingText}>{site.buildingName}</Text>
                            </View>
                          ) : null}
                        </React.Fragment>
                      ))}
                    </View>
                  ) : null}
                </View>
              ))}
              {groups.length === 0 ? <Text style={styles.emptyText}>No matching sites</Text> : null}
            </View>
          ) : null}
        </View>
        {typeof onlineCameraCount === 'number' && typeof activeFaultCount === 'number' ? (
          <View style={styles.healthRow}>
            <View style={styles.healthCard}>
              <View style={styles.healthLabelRow}>
                <Icon name="videocam" size={15} color={colors.primary} />
                <Text style={styles.healthLabel}>Total Online</Text>
              </View>
              <Text style={styles.onlineCount}>
                {typeof onlineCameraCount === 'number' ? onlineCameraCount.toLocaleString() : '—'}
              </Text>
            </View>
            <View style={styles.healthCard}>
              <View style={styles.healthLabelRow}>
                <Icon name="report_problem" size={15} color={colors.critical} />
                <Text style={styles.healthLabel}>Active Faults</Text>
              </View>
              <Text style={styles.faultCount}>
                {typeof activeFaultCount === 'number' ? activeFaultCount.toLocaleString() : '—'}
              </Text>
            </View>
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable
          accessibilityLabel="Enter dashboard"
          accessibilityRole="button"
          accessibilityState={{ disabled: selectedSiteId === null }}
          disabled={selectedSiteId === null}
          onPress={onEnterDashboard}
          style={({ pressed }) => [
            styles.enterButton,
            selectedSiteId === null && styles.enterButtonDisabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.enterText, selectedSiteId === null && styles.enterTextDisabled]}>
            Enter Dashboard
          </Text>
          <Icon
            name="arrow_forward"
            size={23}
            color={selectedSiteId === null ? colors.outline : colors.onPrimaryContainer}
          />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.surfaceDim },
  scroll: { flex: 1, flexShrink: 1 },
  header: {
    minHeight: 52,
    paddingHorizontal: 16,
    backgroundColor: colors.surfaceContainerLow,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerStart: { flexDirection: 'row', alignItems: 'center', gap: 24 },
  headerIconButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
  },
  headerTitle: {
    color: colors.primary,
    fontFamily: fonts.inter,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '700',
  },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 960,
    paddingHorizontal: 15,
    paddingTop: 15,
    paddingBottom: 64,
    gap: 24,
  },
  searchWrap: {
    minHeight: 44,
    backgroundColor: colors.textPrimary,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: 4,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    gap: 10,
  },
  searchInput: {
    flex: 1,
    color: colors.surfaceContainerLowest,
    fontFamily: fonts.inter,
    fontSize: 14,
    lineHeight: 20,
    paddingVertical: 9,
  },
  breadcrumb: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  crumb: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  chevron: { color: colors.onSurfaceVariant, fontSize: 15 },
  currentCrumb: {
    color: colors.primary,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  tenantCard: {
    overflow: 'hidden',
    backgroundColor: colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: 8,
  },
  tenantHeader: {
    minHeight: 66,
    paddingHorizontal: 15,
    paddingVertical: 12,
    backgroundColor: colors.surfaceContainer,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  flexCopy: { flex: 1 },
  tenantTitle: {
    color: colors.textPrimary,
    fontFamily: fonts.inter,
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '700',
  },
  levelLabel: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    letterSpacing: 0.6,
  },
  organizationList: { padding: 7, gap: 7 },
  emptyText: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.inter,
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: 12,
    paddingVertical: 18,
    textAlign: 'center',
  },
  organizationCard: {
    overflow: 'hidden',
    backgroundColor: colors.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: 4,
  },
  organizationHeader: {
    minHeight: 58,
    paddingHorizontal: 11,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  organizationTitle: {
    color: colors.textPrimary,
    fontFamily: fonts.inter,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  successDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.success },
  criticalDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.critical },
  statusLabel: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  siteList: {
    padding: 7,
    gap: 7,
    backgroundColor: colors.surfaceContainerLowest,
    borderTopWidth: 1,
    borderTopColor: colors.borderMuted,
  },
  siteRow: {
    minHeight: 56,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  siteRowSelected: { borderColor: colors.primary, borderLeftWidth: 3 },
  siteCopy: { flex: 1 },
  siteTitle: {
    color: colors.textPrimary,
    fontFamily: fonts.inter,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  selectedText: { color: colors.primary },
  siteSubtitle: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.mono,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '500',
  },
  buildingRow: {
    minHeight: 34,
    marginLeft: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  buildingText: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.inter,
    fontSize: 14,
    lineHeight: 20,
  },
  healthRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 11 },
  healthCard: {
    flex: 1,
    minHeight: 71,
    minWidth: 220,
    padding: 11,
    backgroundColor: colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: 4,
  },
  healthLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  healthLabel: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  onlineCount: {
    color: colors.primary,
    fontFamily: fonts.inter,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '600',
    marginTop: 2,
  },
  faultCount: {
    color: colors.critical,
    fontFamily: fonts.inter,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '600',
    marginTop: 2,
  },
  footer: {
    flexShrink: 0,
    paddingHorizontal: 15,
    paddingVertical: 15,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.borderMuted,
  },
  enterButton: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 720,
    minHeight: 50,
    borderRadius: 4,
    backgroundColor: colors.primaryContainer,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  enterButtonDisabled: { backgroundColor: colors.surfaceContainerHighest, opacity: 0.5 },
  enterText: {
    color: colors.onPrimaryContainer,
    fontFamily: fonts.inter,
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '700',
  },
  enterTextDisabled: { color: colors.onSurfaceVariant },
  pressed: { opacity: 0.82 },
});

export default SiteSelectionScreen;
