import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PLATFORM_MESSAGES } from '@/i18n/messages/platform';
import {
  LIFECYCLE_ACTION_COPY_KEYS,
  LIFECYCLE_ACTION_REFUSED_KEYS,
  TENANCY_REFUSAL_MESSAGE_KEYS,
  LIFECYCLE_ACTION_FAILURE_STATUSES,
  LIFECYCLE_ACTION_MESSAGE_KEYS,
  PROVISIONING_STEP_LABEL_KEYS,
  SETUP_DIAGNOSIS_KINDS,
  SETUP_NEXT_ACTION_KEYS,
  SETUP_REASON_MESSAGE_KEYS,
  STEP_STATE_MESSAGE_KEYS,
  TENANT_HEALTH_MESSAGE_KEYS,
  TENANT_HEALTHS,
  TENANT_LIFECYCLE_ACTIONS,
  TENANT_LIFECYCLE_STATES,
} from '@/lib/platform/operator-portal';

const WEB_ROOT = path.join(__dirname, '..', '..');

const COMPONENT_FILES = [
  path.join('components', 'platform', 'tenant-inventory-workspace.tsx'),
  path.join('components', 'platform', 'create-tenant-dialog.tsx'),
  path.join('components', 'platform', 'tenant-health-dot.tsx'),
  path.join('components', 'platform', 'tenant-lifecycle-action-dialog.tsx'),
  path.join('components', 'platform', 'tenant-detail-workspace.tsx'),
  path.join('components', 'platform', 'copy-for-engineering.tsx'),
  // The console's own error boundary. It is the only screen an operator sees when something throws
  // rather than merely failing to read, so an unenforced namespace there puts a raw key on the one
  // page they reach with no way back.
  path.join('app', '[locale]', 'platform', 'error.tsx'),
  // The operator's own chrome. It lives under `components/layout` rather than `components/platform`
  // because it is a shell, but every string in it is `platform.shell` copy and it is the FIRST thing
  // a member of staff reads — an unenforced namespace there would put a raw key in the header.
  path.join('components', 'layout', 'operator-shell.tsx'),
  // The Staff screen. Every string on it is `platform.staff` copy, and it is the screen a second
  // member of staff is invited FROM — a raw key here would be the first thing the console's newest
  // operator never gets to see.
  path.join('components', 'platform', 'staff-workspace.tsx'),
  // Plan & Features (owner decision D15). Every string on it is `platform.planFeatures` copy, and it
  // is the one section of this console that changes what a customer is SOLD — a raw key beside a
  // module checkbox is a member of staff guessing which box they are ticking.
  path.join('components', 'platform', 'plan-features-section.tsx'),
];

/**
 * Where a copy key may legitimately be named.
 *
 * The components, plus the read models — the provisioning step labels live in `operator-portal.ts`
 * because the step taxonomy does, and the Plan & Features refusal keys live in `plan-features.ts`
 * because the owner's refusal codes do. A key declared in either is still a key a screen renders.
 */
const COPY_KEY_SOURCES = [
  ...COMPONENT_FILES,
  path.join('lib', 'platform', 'operator-portal.ts'),
  path.join('lib', 'platform', 'plan-features.ts'),
];

const readComponent = (file: string) => readFileSync(path.join(WEB_ROOT, file), 'utf8');

const ENGINE_SOURCE = path.join(
  WEB_ROOT,
  '..',
  '..',
  'services',
  'tenancy',
  'src',
  'tenant-operation.engine.ts',
);

/**
 * A vocabulary the OWNER declares, read from its own source rather than restated on this side.
 *
 * `apps/web` cannot import a service, so the gate reads the file as text. THE SLICER IS THE RISK:
 * a lazy quantifier or an anchor that stops matching narrows the list to nothing, and every loop
 * over nothing is green — this programme has already shipped one of those. So the block must be
 * found, must yield entries, and must not have run past its own closing line into the next
 * declaration.
 */
function ownerCodes(constName: string): string[] {
  const source = readFileSync(ENGINE_SOURCE, 'utf8');
  const start = source.indexOf(`export const ${constName} = {`);
  const end = source.indexOf('\n} as const;', start);
  expect(`${constName} found=${start >= 0} bounded=${end > start}`).toBe(
    `${constName} found=true bounded=true`,
  );

  const block = source.slice(start, end);
  expect(`${constName} overran=${block.indexOf('export const', 1) !== -1}`).toBe(
    `${constName} overran=false`,
  );

  const codes = [...block.matchAll(/^ {2}\w+: '([a-zA-Z0-9_.-]+)',$/gm)].map((match) => match[1]);
  expect(`${constName} entries=${codes.length > 0}`).toBe(`${constName} entries=true`);
  return codes;
}

