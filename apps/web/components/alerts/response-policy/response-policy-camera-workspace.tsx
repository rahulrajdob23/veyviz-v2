'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useLocale } from 'next-intl';
import type { ResponsePolicyV1 } from '@veyviz/contracts/dist/response-policy-v1';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasAccess } from '@/lib/access-control';
import { readPolicyCatalog, type ResponsePolicyCatalog } from './response-policy-client';
import { ResponsePolicyWorkspace } from './response-policy-workspace';
import {ResponsePolicyLocationChoices,type VerifiedPolicyLocationChoice} from './response-policy-location-choices';
import {ResponsePolicySourceConfiguration} from './response-policy-source-configuration';
import {describeNamedLocationPolicy,namedLocationDraftChoices} from './response-policy-location-policy-choices';
import {describeRulePredicate} from './response-policy-predicate-description';

function conditionSummary(condition: ResponsePolicyV1['stages'][number]['condition']) {
  if (condition.kind === 'duration') return `Duration ≥ ${condition.minimumMs} ms`;
  if (condition.kind === 'recurrences') return `Recurrences ≥ ${condition.minimum}`;
  if (condition.kind === 'corroboration') return `Corroboration within ${condition.withinMs} ms`;
  if (condition.kind === 'expression') return 'Grouped expression';
  return 'Occurrence';
}
export function describeCameraPolicy(catalog: ResponsePolicyCatalog, policy: ResponsePolicyV1) {
  if (policy.location.kind !== 'drawing' || policy.location.siteId !== catalog.camera.siteId||policy.stages.some(stage=>stage.routeRefs.some(ref=>!/^i4-policy-route:[a-f0-9]{64}$/.test(ref)))) return null;
  const drawings = catalog.drawings.filter((item) => item.geometryId === policy.location.id && item.geometryRevisionId === policy.location.revision);
  const drawing = drawings[0];
  if (drawings.length !== 1) return null;
  const ledger=policy.selectors.filter(selector=>selector.kind==='ledger_overdue');
  if(ledger.some(selector=>selector.domainClass!=='operational'||!['ledger-deadline:acceptance','ledger-deadline:attendance'].includes(selector.sourceId)||selector.registryIds.length!==1||selector.registryIds[0]!==catalog.camera.registryId||selector.ruleRevisions!==undefined||selector.predicateIndex!==undefined||!policy.selectors.some(parent=>parent.kind==='rule'&&parent.registryIds.includes(selector.registryIds[0]))))return null;
  const matches = policy.selectors.filter(selector=>selector.kind!=='ledger_overdue').map((selector) => {
    if (selector.kind !== 'rule' || selector.registryIds.length !== 1 || selector.registryIds[0] !== catalog.camera.registryId || selector.ruleRevisions?.length !== 1) return null;
    const rules = drawing.rules.filter((item) => item.ruleId === selector.sourceId && item.ruleRevisionId === selector.ruleRevisions![0]);
    const rule = rules[0];
    if (rules.length !== 1 || rule.predicates.filter((item) => item.predicateIndex === (selector.predicateIndex ?? 0)).length !== 1) return null;
    const peers = drawing.rules.filter((item) => item.name.trim().toLocaleLowerCase() === rule.name.trim().toLocaleLowerCase())
      .map((item) => JSON.stringify([item.ruleId, item.ruleRevisionId])).sort();
    const label = peers.length > 1 ? `${rule.name} (${peers.indexOf(JSON.stringify([rule.ruleId, rule.ruleRevisionId])) + 1})` : rule.name;
    const predicate = rule.predicates.find((item) => item.predicateIndex === (selector.predicateIndex ?? 0))!;
    return { id: selector.sourceId, label: `${label} · ${describeRulePredicate(predicate.predicate)}`, kind: selector.kind, domainClass: selector.domainClass,
      binding: { registryId: catalog.camera.registryId, ruleRevisionId: rule.ruleRevisionId, predicateIndex: predicate.predicateIndex,
        creatable: predicate.predicate.purpose === selector.domainClass } };
  });
  if (matches.some((item) => !item)) return null;
  const sources = matches.filter((item): item is NonNullable<typeof item> => Boolean(item));
  for (const rule of drawing.rules) for (const item of rule.predicates) {
    const purpose = item.predicate.purpose;
    if (!purpose || sources.some((source) => source.id === rule.ruleId && source.domainClass === purpose &&
      source.binding.ruleRevisionId === rule.ruleRevisionId && source.binding.predicateIndex === item.predicateIndex)) continue;
    sources.push({ id: rule.ruleId, label: `${rule.name} · ${describeRulePredicate(item.predicate)}`,
      kind: 'rule', domainClass: purpose, binding: { registryId: catalog.camera.registryId, ruleRevisionId: rule.ruleRevisionId,
        predicateIndex: item.predicateIndex, creatable: true } });
  }
  return { label: `${drawing.name} · ${policy.stages.map((stage) => `${conditionSummary(stage.condition)} ${stage.severity}`).join(', ')}`,
    choices: { locations: [{ id: 'selected', label: drawing.name, location: policy.location }], sources:[...sources,...ledger.map(selector=>({id:selector.sourceId,label:`${selector.sourceId.endsWith('acceptance')?'Missed acceptance':'Missed attendance'} · ${catalog.camera.name}`,kind:'ledger_overdue' as const,domainClass:'operational' as const,ledgerRegistryIds:selector.registryIds}))],
      cameras: [{ id: catalog.camera.registryId, label: catalog.camera.name }], routes: [] } };
}

