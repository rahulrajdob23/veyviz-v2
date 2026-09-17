import { expect, test, devices, type BrowserContext, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { enterpriseReportFixture } from './helpers/enterprise-report-fixture';
import { seedLocalSession } from './helpers/local-auth';

const execFileAsync = promisify(execFile);
const username = process.env.E2E_PROD_ADMIN_USERNAME;
const password = process.env.E2E_PROD_ADMIN_PASSWORD;
const tenant = process.env.E2E_DEFAULT_TENANT ?? 'test1';
const evidenceDir = process.env.R1CD_EVIDENCE_DIR;
const localEvidenceMode = process.env.R1CD_LOCAL_EVIDENCE === '1';
const webRoot = path.resolve(__dirname, '../..');
const authBootstrap = path.join(webRoot, 'tests', 'e2e', 'helpers', 'prod-auth-bootstrap.cjs');

type Scope = { kind: 'named_area' | 'boundary' | 'site'; id: string; label: string };

function fact(
  metric: 'area_people_count' | 'entry_crossings' | 'exit_crossings' | 'mall_occupancy_estimate',
  value: number | null,
  scope: Scope,
) {
  const available = value !== null;
  return {
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId: tenant,
    metric,
    unit: metric.endsWith('_crossings') ? 'crossings' : 'people',
    calculation: metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading',
    scope,
    status: available ? 'available' : 'unavailable',
    value,
    observedAt: available ? '2026-09-07T05:12:00.000Z' : null,
    businessDate: available ? '2026-09-07' : null,
    timezone: available ? 'Asia/Kolkata' : null,
    timePolicyVersion: available ? 1 : null,
    quality: { state: available ? 'good' : 'unknown' },
    source: available
      ? {
          perimeterOrBoundaryIds: [scope.id],
          methodVersion: 'r1cd-controlled-fixture-v1',
          exactness: 'direct_observation',
        }
      : null,
    ...(available ? {} : { reason: 'direct_reading_missing' }),
  };
}

function operatorFacts(estimate = 230) {
  const foodCourt = { kind: 'named_area', id: 'food-court', label: 'Food Court' } as const;
  const measuredZero = { kind: 'named_area', id: 'atrium', label: 'Atrium' } as const;
  const missing = { kind: 'named_area', id: 'cinema', label: 'Cinema' } as const;
  const mainDoor = { kind: 'boundary', id: 'main-door', label: 'Main Door' } as const;
  const mall = { kind: 'site', id: 'r1a-test-mall', label: 'R1A Test Mall' } as const;
  return {
    responseVersion: 'operator.site-facts.v1',
    tenantId: tenant,
    siteId: 'r1a-test-mall',
    siteLabel: 'R1A Test Mall',
    reportingTime: {
      status: 'available',
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      window: {
        businessDate: '2026-09-07',
        startInclusive: '2026-09-07T01:30:00.000Z',
        endExclusive: '2026-09-08T01:30:00.000Z',
        timezone: 'Asia/Kolkata',
        timePolicyVersion: 1,
      },
    },
    areas: [
      fact('area_people_count', 87, foodCourt),
      fact('area_people_count', 0, measuredZero),
      fact('area_people_count', null, missing),
    ],
    boundaries: [
      {
        boundarySetId: 'main-door',
        label: 'Main Door',
        latestActivity: {
          entries: fact('entry_crossings', 3, mainDoor),
          exits: fact('exit_crossings', 1, mainDoor),
        },
        businessDayTotals: {
          entries: fact('entry_crossings', 1245, mainDoor),
          exits: fact('exit_crossings', 1015, mainDoor),
        },
        mallOccupancyEstimate: fact('mall_occupancy_estimate', estimate, mall),
      },
    ],
  };
}

function normalizedReportFacts() {
  const available = (value: number) => ({
    status: 'available' as const,
    value,
    observedAt: '2026-09-07T05:12:00.000Z',
  });
  const unavailable = {
    status: 'unavailable' as const,
    value: null,
    reason: 'not_configured',
    observedAt: null,
  };
  return {
    status: 'available' as const,
    siteId: 'r1a-test-mall',
    siteLabel: 'R1A Test Mall',
    reportingTime: {
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      businessDate: '2026-09-07',
    },
    areas: [
      { id: 'food-court', label: 'Food Court', currentPeople: available(87) },
      { id: 'atrium', label: 'Atrium', currentPeople: available(0) },
      { id: 'cinema', label: 'Cinema', currentPeople: unavailable },
    ],
    boundaries: [
      {
        id: 'main-door',
        label: 'Main Door',
        latestEntries: available(3),
        latestExits: available(1),
        dayEntries: available(1245),
        dayExits: available(1015),
        mallEstimate: available(230),
      },
    ],
  };
}

function controlledReportData(locale: 'en' | 'ar') {
  const generatedAt = '2026-09-08T01:52:50.376Z';
  const localizedClaims =
    locale === 'ar'
      ? [
          ['C-001', 'Food Court — الأشخاص الموجودون هنا الآن — 87.', 'supported'],
          ['C-002', 'Atrium — الأشخاص الموجودون هنا الآن — 0.', 'supported'],
          ['C-003', 'Cinema — الأشخاص الموجودون هنا الآن — غير متاح.', 'partial'],
          ['C-004', 'Main Door — أحدث حركة — دخول 3 / خروج 1.', 'supported'],
          ['C-005', 'تقدير الأشخاص في المركز — 230.', 'supported'],
        ]
      : [
          ['C-001', 'Food Court — People here now — 87.', 'supported'],
          ['C-002', 'Atrium — People here now — 0.', 'supported'],
          ['C-003', 'Cinema — People here now — Not available.', 'partial'],
          ['C-004', 'Main Door — Latest activity — 3 entries / 1 exit.', 'supported'],
          ['C-005', 'Mall people estimate — 230.', 'supported'],
        ];
  return {
    ...structuredClone(enterpriseReportFixture),
    meta: {
      ...enterpriseReportFixture.meta,
      siteName: 'R1A Test Mall',
      locale,
      direction: locale === 'ar' ? 'rtl' : 'ltr',
    },
    kpis: {
      ...enterpriseReportFixture.kpis,
      totalEntries: 1245,
      mallPeopleEstimate: 230,
      totalOccupancy: undefined,
      peakOccupancy: undefined,
    },
    summary: {
      status: 'Operational snapshot',
      text:
        locale === 'ar'
          ? 'بيانات أعداد الأشخاص للمواقع والأبواب الرئيسية خلال نافذة التقرير.'
          : 'People-count facts for key locations and doors during the reporting window.',
    },
    dataQuality: {
      label: locale === 'ar' ? 'مكتمل' : 'Complete',
      description:
        locale === 'ar'
          ? 'توفرت بيانات التقرير الأساسية لهذه النافذة.'
          : 'Core report facts were available for this reporting window.',
      tone: 'good',
      coveragePct: 83,
    },
    operatorFacts: normalizedReportFacts(),
    evidence: {
      schemaVersion: 'veyviz.reportEvidence.v1',
      sources: [
        {
          id: 'E-001',
          label: 'Analytics owner people-count facts',
          kind: 'aggregate',
          generatedAt,
          tenantId: tenant,
          site: 'r1a-test-mall',
          fields: ['areas', 'boundaries', 'reportingTime'],
          recordCount: 4,
          queryRef: 'analytics.operator_facts.current',
        },
      ],
      claims: localizedClaims.map(([id, text, status]) => ({
        id,
        text,
        type: 'metric',
        evidenceIds: ['E-001'],
        status,
      })),
      coverage: { supported: 4, partial: 1, unavailable: 0 },
      warnings: [],
    },
  };
}

function controlledReportHtml(locale: 'en' | 'ar') {
  if (locale === 'ar') {
    return `<!doctype html><html lang="ar" dir="rtl"><body><main><h1>تعداد الأشخاص الموثّق</h1><p>يوم التقارير 2026-09-07 · Asia/Kolkata · يبدأ في 07:00</p><section><h2>Food Court</h2><p>الأشخاص الموجودون هنا الآن: 87</p><h2>Atrium</h2><p>الأشخاص الموجودون هنا الآن: 0</p><h2>Cinema</h2><p>الأشخاص الموجودون هنا الآن: غير متاح</p></section><section><h2>Main Door</h2><p>أحدث حركة: دخول 3 · خروج 1</p><p>إجماليات يوم التقارير: دخول 1,245 · خروج 1,015</p><p>تقدير الأشخاص في المركز: 230</p><p>الرصيد الافتتاحي + الدخول − الخروج</p></section></main></body></html>`;
  }
  return `<!doctype html><html lang="en" dir="ltr"><body><main><h1>Verified people counts</h1><p>Reporting day 2026-09-07 · Asia/Kolkata · starts at 07:00</p><section><h2>Food Court</h2><p>People here now: 87</p><h2>Atrium</h2><p>People here now: 0</p><h2>Cinema</h2><p>People here now: Unavailable</p></section><section><h2>Main Door</h2><p>Latest movement: Entries 3 · Exits 1</p><p>Reporting-day totals: Entries 1,245 · Exits 1,015</p><p>Mall people estimate: 230</p><p>Opening balance + entries − exits</p></section></main></body></html>`;
}

function unexpectedConsoleErrors(messages: string[]) {
  return messages.filter(
    (message) =>
      !(
        message.includes("Blocked script execution in 'about:srcdoc'") &&
        message.includes("'allow-scripts'")
      ),
  );
}

async function authCookies() {
  expect(username, 'Missing supplied staging username').toBeTruthy();
  expect(password, 'Missing supplied staging password').toBeTruthy();
  const { stdout } = await execFileAsync('node', [authBootstrap], {
    cwd: webRoot,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_PROD_ADMIN_USERNAME: '',
      E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: username,
      E2E_PROD_PASSWORD: password,
      E2E_DEFAULT_TENANT: tenant,
    },
  });
  return JSON.parse(stdout) as Parameters<BrowserContext['addCookies']>[0];
}