/**
 * The nine create steps, by the names the owner's step table actually carries.
 *
 * One of them is written through a constant (`name: BOOTSTRAP_IAM_ROLES_STEP`), so an extractor
 * that only understood string literals would silently return eight and let a missing label pass.
 * Every `name:` line is therefore counted first and each one has to resolve.
 */
function ownerCreateSteps(): string[] {
  const source = readFileSync(ENGINE_SOURCE, 'utf8');
  const start = source.indexOf('export const TENANT_CREATE_STEPS');
  const end = source.indexOf('\n];', start);
  expect(`steps found=${start >= 0} bounded=${end > start}`).toBe('steps found=true bounded=true');

  const block = source.slice(start, end);
  const declared = [...block.matchAll(/^ {4}name: (.+),$/gm)].map((match) => match[1]);
  expect(`steps declared=${declared.length > 0}`).toBe('steps declared=true');

  const names = declared.map((token) => {
    const literal = /^'([a-z0-9-]+)'$/.exec(token);
    if (literal) return literal[1];
    const viaConstant = new RegExp(
      `^export const ${token}(?::[^=]+)? = '([a-z0-9-]+)';$`,
      'm',
    ).exec(source);
    return viaConstant ? viaConstant[1] : `UNRESOLVED:${token}`;
  });
  expect(names.filter((name) => name.startsWith('UNRESOLVED:'))).toEqual([]);
  return names;
}

function flatten(value: unknown, prefix = '', keys: string[] = []): string[] {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, nested] of Object.entries(value)) {
      flatten(nested, prefix ? `${prefix}.${key}` : key, keys);
    }
    return keys;
  }
  if (prefix) keys.push(prefix);
  return keys;
}

