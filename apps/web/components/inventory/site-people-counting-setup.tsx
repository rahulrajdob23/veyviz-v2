'use client';

import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';

import { useLocale } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { InventoryCamera } from '@veyviz/shared';
import { CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/hooks/use-toast';
import type { SiteNodeWithReportingTime } from '@/hooks/use-mock-data';
import type { InventoryMessages } from '@/i18n/messages/inventory';
import {
  addBoundarySet,
  addDirectArea,
  blankSiteOperatorFactDraft,
  buildSiteOperatorFactInput,
  cloneSiteOperatorFactDraft,
  isSiteOperatorFactReady,
  parseSiteOperatorFactDraft,
  type SiteOperatorFactDraft,
  type SiteOperatorFactDraftError,
} from '@/lib/site-operator-facts';

type Props = {
  site: SiteNodeWithReportingTime;
  cameras: InventoryCamera[];
  copy: InventoryMessages['site']['peopleCounting'];
};

type CameraOption = { id: string; label: string };

function messageFromResponse(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const message = (value as { message?: unknown }).message;
  if (typeof message === 'string' && message.trim()) return message.trim();
  if (Array.isArray(message)) {
    const joined = message
      .filter((entry) => typeof entry === 'string')
      .join(', ')
      .trim();
    return joined || null;
  }
  return null;
}

export function SitePeopleCountingSetup({ site, cameras, copy }: Props) {
  const locale = useLocale();
  const [draft, setDraft] = useState<SiteOperatorFactDraft>(blankSiteOperatorFactDraft);
  const [savedDraft, setSavedDraft] = useState<SiteOperatorFactDraft>(blankSiteOperatorFactDraft);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const cameraOptions = useMemo<CameraOption[]>(() => {
    const seen = new Set<string>();
    return cameras
      .filter((camera) => camera.site === site.id)
      .map((camera) => ({
        id: camera.cameraId?.trim() || '',
        label: [displayResourceName(camera.name, 'camera', locale), camera.floorLabel, camera.zoneLabel].filter(Boolean).join(' · '),
      }))
      .filter((camera) => {
        if (!camera.id || seen.has(camera.id)) return false;
        seen.add(camera.id);
        return true;
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [cameras, site.id, locale]);
  const siteCameraIds = useMemo(() => cameraOptions.map((camera) => camera.id), [cameraOptions]);
  const timePolicyVersion = site.reportingTimePolicy?.version ?? 0;
  const ianaTimezone = site.reportingTimePolicy?.ianaTimezone ?? '';
  const boundaryDisambiguation = site.reportingTimePolicy?.boundaryDisambiguation ?? 'reject';

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadError(null);
      setSaveError(null);
      try {
        const response = await fetch(
          `/web-api/sites/${encodeURIComponent(site.id)}/operator-facts`,
          { cache: 'no-store', signal },
        );
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok)
          throw new Error(messageFromResponse(payload) ?? `HTTP ${response.status}`);
        const next = parseSiteOperatorFactDraft(payload, ianaTimezone);
        setDraft(next);
        setSavedDraft(cloneSiteOperatorFactDraft(next));
      } catch (error) {
        if ((error as { name?: string })?.name === 'AbortError') return;
        setDraft(blankSiteOperatorFactDraft());
        setSavedDraft(blankSiteOperatorFactDraft());
        setLoadError(copy.loadFailed);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [copy.loadFailed, ianaTimezone, site.id],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const ready = isSiteOperatorFactReady({
    draft,
    expectedTimePolicyVersion: timePolicyVersion,
    siteCameraIds,
    ianaTimezone,
    boundaryDisambiguation,
  });

  const updateDirectArea = (
    index: number,
    field: 'cameraId' | 'areaId' | 'label',
    value: string,
  ) => {
    setDraft((current) => ({
      ...current,
      directAreas: current.directAreas.map((area, row) =>
        row === index ? { ...area, [field]: value } : area,
      ),
    }));
    setSaveError(null);
  };

  const updateBoundarySet = (
    index: number,
    field:
      | 'id'
      | 'label'
      | 'openingBaselineValue'
      | 'openingBaselineAsOf'
      | 'completeExteriorCoverage'
      | 'nonOverlapping',
    value: string | boolean,
  ) => {
    setDraft((current) => ({
      ...current,
      boundarySets: current.boundarySets.map((set, row) =>
        row === index ? { ...set, [field]: value } : set,
      ),
    }));
    setSaveError(null);
  };

  const updateBoundaryAssignment = (
    setIndex: number,
    assignmentIndex: number,
    field: 'cameraId' | 'boundaryId',
    value: string,
  ) => {
    setDraft((current) => ({
      ...current,
      boundarySets: current.boundarySets.map((set, row) =>
        row === setIndex
          ? {
              ...set,
              assignments: set.assignments.map((assignment, assignmentRow) =>
                assignmentRow === assignmentIndex ? { ...assignment, [field]: value } : assignment,
              ),
            }
          : set,
      ),
    }));
    setSaveError(null);
  };

  const validationMessage = (error: SiteOperatorFactDraftError) => copy.errors[error];

  const save = async () => {
    const candidate = buildSiteOperatorFactInput({
      draft,
      expectedTimePolicyVersion: timePolicyVersion,
      siteCameraIds,
      ianaTimezone,
      boundaryDisambiguation,
    });
    if (!candidate.ok) {
      setSaveError(validationMessage(candidate.error));
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch(`/web-api/sites/${encodeURIComponent(site.id)}/operator-facts`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(candidate.value),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(messageFromResponse(payload) ?? `HTTP ${response.status}`);
      const next = parseSiteOperatorFactDraft(payload, ianaTimezone);
      setDraft(next);
      setSavedDraft(cloneSiteOperatorFactDraft(next));
      toast({ title: copy.saved });
    } catch {
      setSaveError(copy.saveFailed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="border-border/60 mt-5 space-y-6 border-t pt-5"
      aria-labelledby="site-people-counting-title"
      data-testid="site-people-counting-setup"
    >
      <div>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 id="site-people-counting-title" className="text-base font-semibold">
            {copy.title}
          </h3>
          <span className="text-muted-foreground text-xs">{copy.savedSeparately}</span>
        </div>
        <p className="text-muted-foreground mt-1 text-sm">{copy.description}</p>
      </div>

      {loading ? <p className="text-muted-foreground text-sm">{copy.loading}</p> : null}
      {loadError ? (
        <div className="space-y-2" role="alert">
          <p className="text-destructive text-sm">{loadError}</p>
          <Button type="button" variant="secondary" onClick={() => void load()}>
            {copy.reset}
          </Button>
        </div>
      ) : null}

      {!loading && !loadError ? (
        <>
          {cameraOptions.length === 0 ? (
            <p className="text-muted-foreground rounded-lg border border-dashed p-3 text-sm">
              {copy.noCameras}
            </p>
          ) : null}

          <div className="space-y-3">
            <h4 className="font-semibold">{copy.directTitle}</h4>
            {draft.directAreas.map((area, index) => (
              <div
                key={`area-${index}`}
                className="border-border/50 grid gap-3 rounded-lg border p-3 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end"
                data-testid={`direct-area-${index}`}
              >
                <div className="space-y-2">
                  <Label htmlFor={`direct-area-label-${index}`}>{copy.areaName}</Label>
                  <Input
                    id={`direct-area-label-${index}`}
                    value={area.label}
                    placeholder={copy.areaNamePlaceholder}
                    onChange={(event) => updateDirectArea(index, 'label', event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`direct-area-camera-${index}`}>{copy.camera}</Label>
                  <Select
                    value={area.cameraId || undefined}
                    onValueChange={(value) => updateDirectArea(index, 'cameraId', value)}
                  >
                    <SelectTrigger id={`direct-area-camera-${index}`}>
                      <SelectValue placeholder={copy.selectCamera} />
                    </SelectTrigger>
                    <SelectContent>
                      {cameraOptions.map((camera) => (
                        <SelectItem key={camera.id} value={camera.id}>
                          {camera.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`direct-area-id-${index}`}>{copy.sourceAreaId}</Label>
                  <Input
                    id={`direct-area-id-${index}`}
                    value={area.areaId}
                    placeholder={copy.sourceAreaIdPlaceholder}
                    onChange={(event) => updateDirectArea(index, 'areaId', event.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  aria-label={copy.removeArea}
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      directAreas: current.directAreas.filter((_, row) => row !== index),
                    }))
                  }
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {copy.removeArea}
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDraft((current) => addDirectArea(current))}
            >
              <Plus className="mr-2 h-4 w-4" />
              {copy.addArea}
            </Button>
          </div>

          <div className="border-border/50 space-y-4 border-t pt-5">
            <h4 className="font-semibold">{copy.estimateTitle}</h4>
            {draft.boundarySets.map((set, setIndex) => (
              <div
                key={`boundary-set-${setIndex}`}
                className="border-border/50 space-y-4 rounded-lg border p-3"
                data-testid={`boundary-set-${setIndex}`}
              >
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor={`boundary-label-${setIndex}`}>{copy.estimateName}</Label>
                    <Input
                      id={`boundary-label-${setIndex}`}
                      value={set.label}
                      placeholder={copy.estimateNamePlaceholder}
                      onChange={(event) => updateBoundarySet(setIndex, 'label', event.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`opening-count-${setIndex}`}>{copy.openingCount}</Label>
                    <Input
                      id={`opening-count-${setIndex}`}
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      value={set.openingBaselineValue}
                      placeholder={copy.openingCountPlaceholder}
                      onChange={(event) =>
                        updateBoundarySet(setIndex, 'openingBaselineValue', event.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`opening-time-${setIndex}`}>{copy.openingTime}</Label>
                    <Input
                      id={`opening-time-${setIndex}`}
                      type="datetime-local"
                      value={set.openingBaselineAsOf}
                      onChange={(event) =>
                        updateBoundarySet(setIndex, 'openingBaselineAsOf', event.target.value)
                      }
                    />
                  </div>
                </div>

                {set.assignments.map((assignment, assignmentIndex) => (
                  <div
                    key={`boundary-${setIndex}-${assignmentIndex}`}
                    className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end"
                  >
                    <div className="space-y-2">
                      <Label htmlFor={`boundary-camera-${setIndex}-${assignmentIndex}`}>
                        {copy.boundaryCamera}
                      </Label>
                      <Select
                        value={assignment.cameraId || undefined}
                        onValueChange={(value) =>
                          updateBoundaryAssignment(setIndex, assignmentIndex, 'cameraId', value)
                        }
                      >
                        <SelectTrigger id={`boundary-camera-${setIndex}-${assignmentIndex}`}>
                          <SelectValue placeholder={copy.selectCamera} />
                        </SelectTrigger>
                        <SelectContent>
                          {cameraOptions.map((camera) => (
                            <SelectItem key={camera.id} value={camera.id}>
                              {camera.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`boundary-id-${setIndex}-${assignmentIndex}`}>
                        {copy.boundaryId}
                      </Label>
                      <Input
                        id={`boundary-id-${setIndex}-${assignmentIndex}`}
                        value={assignment.boundaryId}
                        placeholder={copy.boundaryIdPlaceholder}
                        onChange={(event) =>
                          updateBoundaryAssignment(
                            setIndex,
                            assignmentIndex,
                            'boundaryId',
                            event.target.value,
                          )
                        }
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-destructive"
                      aria-label={copy.removeBoundary}
                      onClick={() =>
                        setDraft((current) => ({
                          ...current,
                          boundarySets: current.boundarySets.map((candidate, row) =>
                            row === setIndex
                              ? {
                                  ...candidate,
                                  assignments: candidate.assignments.filter(
                                    (_, assignmentRow) => assignmentRow !== assignmentIndex,
                                  ),
                                }
                              : candidate,
                          ),
                        }))
                      }
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      {copy.removeBoundary}
                    </Button>
                  </div>
                ))}

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        boundarySets: current.boundarySets.map((candidate, row) =>
                          row === setIndex
                            ? {
                                ...candidate,
                                assignments: [
                                  ...candidate.assignments,
                                  { cameraId: '', boundaryId: '' },
                                ],
                              }
                            : candidate,
                        ),
                      }))
                    }
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    {copy.addBoundary}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        boundarySets: current.boundarySets.filter((_, row) => row !== setIndex),
                      }))
                    }
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    {copy.removeEstimate}
                  </Button>
                </div>

                <div className="space-y-3">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-blue-500"
                      checked={set.completeExteriorCoverage}
                      onChange={(event) =>
                        updateBoundarySet(
                          setIndex,
                          'completeExteriorCoverage',
                          event.target.checked,
                        )
                      }
                    />
                    <span>{copy.completeCoverage}</span>
                  </label>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-blue-500"
                      checked={set.nonOverlapping}
                      onChange={(event) =>
                        updateBoundarySet(setIndex, 'nonOverlapping', event.target.checked)
                      }
                    />
                    <span>{copy.nonOverlapping}</span>
                  </label>
                </div>
              </div>
            ))}

            <Button
              type="button"
              variant="secondary"
              onClick={() => setDraft((current) => addBoundarySet(current))}
            >
              <Plus className="mr-2 h-4 w-4" />
              {copy.addEstimate}
            </Button>
          </div>

          <div className="border-border/50 space-y-3 border-t pt-4">
            <Badge
              variant="outline"
              className={
                ready
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                  : 'text-muted-foreground'
              }
              data-testid="people-counting-readiness"
            >
              {ready ? <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> : null}
              {ready ? copy.ready : copy.notReady}
            </Badge>
            <p className="text-muted-foreground text-xs">{copy.estimateHelp}</p>
            {saveError ? (
              <p className="text-destructive text-sm" role="alert">
                {saveError}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={saving || cameraOptions.length === 0}
                onClick={() => void save()}
              >
                {saving ? copy.loading : copy.save}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  setDraft(cloneSiteOperatorFactDraft(savedDraft));
                  setSaveError(null);
                }}
              >
                {copy.reset}
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
}