export function classifiedDraftChoices(catalog: ResponsePolicyCatalog) {
  return catalog.drawings.flatMap(drawing => drawing.rules.flatMap(rule => rule.predicates.flatMap(item => item.predicate.purpose ? [{
    label: `${drawing.name} · ${rule.name} · ${describeRulePredicate(item.predicate)} · ${item.predicate.purpose}`,
    location: { kind: 'drawing' as const, id: drawing.geometryId, revision: drawing.geometryRevisionId, siteId: catalog.camera.siteId },
    selector: { kind: 'rule' as const, sourceId: rule.ruleId, domainClass: item.predicate.purpose,
      registryIds: [catalog.camera.registryId], ruleRevisions: [rule.ruleRevisionId], predicateIndex: item.predicateIndex },
  }] : [])));
}

export function ResponsePolicyCameraWorkspace({ registryId, available = true, selectedGeometryId, selectedCalibrationVersion, geometryConfirmed = false }: { registryId: string; available?: boolean; selectedGeometryId?: string | null; selectedCalibrationVersion?: number | null; geometryConfirmed?: boolean }) {
  const scope = useAuthenticatedScope();
  const locale = useLocale();
  const { data: session, status } = useSession();
  const tenantId = status === 'authenticated' ? session?.tenant?.trim() : undefined;
  const { access, loading, error } = useEffectiveAccess();
  const allowed = Boolean(available && scope && registryId && !loading && !error && access?.roles?.some((role) => role === 'admin' || role === 'viewer') &&
    hasAccess(access, { any: ['alerts.response_policies.read'] }));
  const canEdit=allowed&&hasAccess(access,{any:['alerts.response_policies.configure']});
  const canManageSources=allowed&&Boolean(access?.roles?.includes('admin'))&&hasAccess(access,{any:['alerts.types.configure']});
  if (!scope || !registryId) return null;
  if (selectedGeometryId !== undefined && (!selectedGeometryId || !geometryConfirmed || !Number.isSafeInteger(selectedCalibrationVersion) || !selectedCalibrationVersion || selectedCalibrationVersion < 1)) return <p role="status">{!allowed
    ? (locale.startsWith('ar') ? 'سياسات الاستجابة غير متاحة.' : 'Response policies are unavailable.')
    : !selectedGeometryId ? (locale.startsWith('ar') ? 'اختر شكلاً منشوراً.' : 'Select a published drawing to view its response policies.')
      : (locale.startsWith('ar') ? 'انشر تغييرات الرسم قبل عرض سياسات الاستجابة.' : 'Publish the selected drawing changes before viewing its response policies.')}</p>;
  return <CameraCatalog key={JSON.stringify([scope, registryId, tenantId, selectedGeometryId, selectedCalibrationVersion])} scope={scope} tenantId={tenantId} registryId={registryId} allowed={allowed} canEdit={canEdit} canManageSources={canManageSources}
    selectedGeometryId={selectedGeometryId ?? undefined} selectedCalibrationVersion={selectedCalibrationVersion} locale={locale} authority={JSON.stringify([access, loading, Boolean(error)])} />;
}