async function authenticateContext(context: BrowserContext) {
  if (localEvidenceMode) {
    await seedLocalSession(context, 'admin');
    return;
  }
  await context.addCookies(await authCookies());
}

async function installFixture(context: BrowserContext) {
  await context.route(/\/web-api\/analytics\/operator-facts(?:\?|$)/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(operatorFacts()),
    });
  });
}

async function installReportFixture(context: BrowserContext, locale: 'en' | 'ar') {
  await context.route(/\/web-api\/reports\/template-(?:data|html)(?:\?|$)/, async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pathname.endsWith('/template-data')
          ? { data: controlledReportData(locale) }
          : { html: controlledReportHtml(locale) },
      ),
    });
  });
}

async function selectSite(page: Page) {
  const siteSelect = page.getByRole('combobox').first();
  await expect(siteSelect).toBeVisible();
  await siteSelect.click();
  await page.getByRole('option', { name: /^R1A Test Mall$/ }).click();
}

async function assertFixture(page: Page, arabic = false) {
  const panel = page.getByTestId('operator-facts-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('area-fact-food-court-value')).toHaveText('87');
  await expect(page.getByTestId('area-fact-atrium-value')).toHaveText('0');
  await expect(page.getByTestId('area-fact-cinema-value')).toHaveAttribute(
    'data-status',
    'unavailable',
  );
  await expect(page.getByTestId('boundary-fact-main-door-latest-entries')).toHaveText('3');
  await expect(page.getByTestId('boundary-fact-main-door-latest-exits')).toHaveText('1');
  await expect(page.getByTestId('boundary-fact-main-door-day-entries')).toHaveText('1,245');
  await expect(page.getByTestId('boundary-fact-main-door-day-exits')).toHaveText('1,015');
  await expect(page.getByTestId('boundary-fact-main-door-estimate')).toHaveText('230');
  await expect(page.getByTestId('reporting-time-policy')).toContainText('Asia/Kolkata');
  await expect(page.getByTestId('reporting-time-policy')).toContainText('07:00');
  await expect(panel).not.toContainText(/\b4\b/);
  await expect(panel).toContainText(arabic ? 'الأشخاص الموجودون هنا الآن' : 'People here now');
}

function currentKolkataReportingStart(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(Date.now())
      .map((part) => [part.type, part.value]),
  );
  const localDate = `${parts.year}-${parts.month}-${parts.day}`;
  if (`${parts.hour}:${parts.minute}` >= '07:00') return `${localDate}T07:00`;
  const previous = new Date(`${localDate}T00:00:00.000Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return `${previous.toISOString().slice(0, 10)}T07:00`;
}

test.describe('R1CD staged screen proof with controlled facts', () => {
  test.setTimeout(240_000);
  test.skip(!evidenceDir, 'R1CD_EVIDENCE_DIR is required');
  test.skip(!localEvidenceMode && (!username || !password), 'Supplied staging account is required');

  test('desktop Dashboard and Analytics separate count meanings', async ({ browser, baseURL }) => {
    await mkdir(evidenceDir!, { recursive: true });
    const context = await browser.newContext({
      baseURL,
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 1000 },
    });
    await authenticateContext(context);
    await installFixture(context);
    const page = await context.newPage();

    await page.goto('/en', { waitUntil: 'domcontentloaded' });
    await assertFixture(page);
    await page.screenshot({
      path: path.join(evidenceDir!, 'dashboard-food-court-main-door-desktop.png'),
      fullPage: true,
    });

    await page.goto('/en/analytics', { waitUntil: 'domcontentloaded' });
    await selectSite(page);
    await assertFixture(page);
    await expect(page.getByText('Saved entry crossings')).toBeVisible();
    await page.screenshot({
      path: path.join(evidenceDir!, 'analytics-food-court-main-door-desktop.png'),
      fullPage: true,
    });

    await context.close();
  });

  test('mobile PWA-sized and Arabic screens keep the same meanings', async ({
    browser,
    baseURL,
  }) => {
    await mkdir(evidenceDir!, { recursive: true });
    const context = await browser.newContext({
      ...devices['Pixel 7'],
      baseURL,
      ignoreHTTPSErrors: true,
    });
    await authenticateContext(context);
    await installFixture(context);
    const page = await context.newPage();

    await page.goto('/en', { waitUntil: 'domcontentloaded' });
    await assertFixture(page);
    await page.screenshot({
      path: path.join(evidenceDir!, 'dashboard-food-court-main-door-mobile.png'),
      fullPage: true,
    });

    const manifest = await context.request.get('/manifest.webmanifest');
    const serviceWorker = await context.request.get('/sw.js');
    expect(manifest.ok()).toBeTruthy();
    expect(serviceWorker.ok()).toBeTruthy();

    await page.goto('/ar', { waitUntil: 'domcontentloaded' });
    await assertFixture(page, true);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.screenshot({
      path: path.join(evidenceDir!, 'dashboard-food-court-main-door-arabic-mobile.png'),
      fullPage: true,
    });

    await context.close();
  });

  test('Reports keeps direct counts, movement, daily totals, and the mall estimate distinct in English and Arabic', async ({
    browser,
    baseURL,
  }) => {
    await mkdir(evidenceDir!, { recursive: true });
    const desktop = await browser.newContext({
      baseURL,
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 1100 },
    });
    await authenticateContext(desktop);
    await installReportFixture(desktop, 'en');
    const page = await desktop.newPage();
    const desktopConsoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') desktopConsoleErrors.push(message.text());
    });
    await page.goto('/en/reports/template?site=r1a-test-mall', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByText('Enterprise HTML Preview')).toBeVisible({ timeout: 60_000 });
    const report = page.frameLocator('iframe[title="Enterprise report preview"]');
    const reportBody = report.locator('body');
    await expect(reportBody).toContainText('Verified people counts');
    await expect(reportBody).toContainText('Food Court');
    await expect(reportBody).toContainText('People here now: 87');
    await expect(reportBody).toContainText('People here now: 0');
    await expect(reportBody).toContainText('People here now: Unavailable');
    await expect(reportBody).toContainText('Latest movement: Entries 3 · Exits 1');
    await expect(reportBody).toContainText('Reporting-day totals: Entries 1,245 · Exits 1,015');
    await expect(reportBody).toContainText('Mall people estimate: 230');
    await expect(reportBody).toContainText('Asia/Kolkata');
    await expect(reportBody).toContainText('starts at 07:00');
    await expect(reportBody).not.toContainText(/current occupancy|average occupancy/i);
    await expect(page.getByTestId('report-area-food-court-value')).toHaveText('87');
    await expect(page.getByTestId('report-area-atrium-value')).toHaveText('0');
    await expect(page.getByTestId('report-area-cinema-value')).toHaveText('Not available');
    await expect(page.getByTestId('report-boundary-main-door-latest')).toHaveText(
      '3 entries / 1 exit',
    );
    await expect(page.getByTestId('report-boundary-main-door-day-totals')).toHaveText(
      '1,245 entries / 1,015 exits',
    );
    await expect(page.getByTestId('report-boundary-main-door-estimate')).toHaveText('230');
    await expect(page.getByTestId('report-reporting-time')).toContainText('Asia/Kolkata');
    await expect(page.getByTestId('report-reporting-time')).toContainText('07:00');
    await page.getByRole('tab', { name: 'Review', exact: true }).click();
    await expect(
      page.getByRole('tabpanel', { name: 'Review' }).getByText('Mall people estimate', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByTestId('report-mall-people-estimate')).toHaveText('230');
    await expect(page.getByText('Current Occupancy')).toHaveCount(0);
    expect(unexpectedConsoleErrors(desktopConsoleErrors)).toEqual([]);
    await page.screenshot({
      path: path.join(evidenceDir!, 'reports-food-court-main-door-desktop.png'),
      fullPage: true,
    });
    await desktop.close();

    const mobile = await browser.newContext({
      ...devices['Pixel 7'],
      baseURL,
      ignoreHTTPSErrors: true,
    });
    await authenticateContext(mobile);
    await installReportFixture(mobile, 'ar');
    const mobilePage = await mobile.newPage();
    const mobileConsoleErrors: string[] = [];
    mobilePage.on('console', (message) => {
      if (message.type() === 'error') mobileConsoleErrors.push(message.text());
    });
    await mobilePage.goto('/ar/reports/template?site=r1a-test-mall', {
      waitUntil: 'domcontentloaded',
    });
    await expect(mobilePage.getByText('معاينة تقرير HTML المؤسسي')).toBeVisible({
      timeout: 60_000,
    });
    await expect(mobilePage.locator('html')).toHaveAttribute('dir', 'rtl');
    const arabicReport = mobilePage.frameLocator('iframe[title="معاينة التقرير المؤسسي"]');
    await expect(arabicReport.locator('html')).toHaveAttribute('dir', 'rtl');
    const arabicBody = arabicReport.locator('body');
    await expect(arabicBody).toContainText('تعداد الأشخاص الموثّق');
    await expect(arabicBody).toContainText('الأشخاص الموجودون هنا الآن: 87');
    await expect(arabicBody).toContainText('الأشخاص الموجودون هنا الآن: 0');
    await expect(arabicBody).toContainText('الأشخاص الموجودون هنا الآن: غير متاح');
    await expect(arabicBody).toContainText('أحدث حركة: دخول 3 · خروج 1');
    await expect(arabicBody).toContainText('إجماليات يوم التقارير: دخول 1,245 · خروج 1,015');
    await expect(arabicBody).toContainText('تقدير الأشخاص في المركز: 230');
    await expect(arabicBody).toContainText('Asia/Kolkata');
    await expect(arabicBody).toContainText('يبدأ في 07:00');
    await expect(arabicBody).not.toContainText(/Current Occupancy|Avg True Occupancy/);
    await expect(mobilePage.getByTestId('report-area-food-court-value')).toHaveText('87');
    await expect(mobilePage.getByTestId('report-area-atrium-value')).toHaveText('0');
    await expect(mobilePage.getByTestId('report-area-cinema-value')).toHaveText('غير متاح');
    await expect(mobilePage.getByTestId('report-boundary-main-door-latest')).toHaveText(
      'دخول 3 / خروج 1',
    );
    await expect(mobilePage.getByTestId('report-boundary-main-door-day-totals')).toHaveText(
      'دخول 1,245 / خروج 1,015',
    );
    await expect(mobilePage.getByTestId('report-boundary-main-door-estimate')).toHaveText('230');
    await expect(mobilePage.getByTestId('report-reporting-time')).toContainText('Asia/Kolkata');
    await expect(mobilePage.getByTestId('report-reporting-time')).toContainText('07:00');
    await mobilePage.getByRole('tab', { name: 'المراجعة', exact: true }).click();
    await expect(
      mobilePage
        .getByRole('tabpanel', { name: 'المراجعة' })
        .getByText('تقدير الأشخاص في المركز', { exact: true }),
    ).toBeVisible();
    await expect(mobilePage.getByTestId('report-mall-people-estimate')).toHaveText('230');
    await expect(mobilePage.getByText('مدعوم', { exact: true }).first()).toBeVisible();
    expect(unexpectedConsoleErrors(mobileConsoleErrors)).toEqual([]);
    await mobilePage.screenshot({
      path: path.join(evidenceDir!, 'reports-food-court-main-door-arabic-mobile.png'),
      fullPage: true,
    });
    await mobile.close();
  });

  test('administrator saves and reads the site reporting day', async ({ browser, baseURL }) => {
    await mkdir(evidenceDir!, { recursive: true });
    const context = await browser.newContext({
      baseURL,
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 1000 },
    });
    await authenticateContext(context);
    const page = await context.newPage();

    await page.goto('/en/inventory#sites', { waitUntil: 'domcontentloaded' });
    const savedPolicy = page.getByTestId('site-reporting-time-r1a-test-mall');
    await expect(savedPolicy).toBeVisible({ timeout: 60_000 });

    const desiredPolicy = /Asia\/Kolkata.*07:00/s;
    if (!(await savedPolicy.textContent())?.match(desiredPolicy)) {
      const siteRow = page.locator('li').filter({ hasText: 'R1A Test Mall' }).first();
      await siteRow.getByRole('button', { name: 'Edit' }).click();
      await page.getByLabel('Reporting timezone').fill('Asia/Kolkata');
      await page.getByLabel('Reporting day starts at').fill('07:00');
      await page.getByRole('button', { name: 'Update site details' }).click();
      await expect(savedPolicy).toContainText('Asia/Kolkata');
      await expect(savedPolicy).toContainText('07:00');
    }

    await page.screenshot({
      path: path.join(evidenceDir!, 'site-reporting-time-desktop.png'),
      fullPage: true,
    });
    await context.close();
  });

  test('administrator saves and reads the Food Court and Main Door setup in desktop and Arabic mobile views', async ({
    browser,
    baseURL,
  }) => {
    await mkdir(evidenceDir!, { recursive: true });
    const context = await browser.newContext({
      baseURL,
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 1100 },
    });
    await authenticateContext(context);
    const page = await context.newPage();

    await page.goto('/en/inventory#sites', { waitUntil: 'domcontentloaded' });
    const siteRow = page.locator('li').filter({ hasText: 'R1A Test Mall' }).first();
    await expect(siteRow).toBeVisible({ timeout: 60_000 });
    await siteRow.getByRole('button', { name: 'Edit' }).click();

    const setup = page.getByTestId('site-people-counting-setup');
    await expect(setup).toBeVisible();
    await setup.getByLabel('Area name').first().fill('Food Court');
    await setup.getByLabel('Camera').first().click();
    await page.getByRole('option', { name: /Food Court/ }).click();
    await setup.getByLabel('Source area ID').first().fill('food-court');
    await setup.getByLabel('Estimate name').first().fill('Main Door');
    await setup.getByLabel('Opening people count').first().fill('228');
    await setup.getByLabel('Opening count time').first().fill(currentKolkataReportingStart());
    await setup.getByLabel('Camera (boundary)').first().click();
    await page.getByRole('option', { name: /Main Door/ }).click();
    await setup.getByLabel('Boundary ID').first().fill('main-door-line');
    await setup.getByLabel('All exterior entrances and exits are included').check();
    await setup.getByLabel('These boundaries do not overlap').check();
    await expect(setup.getByTestId('people-counting-readiness')).toHaveText('Ready to calculate');
    await setup.getByRole('button', { name: 'Save people counting setup' }).click();
    await expect(page.getByText('People counting setup saved')).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    const reloadedSiteRow = page.locator('li').filter({ hasText: 'R1A Test Mall' }).first();
    await reloadedSiteRow.getByRole('button', { name: 'Edit' }).click();
    const reloadedSetup = page.getByTestId('site-people-counting-setup');
    await expect(reloadedSetup.getByLabel('Area name').first()).toHaveValue('Food Court');
    await expect(reloadedSetup.getByLabel('Estimate name').first()).toHaveValue('Main Door');
    await expect(reloadedSetup.getByLabel('Opening people count').first()).toHaveValue('228');
    await page.screenshot({
      path: path.join(evidenceDir!, 'site-people-counting-configured-desktop.png'),
      fullPage: true,
    });
    await context.close();

    const mobile = await browser.newContext({
      ...devices['Pixel 7'],
      baseURL,
      ignoreHTTPSErrors: true,
    });
    await authenticateContext(mobile);
    const mobilePage = await mobile.newPage();
    await mobilePage.goto('/ar/inventory#sites', { waitUntil: 'domcontentloaded' });
    const mobileSiteRow = mobilePage.locator('li').filter({ hasText: 'R1A Test Mall' }).first();
    await expect(mobileSiteRow).toBeVisible({ timeout: 60_000 });
    await mobileSiteRow.getByRole('button', { name: 'تعديل' }).click();
    const arabicSetup = mobilePage.getByTestId('site-people-counting-setup');
    await expect(arabicSetup).toBeVisible();
    await expect(arabicSetup.getByLabel('اسم المنطقة').first()).toHaveValue('Food Court');
    await expect(arabicSetup.getByLabel('اسم التقدير').first()).toHaveValue('Main Door');
    await expect(mobilePage.locator('html')).toHaveAttribute('dir', 'rtl');
    await mobilePage.screenshot({
      path: path.join(evidenceDir!, 'site-people-counting-configured-arabic-mobile.png'),
      fullPage: true,
    });
    await mobile.close();
  });
});