describe('operator portal copy', () => {
  it('offers exactly the same keys in both locales', () => {
    expect(flatten(PLATFORM_MESSAGES.ar.platform).sort()).toEqual(
      flatten(PLATFORM_MESSAGES.en.platform).sort(),
    );
  });

  it('leaves no Arabic string as its English original', () => {
    /**
     * TWO VALUES ARE THE SAME IN BOTH LOCALES BECAUSE THEY CONTAIN NO LANGUAGE, and they are named
     * here rather than quietly skipped by a heuristic.
     *
     * `inventory.hostedInValue` is two slots and a separator; `provisioning.ageUnknown` is an em
     * dash. Inventing a different Arabic spelling for either would be a translation of nothing, and
     * dropping the keys would put the separator and the dash into a `.tsx` as literals — which is
     * what `check-hardcoded-ui-strings` exists to refuse.
     *
     * The list is exact, so a third value copied across from English by accident still fails.
     */
    const IDENTICAL_BY_NATURE = ['inventory.hostedInValue', 'provisioning.ageUnknown'];

    // A copied English value passes a key-parity check and still ships an untranslated screen.
    const arabic = PLATFORM_MESSAGES.ar.platform;
    const english = PLATFORM_MESSAGES.en.platform;
    const arabicValues = JSON.parse(JSON.stringify(arabic)) as Record<string, unknown>;
    const englishValues = JSON.parse(JSON.stringify(english)) as Record<string, unknown>;

    const exempt = flatten(englishValues).filter((key) => IDENTICAL_BY_NATURE.includes(key));
    // The exemptions must still NAME REAL KEYS. A renamed key would otherwise silently exempt
    // nothing while looking like it exempts something.
    expect(exempt.sort()).toEqual([...IDENTICAL_BY_NATURE].sort());

    for (const key of flatten(englishValues)) {
      if (IDENTICAL_BY_NATURE.includes(key)) continue;
      const read = (source: unknown) =>
        key.split('.').reduce<unknown>((node, segment) => {
          return node && typeof node === 'object'
            ? (node as Record<string, unknown>)[segment]
            : undefined;
        }, source);
      expect(`${key}=${String(read(arabicValues))}`).not.toBe(
        `${key}=${String(read(englishValues))}`,
      );
    }
  });

  it('labels every lifecycle state the contract can return', () => {
    // A state with no entry renders as its machine name in both locales, in front of an operator.
    const labelled = Object.keys(PLATFORM_MESSAGES.en.platform.lifecycle).sort();
    expect(labelled).toEqual([...TENANT_LIFECYCLE_STATES].sort());
  });

  it('keeps every label reachable from the screen that renders it', () => {
    // A key nobody renders is dead copy that still has to be translated and reviewed; a key a
    // screen renders and the catalog lacks is a machine name in front of an operator. Both are
    // caught by reading the components as text, which is all this harness can do — `apps/web`
    // has no jsdom and `jest.config.js` matches `*.spec.ts` only, so no component renders here.
    const componentSource = COPY_KEY_SOURCES.map(readComponent).join('\n');

    const namespaces = [
      'inventory',
      'create',
      'approve',
      'provisioning',
      'health',
      'lifecycleAction',
      'detail',
      'shell',
      'staff',
      'planFeatures',
    ] as const;

    /**
     * `lifecycle` is EXCLUDED BY NAME, not forgotten.
     *
     * Its keys are the lifecycle states, looked up as `lifecycle(entry.lifecycleState)` — a variable,
     * so no literal appears in any component and every key would fail the check below. Its own test,
     * "labels every lifecycle state the contract can return", covers it against the contract's list,
     * which is a stronger check than this one.
     *
     * The pin exists because a namespace added to the copy and forgotten here is copy that no test
     * looks at in either direction. Adding one now forces a choice between listing it above and
     * naming it here with a reason.
     */
    const notLiterallyReferenced = ['lifecycle'] as const;
    expect([...namespaces, ...notLiterallyReferenced].sort()).toEqual(
      Object.keys(PLATFORM_MESSAGES.en.platform).sort(),
    );
    for (const namespace of namespaces) {
      for (const key of flatten(PLATFORM_MESSAGES.en.platform[namespace])) {
        expect(`${namespace}.${key}=${componentSource.includes(`'${key}'`)}`).toBe(
          `${namespace}.${key}=true`,
        );
      }
    }
  });

  it('resolves every key the screens actually ask for, in both locales', () => {
    // THE INVERSE OF THE TEST ABOVE, and the direction an operator meets. That one proves a catalog
    // key is mentioned somewhere in the source; it does not prove a `t('...')` call has a key behind
    // it. `next-intl` renders a key it cannot find AS THE KEY, so a single typo puts
    // `platform.approve.submiting` in the Actions column, in both locales, and every existing test
    // here stays green.
    const asked: Array<[string, string]> = [];

    for (const file of COMPONENT_FILES) {
      const source = readComponent(file);

      // The translator variables this file declared, and the namespace each one is bound to.
      const namespaceOf = new Map<string, string>();
      for (const [, variable, namespace] of source.matchAll(
        /const\s+(\w+)\s*=\s*useTranslations\('platform\.(\w+)'\)/g,
      )) {
        namespaceOf.set(variable, namespace);
      }
      // A file whose translators stopped being recognisable would make this test pass by asking
      // nothing, which is the failure mode the test exists to avoid.
      expect(`${file} translators=${namespaceOf.size > 0}`).toBe(`${file} translators=true`);

      for (const [variable, namespace] of namespaceOf) {
        for (const [, key] of source.matchAll(new RegExp(`\\b${variable}\\('([^']+)'`, 'g'))) {
          asked.push([namespace, key]);
        }
      }
    }

    expect(`asked=${asked.length > 0}`).toBe('asked=true');

    for (const [namespace, key] of asked) {
      for (const locale of ['en', 'ar'] as const) {
        const catalog = PLATFORM_MESSAGES[locale].platform as unknown as Record<string, unknown>;
        const resolved = key
          .split('.')
          .reduce<unknown>(
            (node, segment) =>
              node && typeof node === 'object'
                ? (node as Record<string, unknown>)[segment]
                : undefined,
            catalog[namespace],
          );
        expect(`${locale}:${namespace}.${key}=${typeof resolved}`).toBe(
          `${locale}:${namespace}.${key}=string`,
        );
      }
    }
  });
});