function CameraCatalog({ scope, tenantId, registryId, allowed, canEdit,canManageSources,authority, selectedGeometryId, selectedCalibrationVersion, locale }: { scope: string; tenantId?: string; registryId: string; allowed: boolean;canEdit:boolean;canManageSources:boolean; authority: string; selectedGeometryId?: string; selectedCalibrationVersion?: number | null; locale: string }) {
  const [catalog, setCatalog] = useState<{ authority: string; data: ResponsePolicyCatalog } | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const current = useRef({ authority, epoch: 0 });
  if (current.current.authority !== authority) current.current = { authority, epoch: current.current.epoch + 1 };
  const version = JSON.stringify([authority, current.current.epoch]);
  const [named,setNamed]=useState<{key:string;data:VerifiedPolicyLocationChoice|null}|null>(null);
  const [locationRefs,setLocationRefs]=useState<{authority:string;items:ResponsePolicyV1['location'][]}|null>(null);
  const policyLocations=useCallback((locations:ResponsePolicyV1['location'][])=>{
    const values=[...new Map(locations.filter(item=>item.kind==='named_location').map(item=>[JSON.stringify(item),item])).values()];
    setLocationRefs(previous=>previous?.authority===version&&JSON.stringify(previous.items)===JSON.stringify(values)?previous:{authority:version,items:values});
  },[version]);
  const references=locationRefs?.authority===version?locationRefs.items:[];
  useEffect(() => {
    const controller = new AbortController();
    setCatalog(null); setFailed(false);
    if (!allowed) return () => controller.abort();
    void readPolicyCatalog(scope, registryId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.data.camera.registryId !== registryId) { setFailed(true); return; }
      const drawings = selectedGeometryId === undefined ? result.data.drawings : result.data.drawings.filter(item => item.geometryId === selectedGeometryId);
      // An owner projection must identify one current revision; never choose among ambiguous mappings.
      if (selectedGeometryId !== undefined && (drawings.length !== 1 || drawings[0].calibrationVersion !== selectedCalibrationVersion)) { setFailed(true); return; }
      setCatalog({ authority: version, data: result.data });
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [scope, registryId, allowed, version, retry, selectedGeometryId, selectedCalibrationVersion]);
  const available = allowed && catalog?.authority === version ? catalog.data : null;
  const drawingAvailable=available&&selectedGeometryId!==undefined?{...available,drawings:available.drawings.filter(item=>item.geometryId===selectedGeometryId)}:available;
  const namedKey=JSON.stringify([version,available]),verifiedNamed=allowed&&available&&named&&named.key===namedKey&&named.data&&named.data.location.tenantId===tenantId?named.data:null;
  const selectNamed=useCallback((data:VerifiedPolicyLocationChoice|null)=>setNamed({key:namedKey,data}),[namedKey]);
  const createChoices = drawingAvailable ? [...classifiedDraftChoices(drawingAvailable),...(verifiedNamed?namedLocationDraftChoices(verifiedNamed):[])] : [];
  return <>
    {allowed && failed && <div role="status">{locale.startsWith('ar') ? 'خيارات سياسة الاستجابة غير متاحة.' : 'Response policy choices are unavailable.'} <button type="button" onClick={() => setRetry((value) => value + 1)}>{locale.startsWith('ar') ? 'إعادة المحاولة' : 'Retry'}</button></div>}
    {allowed && !failed && !available && <p role="status">Loading response policy choices…</p>}
    {available&&tenantId&&(canEdit||references.length>0)&&<ResponsePolicyLocationChoices key={namedKey} scope={scope} tenantId={tenantId} siteId={available.camera.siteId}
      anchorCatalog={available} authority={namedKey} canEdit={canEdit} references={references} onSelection={selectNamed}/>}
    {available&&tenantId&&canManageSources&&<ResponsePolicySourceConfiguration key={JSON.stringify([version,verifiedNamed?.location.revisionId])} scope={scope} tenantId={tenantId} catalog={available} named={verifiedNamed} authority={version} onSaved={()=>setRetry(value=>value+1)}/>}
    <ResponsePolicyWorkspace key={JSON.stringify([scope, registryId, tenantId, version, available])} enabled={allowed}
      routeConfiguration
      onPolicyLocations={policyLocations} selectedLocation={verifiedNamed?{kind:'named_location',id:verifiedNamed.location.locationId,siteId:verifiedNamed.location.siteId,revision:verifiedNamed.location.revisionId}:undefined}
      tenantId={tenantId} createChoices={createChoices} describePolicy={(policy) => available ? policy.location.kind==='named_location'?
        verifiedNamed?describeNamedLocationPolicy(verifiedNamed,policy):null:describeCameraPolicy(drawingAvailable!, policy) : null} />
  </>;
}
