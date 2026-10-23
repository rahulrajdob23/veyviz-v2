'use client';

/* eslint-disable @next/next/no-img-element */

import * as React from 'react';
import type {
  AlertSeverity,
  AlertTypeScope,
  WatchlistPerson,
  WatchlistRiskLevel,
} from '@veyviz/shared';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertScopePicker,
  type AlertScopeAgentOption,
  type AlertScopeCameraOption,
  type AlertScopeSiteOption,
} from '@/components/alerts/alert-scope-picker';
import { WeekdaySelector, type WeekdayNumber } from '@/components/scheduling/weekday-selector';
import {
  fileToDataUrl,
  formatTimestamp,
  inferLabelFromFilename,
  joinCommaList,
  normalizeWatchlistPolicyDays,
  splitCommaList,
  WATCHLIST_POLICY_DAYS,
  type WatchlistEditorSubmitValues,
  type WatchlistFaceDraft,
} from '@/components/watchlist/watchlist-utils';

type ExistingFaceDraft = {
  id: string;
  url: string;
  label: string;
  uploadedAt: string;
  remove: boolean;
};

export type WatchlistRecipientOption = {
  id: string;
  label: string;
  contact: string;
  channel: 'whatsapp' | 'email';
};

type WatchlistPersonEditorSheetProps = {
  open: boolean;
  mode: 'create' | 'edit';
  person: WatchlistPerson | null;
  saving?: boolean;
  canManage: boolean;
  scopeOptions: {
    sites: AlertScopeSiteOption[];
    agents: AlertScopeAgentOption[];
    cameras: AlertScopeCameraOption[];
  };
  recipientOptions: WatchlistRecipientOption[];
  /** True when the recipient list could not be loaded, so an empty list is not proof of "none configured". */
  recipientsUnavailable?: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: React.ComponentProps<typeof SheetContent>['onCloseAutoFocus'];
  onSubmit: (values: WatchlistEditorSubmitValues) => Promise<void> | void;
};

const DEFAULT_THRESHOLD = '0.75';
const DEFAULT_POLICY_START = '00:00';
const DEFAULT_POLICY_END = '23:59';
const DEFAULT_POLICY_TIMEZONE = 'UTC';

function riskLevelTone(risk: WatchlistRiskLevel) {
  if (risk === 'high') {
    return 'destructive' as const;
  }
  if (risk === 'medium') {
    return 'outline' as const;
  }
  return 'secondary' as const;
}