describe('the provisioning step an operator reads', () => {
  /**
   * A `Map`, so `Object.entries` on it is EMPTY and both loops below would assert nothing.
   *
   * That is not a hypothetical: the first version of these two tests did exactly that and passed
   * against copy mutated to read `bootstrap-iam-roles`. The count assertion is what makes an empty
   * loop red instead of green, and it is the reason it is here rather than tidied away.
   */
  const steps = [...PROVISIONING_STEP_LABEL_KEYS.entries()];

  it('reads the whole step map, rather than looping over nothing', () => {
    // `[...map.entries()].length` is ALWAYS `map.size`, so the assertion that used to sit here was
    // a constant compared to itself. This one is the line that actually does the work the comment
    // above describes: an empty map makes every loop below vacuous, and vacuous is green.
    expect(steps.length).toBeGreaterThan(0);
  });

  it('has a sentence for every step the owner’s saga can actually reach', () => {
    /**
     * PINNED TO THE OWNER'S TABLE, not to itself. Nothing tied this map to `TENANT_CREATE_STEPS`,
     * so a step added upstream left every gate here green and put "a step this screen has no name
     * for" on the one screen an operator opens to find out what a step is doing.
     *
     * A SUPERSET IS ALLOWED, and deliberately: a label for a step the current saga no longer runs
     * costs a translated string and nothing else, while a MISSING label is the degrade. So this
     * asserts coverage rather than equality.
     */
    for (const step of ownerCreateSteps()) {
      expect(`${step} labelled=${PROVISIONING_STEP_LABEL_KEYS.has(step)}`).toBe(
        `${step} labelled=true`,
      );
    }
  });

  it('translates every step the console will name, in both locales', () => {
    // The step is looked up through a variable, so the literal-call gate above cannot see it. A key
    // missing here puts `platform.provisioning.stepVerify` on the screen instead of a sentence.
    for (const [, key] of steps) {
      for (const locale of ['en', 'ar'] as const) {
        const label = (
          PLATFORM_MESSAGES[locale].platform.provisioning as unknown as Record<string, unknown>
        )[key];
        expect(`${locale}:${key}=${typeof label}`).toBe(`${locale}:${key}=string`);
      }
    }
  });

  it('never puts a machine identifier in front of a person', () => {
    // The defect this closes: `currentStep` went straight into `inFlightStep`'s slot, so an
    // operator read "Now doing: bootstrap-iam-roles", in English, on an Arabic screen.
    for (const [stepId, key] of steps) {
      for (const locale of ['en', 'ar'] as const) {
        const label = String(
          (PLATFORM_MESSAGES[locale].platform.provisioning as unknown as Record<string, unknown>)[
            key
          ],
        );
        expect(`${locale}:${stepId} echoes the id=${label.includes(stepId)}`).toBe(
          `${locale}:${stepId} echoes the id=false`,
        );
      }
    }
  });
});

describe('the refusal an operator reads when an approval fails', () => {
  /**
   * IT IS THE SAME MAP AS THE OTHER FIVE ACTIONS NOW, and that is why the approve-only one is gone.
   *
   * `platform.approve` used to carry four sentences of its own — `refused`, `rejected`, `conflict`,
   * `unavailable` — because approve was an inline button with its own failure line. It is the sixth
   * action of `TenantLifecycleActionDialog`, so `lifecycleFailureMessageKey` answers it, and that
   * function answers BETTER: it names the missing permission on a refusal and the owner's own
   * `tenancy_*` code on a rejection, where the deleted set had one generic sentence per status.
   *
   * CORRECTED: that relocation had not happened. This note claimed `LIFECYCLE_ACTION_REFUSED_KEYS` "is
   * enumerated below for all six actions", and the only enumeration below read `.approve` — so five
   * actions' permission sentences, and all eleven of `TENANCY_REFUSAL_MESSAGE_KEYS`' owner sentences,
   * were covered by nothing in either locale. A missing one renders the raw key at an operator, which
   * is the defect this whole copy file exists against. Both maps are in the resolution test now, and
   * this approve-only case is kept because it is the one with the deleted-bundle history above.
   */
  it('names the missing permission for an approval, in both locales', () => {
    for (const locale of ['en', 'ar'] as const) {
      const message = (
        PLATFORM_MESSAGES[locale].platform.lifecycleAction as unknown as Record<string, unknown>
      )[LIFECYCLE_ACTION_REFUSED_KEYS.approve];
      expect(`${locale}:approve=${typeof message}`).toBe(`${locale}:approve=string`);
    }
  });

  it('leaves no approve-only refusal copy behind for a screen to reach for', () => {
    // Both directions: a leftover key here is copy nothing renders, and a screen still reaching for
    // one would print `platform.approve.conflict` at an operator.
    expect(Object.keys(PLATFORM_MESSAGES.en.platform.approve).sort()).toEqual([
      'noticeApproved',
      'noticeInterrupted',
      'noticeSubmitting',
    ]);
  });
});

