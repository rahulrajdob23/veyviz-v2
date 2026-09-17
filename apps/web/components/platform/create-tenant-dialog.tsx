'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, Loader2, Plus, ShieldOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  PLATFORM_DATA_REGIONS,
  PLATFORM_PLAN_IDS,
  createTenantFormIssues,
  nextWriteAttempt,
  platformOperationAcceptedSchema,
  reopenKeepsRequest,
  toWorkspaceAddress,
  writeOutcomeFromResponse,
  type CreateTenantField,
  type PlatformDataRegion,
  type PlatformOperationAccepted,
  type PlatformPlanId,
  type PlatformWriteOutcome,
} from '@/lib/platform/operator-portal';

const CREATE_ENDPOINT = '/web-api/platform/tenants';

/**
 * Label keys written out per value rather than interpolated.
 *
 * `t(\`plan.${id}\`)` would hide the key from every tool that reads this file as text — the copy
 * gate in `i18n/messages/platform.spec.ts`, and a human grepping for where a string is used. One
 * map, and the literal keys stay visible.
 */
const PLAN_LABEL_KEYS: Record<PlatformPlanId, string> = {
  starter: 'planStarter',
  business: 'planBusiness',
};

const REGION_LABEL_KEYS: Record<PlatformDataRegion, string> = {
  'asia-south1': 'regionAsiaSouth1',
};

const FIELD_ERROR_KEYS: Record<CreateTenantField, string> = {
  displayName: 'businessNameInvalid',
  slug: 'workspaceAddressInvalid',
  adminEmail: 'adminEmailInvalid',
  contactPhone: 'contactPhoneInvalid',
  businessAddress: 'businessAddressInvalid',
};

type FormState = {
  displayName: string;
  slug: string;
  slugEdited: boolean;
  planId: PlatformPlanId;
  dataRegion: PlatformDataRegion;
  adminEmail: string;
  contactPhone: string;
  businessAddress: string;
  reason: string;
};

const emptyForm = (): FormState => ({
  displayName: '',
  slug: '',
  slugEdited: false,
  planId: PLATFORM_PLAN_IDS[0],
  dataRegion: PLATFORM_DATA_REGIONS[0],
  adminEmail: '',
  contactPhone: '',
  businessAddress: '',
  reason: '',
});

/**
 * Create a customer (register T2-1, operator playbook § 1 steps 1-2).
 *
 * THE IDEMPOTENCY KEY IS MINTED WHEN THE DIALOG OPENS, NOT WHEN IT IS SUBMITTED, and that is the
 * whole reason the field exists. `services/tenancy` refuses to mint one for the caller precisely so
 * a browser that resent after a timeout is a RETRY rather than a second customer. A key minted per
 * submit would give the guarantee a name and not the behaviour: the operator's second click after
 * a slow first one would create a second tenant with a second slug.
 *
 * THE KEY IS THEN MINTED AGAIN ON A DEFINITIVE REFUSAL, AND ONLY ON A DEFINITIVE ONE. A 400 or a
 * 409 is the owner looking and answering, and `services/tenancy` has already claimed the key by the
 * time it can answer either. Keeping it would mean the dialog tells the operator to choose a
 * different workspace address and then refuses their corrected request as an idempotency conflict —
 * an instruction they cannot follow without closing and reopening the dialog.
 *
 * `unavailable` is the opposite case and gets the opposite treatment. Tenancy PERSISTS BEFORE IT
 * REPLIES, so an answer we could not classify does not mean nothing was written: the outcome is
 * genuinely unknown. The key is kept AND the form is locked, so that pressing Create again is the
 * same request rather than a second customer with a second workspace address.
 *
 * `adminEmail` is required by the merged command, and it is required here for the product reason
 * rather than the schema one: a customer created with nobody to invite is a customer nobody can
 * sign in to, and there is no command in this repository to add one afterwards.
 */