export default function WatchlistPersonEditorSheet({
  open,
  mode,
  person,
  saving = false,
  canManage,
  scopeOptions,
  recipientOptions,
  recipientsUnavailable = false,
  onOpenChange,
  onCloseAutoFocus,
  onSubmit,
}: WatchlistPersonEditorSheetProps) {
  const t = useTranslations('watchlist.workspace');
  const [name, setName] = React.useState('');
  const nameInputRef = React.useRef<HTMLInputElement | null>(null);
  const titleRef = React.useRef<HTMLHeadingElement | null>(null);
  const [riskLevel, setRiskLevel] = React.useState<WatchlistRiskLevel>('high');
  const [enabled, setEnabled] = React.useState(true);
  const [similarityThreshold, setSimilarityThreshold] = React.useState(DEFAULT_THRESHOLD);
  const [thresholdMode, setThresholdMode] = React.useState<'global' | 'person'>('global');
  const [notes, setNotes] = React.useState('');
  const [tags, setTags] = React.useState('');
  const [existingFaces, setExistingFaces] = React.useState<ExistingFaceDraft[]>([]);
  const [newFaces, setNewFaces] = React.useState<WatchlistFaceDraft[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [policyOverride, setPolicyOverride] = React.useState(false);
  const [policyEnabled, setPolicyEnabled] = React.useState(true);
  const [policySeverity, setPolicySeverity] = React.useState<AlertSeverity>('high');
  const [policyAlertTypeKey, setPolicyAlertTypeKey] = React.useState('watchlist_match');
  const [policyScope, setPolicyScope] = React.useState<AlertTypeScope | undefined>();
  const [policyTimezone, setPolicyTimezone] = React.useState(DEFAULT_POLICY_TIMEZONE);
  const [policyStart, setPolicyStart] = React.useState(DEFAULT_POLICY_START);
  const [policyEnd, setPolicyEnd] = React.useState(DEFAULT_POLICY_END);
  const [policyDays, setPolicyDays] = React.useState<WeekdayNumber[]>(WATCHLIST_POLICY_DAYS);
  const [policyTags, setPolicyTags] = React.useState('');
  const [policyRecipientMode, setPolicyRecipientMode] = React.useState<
    'inherit' | 'add' | 'replace' | 'mute'
  >('inherit');
  const [policyWhatsapp, setPolicyWhatsapp] = React.useState<string[]>([]);
  const [policyEmail, setPolicyEmail] = React.useState<string[]>([]);

  const isEdit = mode === 'edit';
  const faceCount = existingFaces.filter((face) => !face.remove).length + newFaces.length;

  React.useEffect(() => {
    if (!open) {
      return;
    }
    if (isEdit && person) {
      setName(person.name ?? '');
      setRiskLevel(person.riskLevel);
      setEnabled(person.enabled);
      setSimilarityThreshold(person.similarityThreshold?.toFixed(2) ?? DEFAULT_THRESHOLD);
      setThresholdMode(
        (person as WatchlistPerson & { similarityThresholdSource?: string })
          .similarityThresholdSource === 'person'
          ? 'person'
          : 'global',
      );
      setNotes(person.notes ?? '');
      setTags((person.tags ?? []).join(', '));
      setExistingFaces(
        (person.attachments ?? []).map((attachment) => ({
          id: attachment.id,
          url: attachment.url,
          label: attachment.label ?? '',
          uploadedAt: attachment.uploadedAt,
          remove: false,
        })),
      );
      setNewFaces([]);
      setUploadError(null);
      const policy = person.alertPolicy;
      const firstWindow = policy?.schedule?.windows?.[0];
      setPolicyOverride(Boolean(policy));
      setPolicyEnabled(policy?.enabled !== false);
      setPolicySeverity(policy?.severity ?? 'high');
      setPolicyAlertTypeKey(policy?.alertTypeKey ?? 'watchlist_match');
      setPolicyScope(policy?.scope);
      setPolicyTimezone(policy?.schedule?.timezone ?? DEFAULT_POLICY_TIMEZONE);
      setPolicyStart(firstWindow?.start ?? DEFAULT_POLICY_START);
      setPolicyEnd(firstWindow?.end ?? DEFAULT_POLICY_END);
      setPolicyDays(normalizeWatchlistPolicyDays(firstWindow?.days));
      setPolicyTags(joinCommaList(policy?.alertTags));
      setPolicyRecipientMode(policy?.recipientMode ?? 'inherit');
      setPolicyWhatsapp(policy?.notifications?.whatsapp ?? []);
      setPolicyEmail(policy?.notifications?.email ?? []);
      return;
    }

    setName('');
    setRiskLevel('high');
    setEnabled(true);
    setSimilarityThreshold(DEFAULT_THRESHOLD);
    setThresholdMode('global');
    setNotes('');
    setTags('');
    setExistingFaces([]);
    setNewFaces([]);
    setUploadError(null);
    setPolicyOverride(false);
    setPolicyEnabled(true);
    setPolicySeverity('high');
    setPolicyAlertTypeKey('watchlist_match');
    setPolicyScope(undefined);
    setPolicyTimezone(DEFAULT_POLICY_TIMEZONE);
    setPolicyStart(DEFAULT_POLICY_START);
    setPolicyEnd(DEFAULT_POLICY_END);
    setPolicyDays(WATCHLIST_POLICY_DAYS);
    setPolicyTags('');
    setPolicyRecipientMode('inherit');
    setPolicyWhatsapp([]);
    setPolicyEmail([]);
  }, [isEdit, open, person]);

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) {
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      const nextFaces = await Promise.all(
        Array.from(files).map(async (file) => {
          const dataUrl = await fileToDataUrl(file);
          return {
            id:
              typeof crypto !== 'undefined' && crypto.randomUUID
                ? crypto.randomUUID()
                : `${file.name}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
            label: inferLabelFromFilename(file.name),
            dataUrl,
            fileName: file.name,
          } satisfies WatchlistFaceDraft;
        }),
      );
      setNewFaces((current) => [...current, ...nextFaces]);
    } catch {
      setUploadError(t('personEditor.uploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  const submitDisabled =
    saving ||
    uploading ||
    !canManage ||
    !name.trim() ||
    !faceCount ||
    (isEdit && existingFaces.every((face) => face.remove) && newFaces.length === 0);

  const togglePolicyRecipient = (option: WatchlistRecipientOption) => {
    const update = option.channel === 'whatsapp' ? setPolicyWhatsapp : setPolicyEmail;
    update((current) =>
      current.includes(option.contact)
        ? current.filter((contact) => contact !== option.contact)
        : [...current, option.contact],
    );
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      return;
    }

    const parsedThreshold = Number.parseFloat(similarityThreshold);
    const normalizedThreshold = Number.isFinite(parsedThreshold)
      ? Math.min(0.99, Math.max(0.1, parsedThreshold))
      : 0.75;
    const submittedTags = tags
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    const removedFaceIds = existingFaces.filter((face) => face.remove).map((face) => face.id);
    const policyAlertTags = splitCommaList(policyTags);
    const alertPolicy = policyOverride
      ? {
          enabled: policyEnabled,
          alertTypeKey: policyAlertTypeKey.trim() || 'watchlist_match',
          severity: policySeverity,
          scope: policyScope,
          schedule: {
            timezone: policyTimezone.trim() || DEFAULT_POLICY_TIMEZONE,
            windows: [
              {
                days: normalizeWatchlistPolicyDays(policyDays),
                start: policyStart,
                end: policyEnd,
              },
            ],
          },
          alertTags: policyAlertTags.length ? policyAlertTags : undefined,
          recipientMode: policyRecipientMode,
          notifications:
            policyRecipientMode !== 'add' && policyRecipientMode !== 'replace'
              ? undefined
              : {
                  whatsapp: policyWhatsapp,
                  email: policyEmail,
                },
        }
      : isEdit && person?.alertPolicy
        ? null
        : undefined;

    await onSubmit({
      name: trimmedName,
      riskLevel,
      enabled,
      similarityThreshold: thresholdMode === 'global' ? null : normalizedThreshold,
      notes: isEdit ? notes.trim() : notes.trim() || undefined,
      tags: submittedTags,
      alertPolicy,
      newFaces,
      removedFaceIds,
    });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto sm:max-w-2xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (nameInputRef.current?.disabled ? titleRef.current : nameInputRef.current ?? titleRef.current)?.focus();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader>
          <SheetTitle ref={titleRef} tabIndex={-1}>
            {isEdit ? t('personEditor.titleEdit') : t('personEditor.titleCreate')}
          </SheetTitle>
          <SheetDescription>{t('personEditor.description')}</SheetDescription>
        </SheetHeader>

        <form className="space-y-6 pb-6 pt-2" onSubmit={handleSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="watchlist-person-name">{t('personEditor.nameLabel')}</Label>
              <Input
                id="watchlist-person-name"
                ref={nameInputRef}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t('personEditor.namePlaceholder')}
                disabled={!canManage || saving}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="watchlist-person-risk">{t('personEditor.riskLabel')}</Label>
              <Select
                value={riskLevel}
                onValueChange={(value) => setRiskLevel(value as WatchlistRiskLevel)}
                disabled={!canManage || saving}
              >
                <SelectTrigger id="watchlist-person-risk">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">{t('personEditor.riskLow')}</SelectItem>
                  <SelectItem value="medium">{t('personEditor.riskMedium')}</SelectItem>
                  <SelectItem value="high">{t('personEditor.riskHigh')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="watchlist-person-threshold-mode">
                {t('fields.matchThresholdPolicy')}
              </Label>
              <Select
                value={thresholdMode}
                onValueChange={(value) => setThresholdMode(value as 'global' | 'person')}
                disabled={!canManage || saving}
              >
                <SelectTrigger id="watchlist-person-threshold-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="global">{t('fields.useWatchlistDefault')}</SelectItem>
                  <SelectItem value="person">{t('fields.useCustomPersonThreshold')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="watchlist-person-threshold">
                {t('fields.customSimilarityThreshold')}
              </Label>
              <Input
                id="watchlist-person-threshold"
                type="number"
                min="0.1"
                max="0.99"
                step="0.01"
                value={similarityThreshold}
                onChange={(event) => setSimilarityThreshold(event.target.value)}
                disabled={!canManage || saving || thresholdMode === 'global'}
              />
            </div>

            <div className="flex items-center justify-between rounded-xl border p-4 sm:col-span-2">
              <div className="space-y-1">
                <p className="text-sm font-medium">{t('personEditor.activeLabel')}</p>
                <p className="text-muted-foreground text-xs">{t('personEditor.activeHint')}</p>
              </div>
              <Switch
                checked={enabled}
                onCheckedChange={setEnabled}
                disabled={!canManage || saving}
              />
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="watchlist-person-tags">{t('personEditor.tagsLabel')}</Label>
              <Input
                id="watchlist-person-tags"
                value={tags}
                onChange={(event) => setTags(event.target.value)}
                placeholder={t('personEditor.tagsPlaceholder')}
                disabled={!canManage || saving}
              />
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="watchlist-person-notes">{t('personEditor.notesLabel')}</Label>
              <Textarea
                id="watchlist-person-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder={t('personEditor.notesPlaceholder')}
                rows={4}
                disabled={!canManage || saving}
              />
            </div>

            <div className="space-y-4 rounded-xl border p-4 sm:col-span-2">
              <div className="space-y-1">
                <p className="text-sm font-medium">{t('personPolicy.title')}</p>
                <p className="text-muted-foreground text-xs">{t('personPolicy.description')}</p>
              </div>
              <div className="bg-background/40 rounded-lg border p-3">
                <div className="flex items-start gap-3">
                  <Switch
                    id="watchlist-person-policy-override"
                    aria-label={t('personPolicy.usePersonPolicy')}
                    checked={policyOverride}
                    onCheckedChange={setPolicyOverride}
                    disabled={!canManage || saving}
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <Label htmlFor="watchlist-person-policy-override" className="text-sm">
                      {t('personPolicy.usePersonPolicy')}
                    </Label>
                    <p className="text-muted-foreground text-xs">
                      {t('personPolicy.overrideHint')}
                    </p>
                  </div>
                </div>
              </div>

              {policyOverride ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-lg border p-3 sm:col-span-2">
                    <div className="flex items-start gap-3">
                      <Switch
                        id="watchlist-person-policy-enabled"
                        aria-label={t('personPolicy.enablePersonPolicy')}
                        checked={policyEnabled}
                        onCheckedChange={setPolicyEnabled}
                        disabled={!canManage || saving}
                        className="mt-0.5"
                      />
                      <div className="min-w-0">
                        <Label htmlFor="watchlist-person-policy-enabled" className="text-sm">
                          {t('personPolicy.enabled')}
                        </Label>
                        <p className="text-muted-foreground text-xs">
                          {t('personPolicy.disabledHint')}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="watchlist-person-policy-recipient-mode">
                      {t('personPolicy.recipientMode')}
                    </Label>
                    <Select
                      value={policyRecipientMode}
                      onValueChange={(value) =>
                        setPolicyRecipientMode(value as 'inherit' | 'add' | 'replace' | 'mute')
                      }
                      disabled={!canManage || saving}
                    >
                      <SelectTrigger id="watchlist-person-policy-recipient-mode">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="inherit">
                          {t('personPolicy.recipientInherit')}
                        </SelectItem>
                        <SelectItem value="add">{t('personPolicy.recipientAdd')}</SelectItem>
                        <SelectItem value="replace">
                          {t('personPolicy.recipientReplace')}
                        </SelectItem>
                        <SelectItem value="mute">{t('personPolicy.recipientMute')}</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-muted-foreground text-xs">
                      {t(`personPolicy.recipientModeHelp.${policyRecipientMode}`)}
                    </p>
                  </div>

                  {policyRecipientMode === 'add' || policyRecipientMode === 'replace' ? (
                    <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2">
                      {(['whatsapp', 'email'] as const).map((channel) => {
                        const options = recipientOptions.filter(
                          (option) => option.channel === channel,
                        );
                        const selected = channel === 'whatsapp' ? policyWhatsapp : policyEmail;
                        return (
                          <fieldset key={channel} className="space-y-2 rounded-lg border p-3">
                            <legend className="px-1 text-sm font-medium">
                              {channel === 'whatsapp'
                                ? t('personPolicy.whatsappRecipients')
                                : t('personPolicy.emailRecipients')}
                            </legend>
                            {options.length ? (
                              options.map((option) => (
                                <label key={option.id} className="flex items-center gap-2 text-sm">
                                  <input
                                    type="checkbox"
                                    checked={selected.includes(option.contact)}
                                    onChange={() => togglePolicyRecipient(option)}
                                    disabled={!canManage || saving}
                                  />
                                  <span>{option.label}</span>
                                </label>
                              ))
                            ) : (
                              <p className="text-muted-foreground text-xs">
                                {recipientsUnavailable
                                  ? t('personPolicy.recipientsUnavailable')
                                  : t('personPolicy.noRecipients')}
                              </p>
                            )}
                          </fieldset>
                        );
                      })}
                    </div>
                  ) : null}

                  <div className="space-y-2">
                    <Label htmlFor="watchlist-person-policy-alert-type">
                      {t('personPolicy.alertType')}
                    </Label>
                    <Input
                      id="watchlist-person-policy-alert-type"
                      value={policyAlertTypeKey}
                      onChange={(event) => setPolicyAlertTypeKey(event.target.value)}
                      placeholder="watchlist_match"
                      disabled={!canManage || saving}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="watchlist-person-policy-severity">
                      {t('personPolicy.severity')}
                    </Label>
                    <Select
                      value={policySeverity}
                      onValueChange={(value) => setPolicySeverity(value as AlertSeverity)}
                      disabled={!canManage || saving}
                    >
                      <SelectTrigger id="watchlist-person-policy-severity">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="low">{t('personPolicy.severityLow')}</SelectItem>
                        <SelectItem value="medium">{t('personPolicy.severityMedium')}</SelectItem>
                        <SelectItem value="high">{t('personPolicy.severityHigh')}</SelectItem>
                        <SelectItem value="critical">
                          {t('personPolicy.severityCritical')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2 sm:col-span-2">
                    <AlertScopePicker
                      scope={policyScope}
                      onChange={setPolicyScope}
                      sites={scopeOptions.sites}
                      agents={scopeOptions.agents}
                      cameras={scopeOptions.cameras}
                      label={t('personPolicy.cameraScope')}
                      disabled={!canManage || saving}
                      testId="watchlist-person-policy-scope"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="watchlist-person-policy-timezone">
                      {t('personPolicy.timezone')}
                    </Label>
                    <Input
                      id="watchlist-person-policy-timezone"
                      value={policyTimezone}
                      onChange={(event) => setPolicyTimezone(event.target.value)}
                      placeholder={t('personPolicy.timezonePlaceholder')}
                      disabled={!canManage || saving}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label htmlFor="watchlist-person-policy-start">
                        {t('personPolicy.startTime')}
                      </Label>
                      <Input
                        id="watchlist-person-policy-start"
                        type="time"
                        value={policyStart}
                        onChange={(event) => setPolicyStart(event.target.value)}
                        disabled={!canManage || saving}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="watchlist-person-policy-end">
                        {t('personPolicy.endTime')}
                      </Label>
                      <Input
                        id="watchlist-person-policy-end"
                        type="time"
                        value={policyEnd}
                        onChange={(event) => setPolicyEnd(event.target.value)}
                        disabled={!canManage || saving}
                      />
                    </div>
                  </div>

                  <div className="space-y-2 sm:col-span-2">
                    <WeekdaySelector
                      label={t('personPolicy.activeDays')}
                      selectedDays={policyDays}
                      onChange={setPolicyDays}
                      disabled={!canManage || saving}
                      testId="watchlist-person-policy-days"
                    />
                  </div>

                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="watchlist-person-policy-tags">
                      {t('personPolicy.alertTags')}
                    </Label>
                    <Input
                      id="watchlist-person-policy-tags"
                      value={policyTags}
                      onChange={(event) => setPolicyTags(event.target.value)}
                      placeholder={t('personPolicy.alertTagsPlaceholder')}
                      disabled={!canManage || saving}
                    />
                  </div>
                </div>
              ) : (
                <div className="bg-muted/30 space-y-2 rounded-lg border p-4 text-center">
                  <Badge variant="secondary" className="mb-1">
                    {t('personPolicy.inheritingGlobalPolicy')}
                  </Badge>
                  <p className="text-muted-foreground text-sm">
                    {t('personPolicy.globalFallback')}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {t('personPolicy.globalFallbackDetail')}
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">{t('personEditor.photosTitle')}</p>
                <p className="text-muted-foreground text-xs">{t('personEditor.photosHint')}</p>
              </div>
              <Badge variant={riskLevelTone(riskLevel)}>
                {t('personEditor.photoCount', { count: faceCount })}
              </Badge>
            </div>

            {isEdit && existingFaces.length ? (
              <div className="space-y-3">
                {existingFaces.map((face) => (
                  <div key={face.id} className="rounded-xl border p-3">
                    <div className="flex items-start gap-3">
                      <img
                        src={face.url}
                        alt={face.label || t('personEditor.photoFallbackLabel')}
                        className="h-20 w-20 rounded-lg border object-cover"
                      />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-medium">
                              {face.label || t('personEditor.photoFallbackLabel')}
                            </p>
                            <p className="text-muted-foreground text-xs">
                              {t('personEditor.photoAddedOn', {
                                when: formatTimestamp(face.uploadedAt, t('defaults.never')),
                              })}
                            </p>
                          </div>
                          <Switch
                            checked={face.remove}
                            onCheckedChange={(checked) =>
                              setExistingFaces((current) =>
                                current.map((entry) =>
                                  entry.id === face.id ? { ...entry, remove: checked } : entry,
                                ),
                              )
                            }
                            disabled={!canManage || saving}
                          />
                        </div>
                        <p className="text-muted-foreground text-xs">
                          {face.remove
                            ? t('personEditor.photoWillBeRemoved')
                            : t('personEditor.photoKept')}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="rounded-xl border border-dashed p-4">
              <div className="space-y-3">
                <Label htmlFor="watchlist-person-files">{t('personEditor.addPhotosLabel')}</Label>
                <Input
                  id="watchlist-person-files"
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={async (event) => {
                    await handleFiles(event.currentTarget.files);
                    event.currentTarget.value = '';
                  }}
                  disabled={!canManage || saving || uploading}
                />
                {uploadError ? <p className="text-sm text-red-500">{uploadError}</p> : null}
                {newFaces.length ? (
                  <div className="grid gap-3">
                    {newFaces.map((face, index) => (
                      <div key={face.id} className="rounded-lg border p-3">
                        <div className="flex items-start gap-3">
                          <img
                            src={face.dataUrl}
                            alt={face.label || t('personEditor.photoFallbackLabel')}
                            className="h-20 w-20 rounded-lg border object-cover"
                          />
                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <Label htmlFor={`watchlist-face-label-${face.id}`}>
                                {t('personEditor.newPhotoLabel', { number: index + 1 })}
                              </Label>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setNewFaces((current) =>
                                    current.filter((entry) => entry.id !== face.id),
                                  )
                                }
                                disabled={!canManage || saving}
                              >
                                {t('personEditor.removePhoto')}
                              </Button>
                            </div>
                            <Input
                              id={`watchlist-face-label-${face.id}`}
                              value={face.label}
                              onChange={(event) =>
                                setNewFaces((current) =>
                                  current.map((entry) =>
                                    entry.id === face.id
                                      ? { ...entry, label: event.target.value }
                                      : entry,
                                  ),
                                )
                              }
                              disabled={!canManage || saving}
                              placeholder={t('personEditor.photoLabelPlaceholder')}
                            />
                            <p className="text-muted-foreground text-xs">{face.fileName}</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              {t('personEditor.cancel')}
            </Button>
            <Button type="submit" disabled={submitDisabled}>
              {saving
                ? t('personEditor.saving')
                : isEdit
                  ? t('personEditor.saveChanges')
                  : t('personEditor.createPerson')}
            </Button>
          </SheetFooter>
          {!canManage ? (
            <p className="text-muted-foreground text-xs">{t('personEditor.readOnlyNotice')}</p>
          ) : null}
        </form>
      </SheetContent>
    </Sheet>
  );
}