describe('the copy for an outcome nobody can know', () => {
  /**
   * THE OWNER PERSISTS BEFORE IT REPLIES — `services/tenancy/src/tenancy.service.ts:313-346` on
   * create, `:222-228` on approve. So on the one branch where the console could not classify the
   * answer, "nothing was created" and "nothing changed" are not facts. They are guesses, and the
   * one they invite — create the customer again — is the guess that makes two.
   *
   * These phrases stay legal on 400 and 409, which is why those keys are deliberately not read
   * here: those are the owner looking and answering.
   */
  const CLAIMS_AN_OUTCOME = {
    en: ['Nothing was created', 'Nothing changed', 'did not go through', 'could not be created'],
    ar: ['لم يتم إنشاء أي شيء', 'لم يتغيّر شيء', 'لم تكتمل الموافقة', 'تعذّر إنشاء العميل'],
  } as const;

  it('never states an outcome on the branch where the outcome is unknown', () => {
    for (const locale of ['en', 'ar'] as const) {
      const unknownOutcomeCopy = [
        PLATFORM_MESSAGES[locale].platform.create.unavailableTitle,
        PLATFORM_MESSAGES[locale].platform.create.unavailableDescription,
        PLATFORM_MESSAGES[locale].platform.create.unavailableRecheck,
        // Approve's own `unavailable` sentence is gone: it is the sixth action of the shared dialog,
        // so it reads `lifecycleAction.unavailable` like the other five — and that sentence is
        // covered here rather than dropped, because it is the one this whole block exists for.
        PLATFORM_MESSAGES[locale].platform.lifecycleAction.unavailable,
        // The note this operator is left holding when their own request was interrupted. It must not
        // claim an outcome either: the owner writes `approvedBy` before it replies.
        PLATFORM_MESSAGES[locale].platform.approve.noticeInterrupted,
      ];

      for (const sentence of unknownOutcomeCopy) {
        for (const claim of CLAIMS_AN_OUTCOME[locale]) {
          expect(`${locale}/${claim}=${sentence.includes(claim)}`).toBe(`${locale}/${claim}=false`);
        }
      }
    }
  });

  it('still lets the owner’s own definitive refusals say nothing was created', () => {
    // The inverse, so the rule above cannot be satisfied by draining every branch of meaning. A 400
    // and a 409 ARE knowable, and an operator told "we do not know" four times stops reading.
    expect(PLATFORM_MESSAGES.en.platform.create.rejectedDescription).toContain(
      'Nothing was created',
    );
    expect(PLATFORM_MESSAGES.en.platform.create.conflictDescription).toContain(
      'Nothing was created',
    );
    // Approve's rejection now reads through the shared dialog's `rejected`, which says the same
    // thing for all six actions.
    expect(PLATFORM_MESSAGES.en.platform.lifecycleAction.rejected).toContain('Nothing changed');
  });

  it('keeps the promise across a close, in every dialog that makes it', () => {
    /**
     * THE COPY IS ONLY TRUE WHILE THE KEY SURVIVES. Both dialogs state that pressing the button
     * again sends the SAME request; Cancel, Escape and a click on the overlay all route through
     * one open handler, and that handler used to mint a fresh `crypto.randomUUID()` on the way
     * back in. So the operator was told "this cannot create a second customer" and then handed a
     * request that could.
     *
     * `reopenKeepsRequest` is the pure rule, tested next door against `nextWriteAttempt` so the
     * two cannot disagree. What this asserts is that the dialogs actually CONSULT it — nothing
     * renders a component in this harness, so reading the source is what is available.
     */
    for (const file of [
      path.join('components', 'platform', 'create-tenant-dialog.tsx'),
      path.join('components', 'platform', 'tenant-lifecycle-action-dialog.tsx'),
    ]) {
      const source = readComponent(file);
      expect(`${file} mints a key=${source.includes('crypto.randomUUID()')}`).toBe(
        `${file} mints a key=true`,
      );
      expect(`${file} guards the reopen=${source.includes('!reopenKeepsRequest(outcome)')}`).toBe(
        `${file} guards the reopen=true`,
      );
    }
  });
});