export function CreateTenantDialog({
  onCreated,
}: {
  // The union member the lifecycle dialog also answers with. A create always opens an operation, so
  // this one never hands back `null`; the shared shape is what lets one handler serve both.
  onCreated: (accepted: PlatformOperationAccepted | null) => void;
}) {
  const t = useTranslations('platform.create');
  const inventory = useTranslations('platform.inventory');

  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState<FormState>(emptyForm);
  const [idempotencyKey, setIdempotencyKey] = React.useState('');
  const [showIssues, setShowIssues] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [outcome, setOutcome] =
    React.useState<PlatformWriteOutcome<PlatformOperationAccepted> | null>(null);

  const issues = createTenantFormIssues(form);

  const openChanged = (next: boolean) => {
    setOpen(next);
    // THE SAME RULE AS THE LIFECYCLE DIALOG, and this is the path the duplicate-customer defect
    // actually took. On an unknown outcome this dialog tells the operator that pressing Create
    // again sends exactly the same request and cannot create a second customer — and then Cancel,
    // Escape and a click on the overlay all land here and used to mint a fresh
    // `crypto.randomUUID()`. `unavailableRecheck` says "check the list before creating them again",
    // which is honest and is not a substitute for keeping the key.
    if (next && !reopenKeepsRequest(outcome)) {
      setForm(emptyForm());
      setShowIssues(false);
      setOutcome(null);
      setIdempotencyKey(crypto.randomUUID());
    }
  };

  const setBusinessName = (displayName: string) => {
    // The workspace address is a DEFAULT, not a decision. Once the operator has touched it, their
    // spelling wins — silently rewriting a name they typed is how a customer ends up signing in
    // somewhere nobody chose.
    setForm((current) => ({
      ...current,
      displayName,
      slug: current.slugEdited ? current.slug : toWorkspaceAddress(displayName),
    }));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setShowIssues(true);
    if (issues.length > 0 || submitting) {
      return;
    }

    setSubmitting(true);
    setOutcome(null);
    try {
      const response = await fetch(CREATE_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Accept: 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          slug: form.slug.trim().toLowerCase(),
          displayName: form.displayName.trim(),
          planId: form.planId,
          adminEmail: form.adminEmail.trim(),
          dataRegion: form.dataRegion,
          idempotencyKey,
          /**
           * THE KEY IS OMITTED WHEN THE BOX IS BLANK, never sent as `''`.
           *
           * `platformTenantCreateSchema` and the gateway DTO are both `.min(1)`, and tenancy's own
           * normaliser treats an empty string as absent — so an empty string would be a 400 for a
           * field the operator deliberately left alone, and the operator would read a generic
           * invalid-request refusal with no box named.
           */
          ...(form.contactPhone.trim() ? { contactPhone: form.contactPhone.trim() } : {}),
          ...(form.businessAddress.trim() ? { businessAddress: form.businessAddress.trim() } : {}),
          ...(form.reason.trim() ? { reason: form.reason.trim() } : {}),
        }),
      });
      const raw = await response.text();
      let payload: unknown = null;
      try {
        payload = raw ? JSON.parse(raw) : null;
      } catch {
        payload = null;
      }
      const result = writeOutcomeFromResponse(response.status, payload, {
        okStatus: 202,
        schema: platformOperationAcceptedSchema,
      });

      if (result.status === 'accepted') {
        setOpen(false);
        onCreated(result.data);
        return;
      }
      if (nextWriteAttempt(result.status) === 'newRequest') {
        // The owner looked and refused, and it claimed this key doing so. The operator is about to
        // be told to change something, so the next submit has to be a new request.
        setIdempotencyKey(crypto.randomUUID());
      }
      setOutcome(result);
    } catch {
      // The request never reached the BFF — or never got an answer back. Which of those it was is
      // not knowable from here, so the key is kept and the form locks: the retry is this request.
      setOutcome({ status: 'unavailable' });
    } finally {
      setSubmitting(false);
    }
  };

  const failure = outcome && outcome.status !== 'accepted' ? outcome : null;
  const failureKeys =
    // `hidden` is the realm refusal, and it reads as a refusal here for the same reason the approve
    // row reads it that way: a 404 on this area means "no such console for you", and the BFF
    // answered it without calling upstream. It must not fall through to the unknown-outcome copy,
    // which would tell an operator to go and check for a customer nobody ever tried to create.
    failure?.status === 'refused' || failure?.status === 'hidden'
      ? { title: 'refusedTitle', description: 'refusedDescription' }
      : failure?.status === 'rejected'
        ? { title: 'rejectedTitle', description: 'rejectedDescription' }
        : failure?.status === 'conflict'
          ? { title: 'conflictTitle', description: 'conflictDescription' }
          : { title: 'unavailableTitle', description: 'unavailableDescription' };
  const failureDetail =
    failure && (failure.status === 'rejected' || failure.status === 'conflict')
      ? failure.detail
      : undefined;

  /**
   * The outcome is unknown, so the request is frozen rather than the operator being invited to
   * edit it.
   *
   * An edited field with the same key is an idempotency-fingerprint conflict, and a new key on a
   * request that may already have been written is a second customer. Locking the fields is what
   * makes "press Create again" the safe instruction the copy gives.
   */
  const frozen = failure ? nextWriteAttempt(failure.status) === 'sameRequest' : false;

  return (
    <Dialog open={open} onOpenChange={openChanged}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
          {inventory('createCustomer')}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-1.5">
            <Label htmlFor="platform-create-business-name">{t('businessName')}</Label>
            <Input
              id="platform-create-business-name"
              value={form.displayName}
              onChange={(event) => setBusinessName(event.target.value)}
              autoComplete="off"
              disabled={frozen}
            />
            <p className="text-muted-foreground text-xs">{t('businessNameHint')}</p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="platform-create-workspace-address">{t('workspaceAddress')}</Label>
            <Input
              id="platform-create-workspace-address"
              value={form.slug}
              onChange={(event) =>
                setForm((current) => ({ ...current, slug: event.target.value, slugEdited: true }))
              }
              autoComplete="off"
              spellCheck={false}
              disabled={frozen}
            />
            <p className="text-muted-foreground text-xs">{t('workspaceAddressHint')}</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="platform-create-plan">{t('plan')}</Label>
              <Select
                value={form.planId}
                disabled={frozen}
                onValueChange={(planId) =>
                  setForm((current) => ({ ...current, planId: planId as PlatformPlanId }))
                }
              >
                <SelectTrigger id="platform-create-plan">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLATFORM_PLAN_IDS.map((planId) => (
                    <SelectItem key={planId} value={planId}>
                      {t(PLAN_LABEL_KEYS[planId])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="platform-create-region">{t('region')}</Label>
              <Select
                value={form.dataRegion}
                disabled={frozen}
                onValueChange={(dataRegion) =>
                  setForm((current) => ({
                    ...current,
                    dataRegion: dataRegion as PlatformDataRegion,
                  }))
                }
              >
                <SelectTrigger id="platform-create-region">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLATFORM_DATA_REGIONS.map((dataRegion) => (
                    <SelectItem key={dataRegion} value={dataRegion}>
                      {t(REGION_LABEL_KEYS[dataRegion])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="platform-create-admin-email">{t('adminEmail')}</Label>
            <Input
              id="platform-create-admin-email"
              type="email"
              value={form.adminEmail}
              onChange={(event) =>
                setForm((current) => ({ ...current, adminEmail: event.target.value }))
              }
              autoComplete="off"
              disabled={frozen}
            />
            <p className="text-muted-foreground text-xs">{t('adminEmailHint')}</p>
          </div>

          {/* THE OWNER ASKED FOR THESE, and the hints say plainly that this is the only chance to
              record them: there is no command anywhere in this repository that adds contact details
              to a customer afterwards, so an operator taking a phone order needs to know that
              BEFORE they submit rather than the next time somebody needs to call. */}
          <div className="grid gap-1.5">
            <Label htmlFor="platform-create-contact-phone">{t('contactPhone')}</Label>
            <Input
              id="platform-create-contact-phone"
              type="tel"
              value={form.contactPhone}
              onChange={(event) =>
                setForm((current) => ({ ...current, contactPhone: event.target.value }))
              }
              autoComplete="off"
              disabled={frozen}
            />
            <p className="text-muted-foreground text-xs">{t('contactPhoneHint')}</p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="platform-create-business-address">{t('businessAddress')}</Label>
            <Textarea
              id="platform-create-business-address"
              rows={3}
              value={form.businessAddress}
              onChange={(event) =>
                setForm((current) => ({ ...current, businessAddress: event.target.value }))
              }
              disabled={frozen}
            />
            <p className="text-muted-foreground text-xs">{t('businessAddressHint')}</p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="platform-create-reason">{t('reason')}</Label>
            <Textarea
              id="platform-create-reason"
              rows={2}
              value={form.reason}
              onChange={(event) =>
                setForm((current) => ({ ...current, reason: event.target.value }))
              }
              disabled={frozen}
            />
            <p className="text-muted-foreground text-xs">{t('reasonHint')}</p>
          </div>

          {showIssues && issues.length > 0 ? (
            <ul className="text-destructive space-y-1 text-sm">
              {issues.map((field) => (
                <li key={field}>{t(FIELD_ERROR_KEYS[field])}</li>
              ))}
            </ul>
          ) : null}

          {failure ? (
            <div className="border-destructive/40 space-y-1 rounded-md border p-3">
              <p className="flex items-center gap-2 text-sm font-medium">
                {failure.status === 'refused' ? (
                  <ShieldOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="text-destructive h-4 w-4" aria-hidden="true" />
                )}
                {t(failureKeys.title)}
              </p>
              <p className="text-muted-foreground text-sm">{t(failureKeys.description)}</p>
              {frozen ? (
                <p className="text-muted-foreground text-sm">{t('unavailableRecheck')}</p>
              ) : null}
              {failureDetail ? (
                <p className="text-muted-foreground text-xs">
                  {t('ownerDetail', { detail: failureDetail })}
                </p>
              ) : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => openChanged(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              {submitting ? t('submitting') : t('submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