describe('the health dot an operator scans the list with', () => {
  /**
   * Consulted through a VARIABLE, like the approve map above, so the literal-`t('…')` gate cannot
   * see these keys at all. Without this block, deleting one from both catalogs leaves every other
   * copy test green and puts `platform.health.stopped` in the first column of every suspended row.
   */
  const healths = Object.entries(TENANT_HEALTH_MESSAGE_KEYS);

  it('has a word for every health the console can derive, and loops over them', () => {
    expect(Object.keys(TENANT_HEALTH_MESSAGE_KEYS).sort()).toEqual([...TENANT_HEALTHS].sort());
    expect(healths.length).toBe(TENANT_HEALTHS.length);
    expect(healths.length).toBeGreaterThan(0);
  });

  it('resolves every one of those words in both locales', () => {
    for (const [health, key] of healths) {
      for (const locale of ['en', 'ar'] as const) {
        const label = (
          PLATFORM_MESSAGES[locale].platform.health as unknown as Record<string, unknown>
        )[key];
        expect(`${locale}:${health}->${key}=${typeof label}`).toBe(
          `${locale}:${health}->${key}=string`,
        );
      }
    }
  });

  it('never gives two healths the same word', () => {
    // THE DOT IS `aria-hidden` AND THE WORD IS THE ACCESSIBLE NAME. Two healths sharing a word
    // makes colour the only thing separating them, which is exactly the state a colour-blind or
    // screen-reader operator cannot read. "Being set up" and "Not known — needs a look" are the
    // pair this protects: one is reassuring and the other is a customer nobody has looked at.
    for (const locale of ['en', 'ar'] as const) {
      const catalog = PLATFORM_MESSAGES[locale].platform.health as unknown as Record<
        string,
        string
      >;
      const words = TENANT_HEALTHS.map((health) => catalog[TENANT_HEALTH_MESSAGE_KEYS[health]]);
      expect(`${locale}:distinct=${new Set(words).size}`).toBe(
        `${locale}:distinct=${TENANT_HEALTHS.length}`,
      );
    }
  });
});

describe('the copy for suspend and reactivate', () => {
  const failures = Object.entries(LIFECYCLE_ACTION_MESSAGE_KEYS);

  it('has a message for every refusal the dialog can classify, and loops over them', () => {
    expect(Object.keys(LIFECYCLE_ACTION_MESSAGE_KEYS).sort()).toEqual(
      [...LIFECYCLE_ACTION_FAILURE_STATUSES].sort(),
    );
    expect(failures.length).toBe(LIFECYCLE_ACTION_FAILURE_STATUSES.length);
    expect(failures.length).toBeGreaterThan(0);
  });

  it('resolves every key both directions of the dialog reads, in both locales', () => {
    const keys = [
      ...failures.map(([, key]) => key),
      ...TENANT_LIFECYCLE_ACTIONS.flatMap((action) =>
        Object.values(LIFECYCLE_ACTION_COPY_KEYS[action]),
      ),
      // The permission sentence per action, and the owner's own refusal sentence per code. Both are
      // consulted through a variable, so the literal-`t('…')` gate cannot see them — enumerating them
      // here is the only thing that does. See the corrected note above for what was not covered.
      ...Object.values(LIFECYCLE_ACTION_REFUSED_KEYS),
      ...TENANCY_REFUSAL_MESSAGE_KEYS.values(),
    ];
    expect(keys.length).toBeGreaterThan(failures.length);
    // Neither map may go empty and make its share of the loop vacuous.
    expect(Object.keys(LIFECYCLE_ACTION_REFUSED_KEYS).sort()).toEqual(
      [...TENANT_LIFECYCLE_ACTIONS].sort(),
    );
    expect(TENANCY_REFUSAL_MESSAGE_KEYS.size).toBeGreaterThanOrEqual(13);

    for (const key of keys) {
      for (const locale of ['en', 'ar'] as const) {
        const message = (
          PLATFORM_MESSAGES[locale].platform.lifecycleAction as unknown as Record<string, unknown>
        )[key];
        expect(`${locale}:${key}=${typeof message}`).toBe(`${locale}:${key}=string`);
      }
    }
  });

  it('never states an outcome on the branch where the outcome is unknown', () => {
    /**
     * The defect this whole lane exists not to repeat. `services/tenancy` persists before it
     * replies, so on the branch this console could not classify, "nothing changed" is a GUESS —
     * and the retry it invites is what turned one business into two customers the last time.
     */
    const CLAIMS_AN_OUTCOME = {
      en: ['Nothing changed', 'did not go through', 'was not suspended', 'was not reactivated'],
      ar: ['لم يتغيّر شيء', 'لم يتم التعليق', 'لم تتم إعادة التفعيل'],
    } as const;

    for (const locale of ['en', 'ar'] as const) {
      const catalog = PLATFORM_MESSAGES[locale].platform.lifecycleAction;
      for (const sentence of [catalog.unavailable, catalog.sameRequest]) {
        for (const claim of CLAIMS_AN_OUTCOME[locale]) {
          expect(`${locale}/${claim}=${sentence.includes(claim)}`).toBe(`${locale}/${claim}=false`);
        }
      }
    }
  });

  it('still lets the owner’s own definitive refusals say nothing changed', () => {
    // The inverse, so the rule above cannot be satisfied by draining every branch of meaning.
    expect(PLATFORM_MESSAGES.en.platform.lifecycleAction.rejected).toContain('Nothing changed');
  });
});

describe('the detail screen’s diagnosis of a stuck customer', () => {
  const nextActions = Object.entries(SETUP_NEXT_ACTION_KEYS);
  const stepStates = [...STEP_STATE_MESSAGE_KEYS.entries()];

  it('has a next action for every diagnosis the screen can reach, and loops over them', () => {
    // A diagnosis with no "and what do I do about it" is a status message with extra words.
    expect(Object.keys(SETUP_NEXT_ACTION_KEYS).sort()).toEqual([...SETUP_DIAGNOSIS_KINDS].sort());
    expect(nextActions.length).toBe(SETUP_DIAGNOSIS_KINDS.length);
    expect(nextActions.length).toBeGreaterThan(0);
  });

  it('resolves every next action in both locales', () => {
    for (const [kind, key] of nextActions) {
      for (const locale of ['en', 'ar'] as const) {
        const message = (
          PLATFORM_MESSAGES[locale].platform.detail as unknown as Record<string, unknown>
        )[key];
        expect(`${locale}:${kind}->${key}=${typeof message}`).toBe(
          `${locale}:${kind}->${key}=string`,
        );
      }
    }
  });

  it('reads the whole step-state map, rather than looping over nothing', () => {
    // A `Map`, so `Object.entries` on it is EMPTY and the loop below would assert nothing — the
    // trap the provisioning-step tests above already fell into once. The `.toBe(map.size)` line
    // that used to sit beside this one compared a constant to itself and never could.
    expect(stepStates.length).toBeGreaterThan(0);
  });

  it('has a word for every step state the owner can record', () => {
    // Pinned to `TENANCY_STEP_STATES` rather than to itself: a state added upstream otherwise
    // reads as "in a state this screen has no name for" with every gate here green.
    for (const state of ownerCodes('TENANCY_STEP_STATES')) {
      expect(`${state} named=${STEP_STATE_MESSAGE_KEYS.has(state)}`).toBe(`${state} named=true`);
    }
  });

  it('translates every step state, and never echoes the machine name', () => {
    for (const [stateId, key] of stepStates) {
      for (const locale of ['en', 'ar'] as const) {
        const label = (
          PLATFORM_MESSAGES[locale].platform.detail as unknown as Record<string, unknown>
        )[key];
        expect(`${locale}:${stateId}->${key}=${typeof label}`).toBe(
          `${locale}:${stateId}->${key}=string`,
        );
        expect(`${locale}:${stateId} echoes=${String(label).includes(stateId)}`).toBe(
          `${locale}:${stateId} echoes=false`,
        );
      }
    }
  });
});

describe('the reason an operator reads for a customer being stuck', () => {
  /**
   * THE DEFECT THIS CLOSES, AND WHY THE TEST ABOVE COULD NOT SEE IT.
   *
   * `detailSafe` and `failureCode` are machine tokens exactly as `currentStep` is — every value
   * either one can hold is a snake_case id out of `TENANCY_DETAIL_CODES` or
   * `TENANCY_OPERATION_ERROR_CODES`, and `safeDetail()` REPLACES anything else rather than
   * relaying it. The screen printed them straight into a sentence, so the headline answer read
   * "Waiting on: placement_cell_not_configured" and every timeline row carried
   * `realm_clients_roles_converged`, in English, in both locales.
   *
   * "Never puts a machine identifier in front of a person" existed and stayed green because it
   * only walked the STEP map. It walks this one now, and the lane's fixtures were prose the owner
   * cannot write, which is what made the leak look like rendered copy.
   */
  const reasons = [...SETUP_REASON_MESSAGE_KEYS.entries()];

  it('reads the whole reason map, rather than looping over nothing', () => {
    expect(reasons.length).toBeGreaterThan(0);
  });

  it('has a sentence for every reason the owner is able to record', () => {
    // PINNED TO BOTH OWNER VOCABULARIES. A code added upstream and not mapped here degrades to "a
    // reason this screen has no name for" — honest, and useless on the one screen whose entire job
    // is to say why a customer is stuck. Red here is a five-minute copy edit; green over a missing
    // code is a screen that quietly stops answering.
    const owner = [
      ...ownerCodes('TENANCY_DETAIL_CODES'),
      ...ownerCodes('TENANCY_OPERATION_ERROR_CODES'),
    ];
    expect(owner.length).toBeGreaterThan(0);

    for (const code of owner) {
      expect(`${code} explained=${SETUP_REASON_MESSAGE_KEYS.has(code)}`).toBe(
        `${code} explained=true`,
      );
    }
  });

  it('names no code the owner cannot write, so a dead entry cannot hide a live gap', () => {
    const owner = new Set([
      ...ownerCodes('TENANCY_DETAIL_CODES'),
      ...ownerCodes('TENANCY_OPERATION_ERROR_CODES'),
    ]);
    for (const [code] of reasons) {
      expect(`${code} is the owner’s=${owner.has(code)}`).toBe(`${code} is the owner’s=true`);
    }
  });

  it('translates every reason in both locales', () => {
    // Looked up through a VARIABLE, so the literal-`t('…')` gate at the top of this file cannot see
    // one of these keys. A key missing from the catalog renders as `platform.detail.reasonX`.
    for (const [code, key] of reasons) {
      for (const locale of ['en', 'ar'] as const) {
        const message = (
          PLATFORM_MESSAGES[locale].platform.detail as unknown as Record<string, unknown>
        )[key];
        expect(`${locale}:${code}->${key}=${typeof message}`).toBe(
          `${locale}:${code}->${key}=string`,
        );
      }
    }
  });

  it('never puts one of these machine identifiers in front of a person', () => {
    for (const [code, key] of reasons) {
      for (const locale of ['en', 'ar'] as const) {
        const message = String(
          (PLATFORM_MESSAGES[locale].platform.detail as unknown as Record<string, unknown>)[key],
        );
        // A snake_case token is a machine identifier wherever it appears in a sentence.
        if (code.includes('_')) {
          expect(`${locale}:${code} echoes the id=${message.includes(code)}`).toBe(
            `${locale}:${code} echoes the id=false`,
          );
        }
        // Two of the owner's codes are ordinary English words (`approved`, `activated`), so the
        // substring rule would refuse a perfectly good sentence for them. What must still hold is
        // that the copy is a SENTENCE rather than the token handed back unchanged — which is
        // exactly what an author copying the id across as a placeholder would produce.
        expect(`${locale}:${code} is the id verbatim=${message.trim() === code}`).toBe(
          `${locale}:${code} is the id verbatim=false`,
        );
      }
    }
  });

  it('has a sentence for a reason it has never heard of', () => {
    // The fall-through the screen uses. Without it an unmapped code would render as itself.
    for (const locale of ['en', 'ar'] as const) {
      const message = (
        PLATFORM_MESSAGES[locale].platform.detail as unknown as Record<string, unknown>
      ).unnamedReason;
      expect(`${locale}:unnamedReason=${typeof message}`).toBe(`${locale}:unnamedReason=string`);
    }
  });

  it('renders no raw owner token on the detail screen, in any branch', () => {
    /**
     * THE DIRECT ASSERTION, because the maps above prove copy exists and not that it is consulted.
     * `apps/web` has no jsdom and this harness matches `*.spec.ts` only, so the screen cannot be
     * rendered here — reading it as text is what is available, and it is what caught this.
     *
     * The three leaks were `{ detail: waitingOn }`, `step.detailSafe` in the timeline, and the
     * failure code presented as the explanation. Every one of them is now a `reasonLabel(...)`
     * call, so the rule is: those fields may only enter JSX through that function.
     */
    const source = readComponent(
      path.join('components', 'platform', 'tenant-detail-workspace.tsx'),
    );

    expect(`consults the reason map=${source.includes('SETUP_REASON_MESSAGE_KEYS')}`).toBe(
      'consults the reason map=true',
    );
    // The raw fields, rendered rather than mapped. `{step.detailSafe}` and `detail: waitingOn` are
    // the two exact shapes that shipped.
    for (const leak of ['{step.detailSafe}', 'detail: waitingOn }', 'detail: diagnosis.detail']) {
      expect(`${leak} rendered raw=${source.includes(leak)}`).toBe(`${leak} rendered raw=false`);
    }
  });

  it('never states one action’s consequence under a row that offers the other', () => {
    /**
     * The standing footer under Actions printed SUSPEND's consequence unconditionally — "within a
     * minute every sign-in and every phone session ends" — under a `SUSPENDED` customer whose only
     * offered action is Reactivate, and under a `PENDING_APPROVAL` customer offered neither.
     *
     * Nothing renders this component in this harness, so the rule is asserted on the source: the
     * detail screen must not name a FIXED action's copy bundle at all. The dialog does that, one
     * click before the action is taken, for the direction actually being taken.
     */
    const source = readComponent(
      path.join('components', 'platform', 'tenant-detail-workspace.tsx'),
    );
    for (const action of TENANT_LIFECYCLE_ACTIONS) {
      expect(`${action} pinned in the detail screen=${source.includes(`KEYS.${action}.`)}`).toBe(
        `${action} pinned in the detail screen=false`,
      );
    }
  });
});
