/**
 * Operator portal copy (pack 02 WI-3).
 *
 * A separate module rather than keys in `en.json` / `ar.json`: the base catalogs are a shared
 * surface merged by the contracts lane, and this area's copy has one owner. `i18n/request.ts`
 * deep-merges it over the base catalog exactly as it does for the other area modules.
 *
 * Every key exists in both locales. `apps/web/i18n/messages/platform.spec.ts` proves the parity
 * structurally, and `tools/i18n/check-arabic-locales.mjs` reads this module for missing Arabic
 * keys and mojibake alongside the base namespaces.
 */

/**
 * THE WORKLIST'S COPY, and almost all of it is a replacement rather than an addition.
 *
 * What shipped was a record viewer: "Tenant inventory", "Every tenant on this cell, with the status
 * derived by the tenancy control plane" — three internal words in one subtitle — over eight columns
 * of the API record. An operator had to read every row to find the one that needed them.
 *
 * `description` is deleted rather than reworded. The headline above the table now states the whole
 * answer ("3 customers need you"), and a worklist that has said that needs no subtitle explaining
 * what a worklist is.
 */
const PLATFORM_INVENTORY_MESSAGES_EN = {
  title: 'Customers',
  refresh: 'Refresh',
  columns: {
    customer: 'Customer',
    status: 'What’s happening',
    since: 'Since',
    hostedIn: 'Hosted in',
    actions: 'Action',
  },
  cellUnassigned: 'Not placed yet',
  hostedInValue: '{region} · {cell}',
  configurationBehind: 'Their settings have fallen behind',
  /**
   * THE LARGEST THING ON THE PAGE, and it is never rendered as a zero before the read lands. "0
   * customers need you" over a list that has not been read yet is the failed-read-as-empty-result
   * defect wearing a headline.
   */
  headlineNeedsYou: '{count, plural, one {# customer needs you} other {# customers need you}}',
  headlineClear: 'Nothing needs you right now',
  bucketWaiting: 'Waiting for you',
  bucketBroken: 'Broken',
  bucketStuck: 'Stuck',
  bucketSettingUp: 'Setting up',
  bucketStopped: 'Stopped',
  bucketRunning: 'Running',
  filterLabel: 'Show',
  search: 'Search by name or address',
  searchLabel: 'Search customers',
  clearFilters: 'Clear filters',
  /**
   * FILTERED-TO-EMPTY IS ITS OWN STATE. The chips stay visible and highlighted, the message sits
   * inside the table, and it states the unfiltered total — otherwise an operator who has filtered to
   * "Broken" on a healthy cell is looking at the same blank space as one whose read failed.
   */
  emptyFilteredTitle: 'No customers match what you are showing',
  emptyFilteredBody:
    '{count, plural, one {# customer is on this cell} other {# customers are on this cell}}. Clear the filters to see them.',
  /**
   * THE SENTENCE THAT SHORTENS AN HOUR OF PRESSING REFRESH. Eight customers behind one unconfigured
   * setting is one platform problem, not eight rows of work.
   */
  causeGrouped:
    '{count, plural, one {# customer is stuck here} other {# customers are stuck here}}: {cause} Nothing will move them on their own.',
  causeIncludesHidden: 'This covers every customer, including ones your filters hide.',
  lastChecked: 'Last checked {age} ago',
  lastCheckedNever: 'Not checked yet',
  checking: 'Checking…',
  loading: 'Loading your customers…',
  emptyTitle: 'No customers yet',
  emptyDescription:
    'When you add your first customer, they appear here while they are being set up.',
  unreachableTitle: 'Could not reach the customer list',
  unreachableDescription: 'This is usually temporary. Try again.',
  unreachableReference: 'If it keeps happening, tell engineering it failed at {at}.',
  forbiddenTitle: 'You cannot see the customer list',
  forbiddenDescription:
    'You are signed in, but this account is not permitted to see customers. Ask an administrator for the “see customers” permission.',
  /**
   * ADDED BECAUSE "ASK AN ADMINISTRATOR" SENDS THE OPERATOR ON A HUNT. There is no role-management
   * screen anywhere in this console; permissions are granted when the operator realm is bootstrapped.
   * Saying so is the difference between a wait and a wasted afternoon.
   */
  forbiddenNoGrantPath:
    'Nobody can grant this from inside the product yet — permissions are set when the console is installed. Tell engineering.',
  retry: 'Try again',
  createCustomer: 'Add customer',
  errorTitle: 'This page stopped working',
  errorDescription:
    'Something on this screen failed in a way it was not expecting. Nothing you were looking at has been changed. Try again, and tell engineering if it keeps happening.',
};

const PLATFORM_INVENTORY_MESSAGES_AR = {
  title: 'العملاء',
  refresh: 'تحديث',
  columns: {
    customer: 'العميل',
    status: 'ما الذي يجري',
    since: 'منذ',
    hostedIn: 'مكان التشغيل',
    actions: 'الإجراء',
  },
  cellUnassigned: 'لم يتم التخصيص بعد',
  hostedInValue: '{region} · {cell}',
  configurationBehind: 'تأخّرت إعداداتهم',
  headlineNeedsYou:
    '{count, plural, zero {لا يوجد عملاء يحتاجون إليك} one {عميل واحد يحتاج إليك} two {عميلان يحتاجان إليك} few {# عملاء يحتاجون إليك} many {# عميلاً يحتاجون إليك} other {# عميل يحتاجون إليك}}',
  headlineClear: 'لا شيء يحتاج إليك الآن',
  bucketWaiting: 'بانتظارك',
  bucketBroken: 'متعطّل',
  bucketStuck: 'متوقّف',
  bucketSettingUp: 'قيد التجهيز',
  bucketStopped: 'موقوف',
  bucketRunning: 'يعمل',
  filterLabel: 'اعرض',
  search: 'ابحث بالاسم أو بالعنوان',
  searchLabel: 'البحث في العملاء',
  clearFilters: 'مسح عوامل التصفية',
  emptyFilteredTitle: 'لا يوجد عملاء يطابقون ما تعرضه',
  emptyFilteredBody:
    '{count, plural, zero {لا يوجد عملاء على هذه الخلية} one {يوجد عميل واحد على هذه الخلية} two {يوجد عميلان على هذه الخلية} few {يوجد # عملاء على هذه الخلية} many {يوجد # عميلاً على هذه الخلية} other {يوجد # عميل على هذه الخلية}}. امسح عوامل التصفية لرؤيتهم.',
  causeGrouped:
    '{count, plural, zero {لا أحد متوقّف هنا} one {عميل واحد متوقّف هنا} two {عميلان متوقّفان هنا} few {# عملاء متوقّفون هنا} many {# عميلاً متوقّفون هنا} other {# عميل متوقّفون هنا}}: {cause} ولن يتحرّك أي منهم من تلقاء نفسه.',
  causeIncludesHidden: 'يشمل هذا كل العملاء، بما فيهم من تخفيهم عوامل التصفية لديك.',
  lastChecked: 'آخر تحقّق قبل {age}',
  lastCheckedNever: 'لم يتم التحقّق بعد',
  checking: 'جارٍ التحقّق…',
  loading: 'جارٍ تحميل عملائك…',
  emptyTitle: 'لا يوجد عملاء بعد',
  emptyDescription: 'عند إضافة أول عميل لك، سيظهر هنا أثناء تجهيزه.',
  unreachableTitle: 'تعذّر الوصول إلى قائمة العملاء',
  unreachableDescription: 'هذا مؤقّت عادةً. أعد المحاولة.',
  unreachableReference: 'إن تكرّر ذلك، أبلغ فريق الهندسة أنه فشل عند {at}.',
  forbiddenTitle: 'لا يمكنك رؤية قائمة العملاء',
  forbiddenDescription:
    'أنت مسجّل الدخول، لكن هذا الحساب غير مصرّح له برؤية العملاء. اطلب من المسؤول صلاحية «رؤية العملاء».',
  forbiddenNoGrantPath:
    'لا يستطيع أحد منح هذه الصلاحية من داخل المنتج بعد — تُضبط الصلاحيات عند تركيب وحدة التحكّم. أبلغ فريق الهندسة.',
  retry: 'إعادة المحاولة',
  createCustomer: 'إضافة عميل',
  errorTitle: 'توقّفت هذه الصفحة عن العمل',
  errorDescription:
    'فشل شيء في هذه الشاشة بطريقة غير متوقّعة. لم يتغيّر أي شيء ممّا كنت تطالعه. أعد المحاولة، وأبلغ فريق الهندسة إن تكرّر ذلك.',
};

/**
 * The create-customer dialog (register T2-1, operator playbook § 1).
 *
 * `workspaceAddress` is never called a slug and never called an id: it is where the customer's
 * staff sign in, which is the only thing about it a human needs to know.
 */
const PLATFORM_CREATE_MESSAGES_EN = {
  title: 'Create customer',
  description:
    'Set up a new customer. They appear as a draft until you approve them, and nothing is charged yet.',
  businessName: 'Business name',
  businessNameHint: 'The name the customer sees everywhere. Use their real business name.',
  businessNameInvalid: 'Enter the business name, up to 200 characters.',
  workspaceAddress: 'Workspace address',
  workspaceAddressHint: 'Where their staff sign in. Lower case letters, numbers and hyphens.',
  workspaceAddressInvalid:
    'Use lower case letters, numbers and hyphens only, up to 63 characters, starting and ending with a letter or number.',
  plan: 'Plan',
  planStarter: 'Starter',
  planBusiness: 'Business',
  region: 'Region',
  regionAsiaSouth1: 'India (Mumbai)',
  adminEmail: 'First administrator’s email',
  adminEmailHint:
    'The person who runs this account. They get the invitation and are the first who can sign in.',
  adminEmailInvalid: 'Enter the email address of the person who will run this account.',
  /**
   * THE TWO CONTACT BOXES, AND BOTH ARE OPTIONAL BY DESIGN.
   *
   * Tenancy accepts a create without them, every customer created before the contact contract has
   * neither, and there is no command anywhere in this repository to add contact details to a
   * customer afterwards. So the hint says plainly that this is the only chance — that is a fact an
   * operator taking a phone order needs before they submit, not after.
   */
  contactPhone: 'Phone number (optional)',
  contactPhoneHint:
    'How you would reach them if their account stopped working. There is no way to add this later.',
  contactPhoneInvalid:
    'Enter a phone number — digits, with spaces, brackets, dots or dashes if you like, and a leading + for a country code. Up to 32 characters.',
  businessAddress: 'Postal address (optional)',
  businessAddressHint:
    'Their business address, as you would write it on an envelope. There is no way to add this later.',
  businessAddressInvalid: 'Shorten the address to 500 characters or fewer.',
  reason: 'Note (optional)',
  reasonHint: 'Kept with the customer record. One sentence, such as a phone order reference.',
  cancel: 'Cancel',
  submit: 'Create',
  submitting: 'Creating…',
  refusedTitle: 'Not permitted',
  refusedDescription:
    'This operator account is not allowed to create customers. Ask a platform administrator for the create-customer permission.',
  rejectedTitle: 'The request was refused',
  rejectedDescription: 'Nothing was created. Correct the details and try again.',
  conflictTitle: 'That name is already taken',
  conflictDescription:
    'Nothing was created. Choose a different workspace address, or check whether this customer already exists.',
  unavailableTitle: 'It is not known whether this customer was created',
  unavailableDescription:
    'Our own systems did not answer, so this may have worked and may not. The details below are locked on purpose: pressing Create again now sends exactly the same request, which cannot create a second customer.',
  unavailableRecheck:
    'If you close this box instead, check the list before creating them again — they may already be there.',
  ownerDetail: 'Our systems said: {detail}',
};

const PLATFORM_CREATE_MESSAGES_AR = {
  title: 'إنشاء عميل',
  description: 'أنشئ عميلاً جديداً. يظهر كمسودة حتى توافق عليه، ولا تُحتسب أي رسوم بعد.',
  businessName: 'اسم النشاط التجاري',
  businessNameHint: 'الاسم الذي يراه العميل في كل مكان. استخدم اسم نشاطه الحقيقي.',
  businessNameInvalid: 'أدخل اسم النشاط التجاري، بحد أقصى 200 حرف.',
  workspaceAddress: 'عنوان مساحة العمل',
  workspaceAddressHint: 'المكان الذي يسجّل فيه موظفوه الدخول. أحرف إنجليزية صغيرة وأرقام وشرطات.',
  workspaceAddressInvalid:
    'استخدم أحرفاً إنجليزية صغيرة وأرقاماً وشرطات فقط، بحد أقصى 63 حرفاً، على أن يبدأ وينتهي بحرف أو رقم.',
  plan: 'الخطة',
  planStarter: 'المبتدئة',
  planBusiness: 'الأعمال',
  region: 'المنطقة',
  regionAsiaSouth1: 'الهند (مومباي)',
  adminEmail: 'البريد الإلكتروني لأول مسؤول',
  adminEmailHint: 'الشخص الذي يدير هذا الحساب. تصله الدعوة وهو أول من يستطيع تسجيل الدخول.',
  adminEmailInvalid: 'أدخل البريد الإلكتروني للشخص الذي سيدير هذا الحساب.',
  contactPhone: 'رقم الهاتف (اختياري)',
  contactPhoneHint: 'الرقم الذي تتواصل به معهم إن توقّف حسابهم. لا توجد طريقة لإضافته لاحقاً.',
  contactPhoneInvalid:
    'أدخل رقم هاتف — أرقاماً، مع مسافات أو أقواس أو نقاط أو شرطات إن أردت، وعلامة + في البداية لرمز الدولة. بحد أقصى 32 حرفاً.',
  businessAddress: 'العنوان البريدي (اختياري)',
  businessAddressHint: 'عنوان نشاطهم التجاري، كما تكتبه على مظروف. لا توجد طريقة لإضافته لاحقاً.',
  businessAddressInvalid: 'اختصر العنوان إلى 500 حرف أو أقل.',
  reason: 'ملاحظة (اختيارية)',
  reasonHint: 'تُحفظ مع سجل العميل. جملة واحدة، مثل رقم طلب هاتفي.',
  cancel: 'إلغاء',
  submit: 'إنشاء',
  submitting: 'جارٍ الإنشاء…',
  refusedTitle: 'غير مصرّح',
  refusedDescription:
    'هذا الحساب التشغيلي غير مصرّح له بإنشاء عملاء. اطلب صلاحية إنشاء العملاء من مسؤول المنصة.',
  rejectedTitle: 'تم رفض الطلب',
  rejectedDescription: 'لم يتم إنشاء أي شيء. صحّح البيانات وحاول مرة أخرى.',
  conflictTitle: 'هذا الاسم مستخدم بالفعل',
  conflictDescription:
    'لم يتم إنشاء أي شيء. اختر عنوان مساحة عمل مختلفاً، أو تحقّق مما إذا كان هذا العميل موجوداً بالفعل.',
  unavailableTitle: 'لا يُعرف ما إذا كان هذا العميل قد أُنشئ',
  unavailableDescription:
    'لم تستجب أنظمتنا، لذلك قد يكون الإنشاء قد تم وقد لا يكون. البيانات أدناه مقفلة عن قصد: الضغط على «إنشاء» الآن يرسل الطلب نفسه تماماً، وهو ما لا يمكن أن يُنشئ عميلاً ثانياً.',
  unavailableRecheck:
    'أمّا إن أغلقت هذه النافذة، فتحقّق من القائمة قبل إنشائه مرة أخرى — فقد يكون موجوداً بالفعل.',
  ownerDetail: 'ردّت أنظمتنا: {detail}',
};

/** The approve action on one row (register T2-1, operator playbook § 1 step 3). */
/**
 * The chrome a member of Veyviz staff sees. Not the product's, and it says so out loud.
 *
 * `title` is the console's own name because the operator has to be able to tell at a glance that they
 * are not in a customer's workspace — that confusion is what produced the owner's report about the logo
 * leading to an access-denied page.
 */
const PLATFORM_SHELL_MESSAGES_EN = {
  title: 'Veyviz operator console',
  homeLabel: 'Operator console home',
  navLabel: 'Operator console',
  navCustomers: 'Customers',
  navStaff: 'Staff',
  signedInAs: 'Signed in as {account}',
  unnamedAccount: 'a staff account with no name recorded',
  signOut: 'Sign out',
};

const PLATFORM_SHELL_MESSAGES_AR = {
  title: 'وحدة تحكّم مشغّلي Veyviz',
  homeLabel: 'الصفحة الرئيسية لوحدة تحكّم المشغّل',
  navLabel: 'وحدة تحكّم المشغّل',
  navCustomers: 'العملاء',
  navStaff: 'فريق العمل',
  signedInAs: 'تم الدخول بحساب {account}',
  unnamedAccount: 'حساب موظّف بدون اسم مسجّل',
  signOut: 'تسجيل الخروج',
};

/**
 * WHAT THIS OPERATOR DID, and it survives a reload. Three keys, and only three.
 *
 * The button label, the in-flight label and the four refusal sentences that used to live here are
 * DELETED: approve is the sixth action of the shared lifecycle dialog now, which supplies all six
 * from `platform.lifecycleAction` and names the missing permission on a refusal rather than saying
 * "not allowed to approve customers" and stopping there. Two catalogs of the same four answers is
 * two places to disagree.
 */
const PLATFORM_APPROVE_MESSAGES_EN = {
  /**
   * WHAT APPROVING ACTUALLY DID, AND WHAT IT DID NOT DO.
   *
   * It does not say the invitation email has been sent, and that omission is deliberate rather than
   * shy. Approving stamps who authorised the customer; the email leaves several steps later, from
   * `dispatch-invitation`, and it can fail there. Claiming it at this moment would be the one thing
   * worse than saying nothing — which is what this screen used to do, and is the owner's "no intimation
   * that the mail to customer has been sent". The invitation line on the customer's own page reports it
   * from the step that actually sends it.
   */
  noticeSubmitting: 'Approving this customer…',
  noticeApproved:
    'You approved this customer. Setting them up has started. Their invitation email is sent as one of the setup steps — open the customer to see whether it has gone.',
  noticeInterrupted:
    'An approval was sent for this customer and this page was reloaded before the answer arrived, so whether it went through is not known. Refresh to see their current state. Approving again is safe: an approval that already happened is not repeated.',
};

const PLATFORM_APPROVE_MESSAGES_AR = {
  noticeSubmitting: 'جارٍ الموافقة على هذا العميل…',
  noticeApproved:
    'لقد وافقت على هذا العميل. بدأ تجهيزه. تُرسل رسالة الدعوة إليه كإحدى خطوات التجهيز — افتح صفحة العميل لمعرفة إن كانت قد أُرسلت.',
  noticeInterrupted:
    'أُرسلت موافقة على هذا العميل ثم أُعيد تحميل هذه الصفحة قبل وصول الرد، لذلك لا يُعرف إن كانت قد اكتملت. حدّث الصفحة لرؤية حالته الحالية. تكرار الموافقة آمن: الموافقة التي تمّت بالفعل لا تُعاد.',
};

/**
 * How a customer's setup is reported (operator playbook § 13).
 *
 * `waitingOperator` is a STATE, not a spinner. A customer parked on something this deployment is
 * missing must say so in words, because the alternative — an endless "setting up" — is the screen
 * lying to the operator about work that is not happening.
 */
const PLATFORM_PROVISIONING_MESSAGES_EN = {
  inFlight: 'Setting up',
  inFlightStep: 'Now doing: {step}',
  inFlightUnnamedStep: 'Setting up. This screen has no name for the step it is on.',
  stepValidateIntent: 'checking the details',
  stepAwaitApproval: 'waiting for your approval',
  stepReservePlacement: 'choosing where to run them',
  stepProvisionIdentity: 'creating their sign-in',
  stepBootstrapIamRoles: 'setting up who is allowed to do what',
  stepDispatchInvitation: 'emailing the first administrator',
  stepProjectCatalog: 'publishing their settings',
  stepVerify: 'checking it all works',
  stepActivate: 'switching them on',
  /**
   * THE OTHER FOUR STEP TABLES. Suspend, reactivate and delete have been driveable for as long as
   * their buttons have existed, and every row of a suspended customer's timeline read "a step this
   * screen has no name for" — on the screen whose whole job is to say what is happening.
   */
  stepSuspendAccess: 'turning off their access',
  stepConfirmSuspension: 'checking they are stopped',
  stepRestoreAccess: 'turning their access back on',
  stepConfirmActivation: 'checking they are running again',
  stepRequestDeletion: 'taking them out of the list of customers we serve',
  /**
   * THE REMOVAL, step by step. Each names what a CUSTOMER would recognise being erased, never the
   * service that owns it: nobody outside this repository has heard of `operations-ledger`.
   *
   * `stepRecordPurgeApproval` and `stepRetentionHold` say what they do and no more. The hold moves a
   * state and starts no clock — there is no retention window anywhere in this product — so a
   * sentence promising to keep records for a period would be a policy nobody stated.
   */
  stepFreezeTenant: 'cutting off their access for good',
  stepRetentionHold: 'holding their records before erasing them',
  stepRecordPurgeApproval: 'recording that the erasing was approved',
  stepPurgeAlerts: 'erasing their alerts',
  stepPurgeAnalytics: 'erasing their dashboards and counts',
  stepPurgeDeviceIdentity: 'erasing their camera credentials',
  stepPurgeForensics: 'erasing their searches',
  stepPurgeIam: 'erasing their sign-ins and passwords',
  stepPurgeLegal: 'erasing their record of accepted terms',
  stepPurgeLpr: 'erasing their number-plate records',
  stepPurgeMobileExperience: 'erasing their phone app data',
  stepPurgeOperationsLedger: 'erasing their activity history',
  stepPurgeRecordings: 'erasing their video recordings',
  stepPurgeReports: 'erasing their reports',
  stepPurgeTopology: 'erasing their sites, cameras and zones',
  stepPurgeWatchlist: 'erasing their watchlist and the faces on it',
  stepConfirmPurge: 'checking everything that can be erased is gone',
  /**
   * HOW LONG, in words. Coarse on purpose: the question is "since Tuesday or since a minute ago",
   * and a seconds count is precision the operator cannot act on. `ageUnknown` is an em dash, never a
   * fabricated "0 minutes" — a zero is a claim that a customer arrived just now.
   */
  ageJustNow: 'just now',
  ageMinutes: '{count, plural, one {# minute} other {# minutes}}',
  ageHours: '{count, plural, one {# hour} other {# hours}}',
  ageDays: '{count, plural, one {# day} other {# days}}',
  ageUnknown: '—',
  /** Beside the amber, never instead of it. Colour is never the only signal on this console. */
  late: 'late',
  waitingApproval: 'Waiting for your approval',
  waitingOperator: 'Waiting (needs operator attention)',
  waitingOperatorDetail: 'Waiting on: {detail}',
  waitingOperatorNoDetail:
    'It did not say what it is waiting on. Nothing was lost; it resumes by itself once the missing setting is deployed.',
  failed: 'Setup failed',
  failedDetail: 'Reason: {detail}',
  done: 'Setup finished',
  progressUnknown: 'Setup progress cannot be read for this customer from here.',
  progressUnreadable:
    'Setup progress could not be read. This is a failed read, not a finished setup.',
  progressReadStopped:
    'Setup progress could not be read several times, so this screen stopped asking. This is a failed read, not a finished setup.',
  retryProgress: 'Check again',
  progressPending:
    'This screen is reading this customer’s setup. Nothing has come back yet, so the status above is all that is known so far.',
  progressNoRecord:
    'This customer has no setup record, so this status on its own is all there is. That happens when a customer was added to the cell directly rather than created here; it does not mean a read failed.',
};

const PLATFORM_PROVISIONING_MESSAGES_AR = {
  inFlight: 'جارٍ التجهيز',
  inFlightStep: 'الخطوة الحالية: {step}',
  inFlightUnnamedStep: 'جارٍ التجهيز. لا تعرف هذه الشاشة اسماً للخطوة الحالية.',
  stepValidateIntent: 'التحقّق من البيانات',
  stepAwaitApproval: 'انتظار موافقتك',
  stepReservePlacement: 'اختيار مكان التشغيل',
  stepProvisionIdentity: 'إنشاء حساب الدخول',
  stepBootstrapIamRoles: 'ضبط الصلاحيات ومن يملك أيّها',
  stepDispatchInvitation: 'إرسال الدعوة إلى أول مسؤول',
  stepProjectCatalog: 'نشر إعداداتهم',
  stepVerify: 'التأكّد من عمل كل شيء',
  stepActivate: 'تشغيل حسابهم',
  stepSuspendAccess: 'إيقاف وصولهم',
  stepConfirmSuspension: 'التأكّد من توقّفهم',
  stepRestoreAccess: 'إعادة تشغيل وصولهم',
  stepConfirmActivation: 'التأكّد من عودتهم للعمل',
  stepRequestDeletion: 'إخراجهم من قائمة العملاء الذين نخدمهم',
  stepFreezeTenant: 'إيقاف وصولهم نهائياً',
  stepRetentionHold: 'الاحتفاظ بسجلاتهم قبل محوها',
  stepRecordPurgeApproval: 'تسجيل الموافقة على المحو',
  stepPurgeAlerts: 'محو تنبيهاتهم',
  stepPurgeAnalytics: 'محو لوحاتهم وإحصاءاتهم',
  stepPurgeDeviceIdentity: 'محو بيانات اعتماد كاميراتهم',
  stepPurgeForensics: 'محو عمليات بحثهم',
  stepPurgeIam: 'محو حسابات دخولهم وكلمات مرورهم',
  stepPurgeLegal: 'محو سجل موافقتهم على الشروط',
  stepPurgeLpr: 'محو سجلات لوحات المركبات لديهم',
  stepPurgeMobileExperience: 'محو بيانات تطبيق الهاتف لديهم',
  stepPurgeOperationsLedger: 'محو سجل نشاطهم',
  stepPurgeRecordings: 'محو تسجيلاتهم المصوّرة',
  stepPurgeReports: 'محو تقاريرهم',
  stepPurgeTopology: 'محو مواقعهم وكاميراتهم ومناطقهم',
  stepPurgeWatchlist: 'محو قائمة المراقبة والوجوه المدرجة فيها',
  stepConfirmPurge: 'التأكّد من محو كل ما يمكن محوه',
  ageJustNow: 'الآن',
  ageMinutes:
    '{count, plural, zero {أقل من دقيقة} one {دقيقة واحدة} two {دقيقتين} few {# دقائق} many {# دقيقة} other {# دقيقة}}',
  ageHours:
    '{count, plural, zero {أقل من ساعة} one {ساعة واحدة} two {ساعتين} few {# ساعات} many {# ساعة} other {# ساعة}}',
  ageDays:
    '{count, plural, zero {أقل من يوم} one {يوم واحد} two {يومين} few {# أيام} many {# يوماً} other {# يوم}}',
  ageUnknown: '—',
  late: 'متأخّر',
  waitingApproval: 'بانتظار موافقتك',
  waitingOperator: 'بالانتظار (يحتاج تدخّل المشغّل)',
  waitingOperatorDetail: 'بانتظار: {detail}',
  waitingOperatorNoDetail:
    'لم يوضّح ما الذي ينتظره. لم يُفقد شيء؛ سيستأنف من تلقاء نفسه فور نشر الإعداد الناقص.',
  failed: 'فشل التجهيز',
  failedDetail: 'السبب: {detail}',
  done: 'اكتمل التجهيز',
  progressUnknown: 'لا يمكن قراءة تقدّم التجهيز لهذا العميل من هنا.',
  progressUnreadable: 'تعذّرت قراءة تقدّم التجهيز. هذا فشل في القراءة وليس تجهيزاً مكتملاً.',
  progressReadStopped:
    'تعذّرت قراءة تقدّم التجهيز عدة مرات، لذلك توقّفت هذه الشاشة عن السؤال. هذا فشل في القراءة وليس تجهيزاً مكتملاً.',
  retryProgress: 'أعد المحاولة',
  progressPending:
    'تجري قراءة تقدّم التجهيز لهذا العميل. لم يصل أي ردّ بعد، لذلك لا يُعرف حتى الآن سوى الحالة أعلاه.',
  progressNoRecord:
    'لا يوجد سجل تجهيز لهذا العميل، لذلك هذه الحالة وحدها هي كل المتاح. يحدث ذلك عندما يُضاف العميل إلى الخلية مباشرة بدل إنشائه من هنا؛ وهذا لا يعني فشل القراءة.',
};

/**
 * One label per lifecycle state in `TENANT_LIFECYCLE_STATES`. A state with no label would render
 * as its machine name, which is the i18n trapdoor this repo has already fallen through once.
 */
const PLATFORM_LIFECYCLE_MESSAGES_EN = {
  DRAFT: 'Created, setup has not started',
  VALIDATING: 'Checking their details',
  PENDING_APPROVAL: 'Waiting for you to approve',
  PROVISIONING: 'Setting up',
  VERIFYING: 'Checking everything works',
  ACTIVE: 'Running normally',
  PROVISIONING_FAILED: 'Setup failed',
  SUSPENDING: 'Stopping them',
  SUSPENDED: 'Stopped — nobody there can sign in',
  REACTIVATING: 'Turning them back on',
  MIGRATING: 'Being moved',
  /**
   * THE REMOVAL CHAIN, AND THESE FOUR STOPPED BEING DECORATIVE WHEN THE DEEP PURGE LANDED.
   *
   * They used to be title-cased enum names over states nothing drove — `Retention hold`, `Purge
   * approved`, `Purging` — so an operator read internal vocabulary about machinery that did not
   * exist. `tenancy.tenant.purge` now walks them for real, one step per owner service, and it can
   * park on any of them for as long as a service is unwired.
   *
   * Each therefore names WHERE IN THE REMOVAL the customer is, in a way that stays true whether or
   * not the erasing has actually reached them — and none of them says "permanently deleted", because
   * payment records and the record of messages we sent survive by the owner's ruling.
   */
  DELETION_REQUESTED: 'Being removed',
  FROZEN: 'Being removed — access already stopped',
  RETENTION_HOLD: 'Being removed — records still being kept',
  PURGE_APPROVED: 'Being removed — erasing approved',
  PURGING: 'Being erased now',
  DELETED: 'Removed',
};

const PLATFORM_LIFECYCLE_MESSAGES_AR = {
  DRAFT: 'أُنشئ، ولم يبدأ التجهيز',
  VALIDATING: 'جارٍ التحقّق من بياناتهم',
  PENDING_APPROVAL: 'بانتظار موافقتك',
  PROVISIONING: 'جارٍ التجهيز',
  VERIFYING: 'جارٍ التأكّد من عمل كل شيء',
  ACTIVE: 'يعمل بشكل طبيعي',
  PROVISIONING_FAILED: 'فشل التجهيز',
  SUSPENDING: 'جارٍ إيقافهم',
  SUSPENDED: 'موقوف — لا يستطيع أحد لديهم تسجيل الدخول',
  REACTIVATING: 'جارٍ إعادة تشغيلهم',
  MIGRATING: 'جارٍ نقلهم',
  DELETION_REQUESTED: 'جارٍ إزالتهم',
  FROZEN: 'جارٍ إزالتهم — أُوقف الوصول بالفعل',
  RETENTION_HOLD: 'جارٍ إزالتهم — ما زالت السجلات محفوظة',
  PURGE_APPROVED: 'جارٍ إزالتهم — تمت الموافقة على المحو',
  PURGING: 'جارٍ المحو الآن',
  DELETED: 'أُزيل',
};

/**
 * The health dot's six words (register T2-1 item b, `components/platform/DESIGN.md` § 1).
 *
 * Each is a SENTENCE about what the operator should do, not a status noun. "Being set up" and
 * "Not known — needs a look" are the pair that matters: the second is the customer whose setup this
 * console cannot read, and playbook § 13.3 is explicit that it "is not a healthy customer, it is an
 * unread one". Calling it "Unknown" alone would let it read as a shrug.
 */
const PLATFORM_HEALTH_MESSAGES_EN = {
  healthy: 'Running normally',
  working: 'Being set up',
  attention: 'Needs you',
  failed: 'Broken',
  stopped: 'Stopped on purpose',
  unknown: 'Not known — needs a look',
};

const PLATFORM_HEALTH_MESSAGES_AR = {
  healthy: 'يعمل بشكل طبيعي',
  working: 'قيد التجهيز',
  attention: 'يحتاج إليك',
  failed: 'متعطّل',
  stopped: 'موقوف عن قصد',
  unknown: 'غير معروف — يحتاج مراجعة',
};

/**
 * Suspend and reactivate (register T2-1 item a, operator playbook § 5).
 *
 * `unavailable` is the sentence this whole lane exists to get right. It states the outcome as
 * UNKNOWN and it must never say "nothing changed": the owner persists before it replies, so that
 * would be a guess — and the retry it invites is the guess that made two customers out of one
 * business the last time this console shipped it.
 */
const PLATFORM_LIFECYCLE_ACTION_MESSAGES_EN = {
  /**
   * APPROVAL, WHICH UNTIL NOW HAD NO CONFIRMATION AT ALL.
   *
   * `approveConsequence` names the address because checking it is the only thing an operator can
   * actually do before the link goes, and the link goes once — the owner refuses to send a second,
   * and there is no resend control anywhere in the product.
   *
   * `approveConsequenceNoAddress` is NOT a vaguer version of the same sentence. It says the screen
   * cannot show the address, which is a fact an operator can act on (open the record, or ask before
   * approving); "the address recorded when this customer was created" alone restates their own
   * question back at them. Every customer created before contact details existed lands here.
   *
   * NO TYPED-NAME CONFIRMATION, deliberately. Approving is the routine path and is reversible in
   * effect — the customer can be suspended one click later — and an exact-name box on an Arabic
   * screen trains an operator to paste without reading, which is the opposite of what a confirmation
   * is for. The dialog, the consequence and the named address are the confirmation.
   */
  approveTitle: 'Approve {name}?',
  approveDescription: 'Approving them starts their setup.',
  approveSubmit: 'Approve',
  approveSubmitting: 'Approving…',
  approveConsequence:
    'This sends the sign-in invitation to {email}. It can only be sent once — there is no resend from here, and nothing you press later un-sends it. Check the address before you approve.',
  approveConsequenceNoAddress:
    'This sends their sign-in invitation to the address recorded when this customer was created. This screen cannot show you that address, so it cannot be checked here before it goes. It can only be sent once — there is no resend.',
  suspendTitle: 'Suspend this customer',
  /**
   * The second sentence is CUT. It named a payment stop that does not exist and cannot be reached
   * from any screen in this console, so it invited an operator to look for a distinction they cannot
   * make.
   */
  suspendDescription: 'Stop this customer for abuse or on request.',
  suspendSubmit: 'Suspend',
  suspendSubmitting: 'Suspending…',
  /** Leads with the PERSON rather than with the minute count. The clock is the second fact. */
  suspendConsequence:
    'Everyone at this customer will be signed out within a minute and will not be able to sign in. Their cameras keep recording; nobody there can watch them. Their camera certificates are not revoked, so turning them back on needs no engineer visit and no footage is deleted.',
  reactivateTitle: 'Switch this customer back on',
  reactivateDescription:
    'Undo a suspension. This is a different record from a payment restart, and both they and an auditor can tell them apart.',
  reactivateSubmit: 'Reactivate',
  reactivateSubmitting: 'Switching on…',
  reactivateConsequence:
    'Their staff can sign in again and their cameras are accepted again. Nothing needs reinstalling.',
  /**
   * Retry, Remove and Accept — the owner's "There is no retry button and no delete button", plus the
   * one action that actually moves the customer who is stuck.
   *
   * THE DELETE COPY PROMISES ONLY WHAT HAPPENS, which is why the button is not called Delete. Nothing in
   * the platform drives the deletion chain past its first state, so the honest sentence is that the
   * customer stops being served and no data is destroyed. It now has to say that for a LIVE customer too,
   * because the action is offered from `ACTIVE` — so the consequence names the cameras and the sign-ins,
   * which the earlier "their setup never finished, so there is nobody to be cut off" wording denied.
   */
  retryTitle: 'Try this setup again',
  retryDescription:
    'This customer’s setup ran out of attempts and stopped. Start it again from where it failed.',
  retrySubmit: 'Try again',
  retrySubmitting: 'Starting again…',
  retryConsequence:
    'Setup starts again at the step that failed; the steps that already succeeded are not repeated. If whatever stopped it has not been fixed, it will stop there again — read the timeline above first.',
  deleteTitle: 'Remove this customer',
  deleteDescription:
    'Mark this customer for removal. Offered for a customer who is running, one who is stopped, one still being checked, and one whose setup failed.',
  deleteSubmit: 'Remove',
  deleteSubmitting: 'Removing…',
  /**
   * REWRITTEN BECAUSE THE OLD SENTENCE IS NOW FALSE. It said "NOTHING IS ERASED — the erasing itself
   * is not built", which was true of every build before the deep purge and is true of no build after
   * it: `tenancy.tenant.purge` walks thirteen owner services for real.
   *
   * What this button does is still only the FIRST step — it marks the customer for removal and
   * nothing is erased by pressing it — so the copy separates the two plainly rather than promising
   * an erasure this click does not perform.
   *
   * It does not say "permanently deleted" anywhere, and it never will: the owner's ruling is that
   * payment records and the record of messages we sent survive a customer's removal. That is the
   * sentence a customer would quote back, so it has to be true the first time.
   */
  deleteConsequence:
    'They stop being served straight away: nobody on their staff can sign in and their cameras are refused. Their workspace address stays taken. This marks them for removal — it does not erase anything by itself. Erasing their sign-ins, cameras and recordings is a separate step that is approved and driven afterwards, and even then their payment records and the record of messages we sent them are kept, because we are required to keep those. There is no undo: nothing brings a removed customer back.',
  purgeTitle: 'Erase this customer’s data',
  purgeDescription:
    'The second step of removing a customer, and the one that erases. Offered only for a customer already marked for removal, and a different member of staff has to do it.',
  purgeSubmit: 'Erase everything',
  purgeSubmitting: 'Erasing…',
  /**
   * IT NAMES WHAT SURVIVES AS WELL AS WHAT GOES, because a sentence that says "everything is deleted"
   * is the sentence a customer quotes back. The owner's ruling is that payment records and the record
   * of messages we sent are kept, and `deleteConsequence` already says so — the two have to agree.
   */
  purgeConsequence:
    'Their sign-ins, cameras, sites, recordings, alerts, number-plate records and reports are erased from every part of the system, and the place their staff sign in is deleted outright — everyone who worked there loses their account at once. Their payment records and the record of messages we sent them are kept, because we are required to keep those. This runs one part of the system at a time and you can watch it on the timeline below. There is no undo and no way to stop it once it starts.',
  acceptVerificationTitle: 'Accept this customer without the final check',
  acceptVerificationDescription:
    'This customer’s last setup step cannot get an answer, so it has been waiting instead of finishing. Accept them on your own word and the setup carries on.',
  acceptVerificationSubmit: 'Accept without the check',
  acceptVerificationSubmitting: 'Accepting…',
  acceptVerificationConsequence:
    'The final check is recorded as passed ON YOUR WORD, with your name and reason against it, and the check itself never ran — the customer’s page says so permanently. Setup then continues to the last step, which still needs their administrator to have a live invitation. Use this when you know why the check cannot answer, not to move a customer along faster.',
  reason: 'Reason',
  reasonHint:
    'One sentence. It is kept with the customer record and an auditor reads it. Required — “somebody did this at some point” is not a record.',
  reasonInvalid: 'Write the reason, up to 1000 characters.',
  confirmLabel: 'Type the customer’s workspace address to confirm',
  // "identity workspace" is an internal name for a Keycloak realm. What an operator can see is that
  // people sign in there.
  confirmHint:
    'They have a live sign-in, so removing them needs their workspace address typed back: {slug}',
  confirmMissing: 'Type the workspace address exactly as shown above.',
  cancel: 'Cancel',
  /**
   * The refusal an operator actually meets, WITH THE MISSING PERMISSION NAMED — one sentence per action.
   *
   * The house rule is that a refusal names the permission in plain words, never "Access Denied". It is
   * named from this side because the gateway does not send it: `PermissionsGuard` throws a fixed
   * `'insufficient permission'` string. Each sentence names the permission the way an operator would ask
   * their administrator for it, and the machine key itself never reaches the browser.
   */
  // "state" is the state machine's word, not the operator's.
  refused: 'This operator account is not allowed to change what a customer can do.',
  refusedApprove:
    'This operator account is not allowed to approve customers. Ask an administrator for the “approve customers” permission.',
  refusedSuspend:
    'This operator account is not allowed to stop or restart a customer’s service. Ask an administrator for the “suspend customers” permission.',
  refusedReactivate:
    'This operator account is not allowed to stop or restart a customer’s service. Ask an administrator for the “suspend customers” permission.',
  refusedRetry:
    'This operator account is not allowed to re-run a customer’s setup. Ask an administrator for the “retry setup operations” permission.',
  refusedDelete:
    'This operator account is not allowed to remove a customer. Ask an administrator for the “delete customers” permission.',
  refusedPurge:
    'This operator account is not allowed to erase a customer’s data. Ask an administrator for the “erase customer data” permission.',
  refusedAcceptVerification:
    'This operator account is not allowed to accept a customer without the final check. Ask an administrator for the “verify customers” permission.',
  rejected: 'This customer cannot be changed this way right now. Nothing changed.',
  conflict: 'This customer has already moved on. Refresh the list.',
  unavailable:
    'It is not known whether this went through. Our own systems did not answer, so it may have worked and may not.',
  /**
   * ONE SENTENCE PER REASON THE CONTROL PLANE CAN GIVE, because four sentences for twelve refusals meant
   * three different next moves shared one line of copy.
   *
   * Each says what happened and what to do next. None of them names a state, a code or a step id: the
   * reason arrives as a machine token and this catalog is where it becomes something a person can act on.
   */
  refusalInvalidRequest:
    'Our own systems would not accept this request. The reason may be too long — shorten it and try again. Nothing changed.',
  refusalTenantNotFound:
    'This customer no longer exists in our own systems. Go back to the list and refresh it.',
  refusalNoOperation:
    'This customer has no setup record, so there is nothing to act on here. A customer added directly to the cell has none.',
  refusalNotRetryable:
    'This setup is not stopped, so there is nothing to start again — it is either already running or already finished. Refresh to see where it got to.',
  refusalNothingToResume:
    'Every step of this setup has already succeeded, so there is nothing left to run again.',
  refusalTransitionNotLegal:
    'Our own systems will not make this change from where this customer currently is. Refresh the page: their state has probably moved since it was read.',
  refusalOperationInFlight:
    'Another change to this customer is already running. Wait for it to finish, then refresh and try again.',
  refusalIdempotencyConflict:
    'This request was already used for a different change. Close this box and open it again to start a fresh one.',
  refusalConfirmationRequired:
    'This customer already has an identity workspace, so removing them needs their workspace address typed back. Type it above and press Remove again.',
  refusalConfirmationMismatch:
    'That is not this customer’s workspace address. Check you are on the right customer — nothing was changed.',
  refusalVerificationNotAcceptable:
    'This customer’s final check is not waiting for you. It is either running now, already finished, or stopped — refresh the page to see which.',
  refusalPurgeSecondPerson:
    'A different member of staff must run the erase step — the person who requested the deletion cannot also erase the data. Ask a colleague to sign in and press this. Nothing was changed.',
  refusalPurgeNoDeletionRequest:
    'Nobody has asked for this customer to be removed, so there is nothing to erase yet. Use Remove first — and it has to be somebody other than whoever erases afterwards.',
  sameRequest:
    'The reason above is locked on purpose: pressing the button again now sends exactly the same request, which cannot happen twice. Refresh the list instead to see where this customer got to.',
  ownerDetail: 'Our systems said: {detail}',
};

const PLATFORM_LIFECYCLE_ACTION_MESSAGES_AR = {
  approveTitle: 'الموافقة على {name}؟',
  approveDescription: 'الموافقة عليهم تبدأ تجهيزهم.',
  approveSubmit: 'موافقة',
  approveSubmitting: 'جارٍ الموافقة…',
  approveConsequence:
    'يُرسل هذا دعوة تسجيل الدخول إلى {email}. ولا يمكن إرسالها إلا مرة واحدة — لا توجد إعادة إرسال من هنا، ولا شيء تضغطه لاحقاً يلغي إرسالها. تحقّق من العنوان قبل الموافقة.',
  approveConsequenceNoAddress:
    'يُرسل هذا دعوة تسجيل الدخول إلى العنوان المسجَّل عند إنشاء هذا العميل. لا تستطيع هذه الشاشة عرض ذلك العنوان، لذلك لا يمكن التحقّق منه هنا قبل الإرسال. ولا يمكن إرسالها إلا مرة واحدة — لا توجد إعادة إرسال.',
  suspendTitle: 'تعليق هذا العميل',
  suspendDescription: 'أوقف هذا العميل بسبب إساءة استخدام أو بناءً على طلبه.',
  suspendSubmit: 'تعليق',
  suspendSubmitting: 'جارٍ التعليق…',
  suspendConsequence:
    'سيُخرَج كل من لدى هذا العميل من حساباتهم خلال دقيقة ولن يتمكّنوا من تسجيل الدخول. وتستمر كاميراتهم في التسجيل، لكن لا يستطيع أحد لديهم مشاهدتها. ولا تُلغى شهادات الكاميرات، لذلك لا تحتاج إعادة التشغيل إلى زيارة فني ولا يُحذف أي تسجيل.',
  reactivateTitle: 'إعادة تشغيل هذا العميل',
  reactivateDescription:
    'تراجع عن التعليق. هذا سجل مختلف عن استئناف الخدمة بعد الدفع، ويستطيع العميل والمدقّق التمييز بينهما.',
  reactivateSubmit: 'إعادة التفعيل',
  reactivateSubmitting: 'جارٍ التشغيل…',
  reactivateConsequence:
    'يستطيع موظفوهم تسجيل الدخول من جديد وتُقبل كاميراتهم مرة أخرى. لا حاجة لإعادة تركيب أي شيء.',
  retryTitle: 'إعادة محاولة التجهيز',
  retryDescription: 'استنفد تجهيز هذا العميل محاولاته وتوقّف. ابدأه من جديد من حيث فشل.',
  retrySubmit: 'إعادة المحاولة',
  retrySubmitting: 'جارٍ إعادة البدء…',
  retryConsequence:
    'يبدأ التجهيز من جديد عند الخطوة التي فشلت؛ ولا تُعاد الخطوات التي نجحت. وإن لم يُعالَج ما أوقفه فسيتوقّف عندها مرة أخرى — اقرأ سجل الخطوات أعلاه أولاً.',
  deleteTitle: 'إزالة هذا العميل',
  deleteDescription:
    'ضع علامة إزالة على هذا العميل. متاح لعميل يعمل، ولعميل موقوف، ولعميل ما زال قيد التحقّق، ولعميل فشل تجهيزه.',
  deleteSubmit: 'إزالة',
  deleteSubmitting: 'جارٍ الإزالة…',
  deleteConsequence:
    'تتوقّف خدمتهم فوراً: لا يستطيع أي من موظفيهم تسجيل الدخول وتُرفض كاميراتهم. ويبقى عنوان مساحة العمل محجوزاً. هذا يضع علامة الإزالة فقط — ولا يمحو شيئاً بحد ذاته. أمّا محو حسابات دخولهم وكاميراتهم وتسجيلاتهم فهو خطوة منفصلة تُعتمد وتُنفَّذ لاحقاً، وحتى عندها تبقى سجلات مدفوعاتهم وسجل الرسائل التي أرسلناها إليهم محفوظة، لأننا مُلزمون بحفظها. ولا يوجد تراجع: لا شيء يُعيد عميلاً أُزيل.',
  purgeTitle: 'محو بيانات هذا العميل',
  purgeDescription:
    'الخطوة الثانية من إزالة العميل، وهي التي تمحو. متاحة فقط لعميل عليه علامة الإزالة، ويجب أن ينفّذها موظف آخر غير الذي طلب الإزالة.',
  purgeSubmit: 'محو كل شيء',
  purgeSubmitting: 'جارٍ المحو…',
  purgeConsequence:
    'تُمحى حسابات دخولهم وكاميراتهم ومواقعهم وتسجيلاتهم وتنبيهاتهم وسجلات لوحات المركبات وتقاريرهم من كل أجزاء النظام، ويُحذف المكان الذي يسجّل موظفوهم الدخول منه نهائياً — فيفقد كل من عمل هناك حسابه في الحال. وتبقى سجلات مدفوعاتهم وسجل الرسائل التي أرسلناها إليهم محفوظة، لأننا مُلزمون بحفظها. يجري هذا جزءاً من النظام تلو الآخر ويمكنك متابعته في سجل الخطوات أدناه. ولا يوجد تراجع ولا وسيلة لإيقافه بعد أن يبدأ.',
  acceptVerificationTitle: 'قبول هذا العميل دون الفحص النهائي',
  acceptVerificationDescription:
    'لا يستطيع الفحص الأخير لتجهيز هذا العميل الحصول على إجابة، فبقي منتظراً بدل أن يكتمل. اقبلهم بناءً على كلمتك ليستمر التجهيز.',
  acceptVerificationSubmit: 'القبول دون الفحص',
  acceptVerificationSubmitting: 'جارٍ القبول…',
  acceptVerificationConsequence:
    'يُسجَّل الفحص النهائي كناجح بناءً على كلمتك، مع اسمك وسببك، والفحص نفسه لم يُجرَ قط — وصفحة العميل تذكر ذلك بشكل دائم. ثم يتابع التجهيز إلى خطوته الأخيرة، التي تحتاج أن يكون لدى مسؤولهم دعوة سارية. استخدم هذا حين تعرف سبب تعذّر الفحص، لا لتسريع عميل.',
  reason: 'السبب',
  reasonHint:
    'جملة واحدة. تُحفظ مع سجل العميل ويقرأها المدقّق. إلزامية — «قام أحدهم بذلك في وقت ما» ليس سجلاً.',
  reasonInvalid: 'اكتب السبب، بحد أقصى 1000 حرف.',
  confirmLabel: 'اكتب عنوان مساحة عمل العميل للتأكيد',
  confirmHint:
    'لديهم حساب دخول فعّال، لذلك تحتاج إزالتهم إلى كتابة عنوان مساحة عملهم من جديد: {slug}',
  confirmMissing: 'اكتب عنوان مساحة العمل تماماً كما هو مبيّن أعلاه.',
  cancel: 'إلغاء',
  refused: 'هذا الحساب التشغيلي غير مصرّح له بتغيير ما يستطيع العميل فعله.',
  refusedApprove:
    'هذا الحساب التشغيلي غير مصرّح له بالموافقة على العملاء. اطلب من المسؤول صلاحية «الموافقة على العملاء».',
  refusedSuspend:
    'هذا الحساب التشغيلي غير مصرّح له بإيقاف خدمة العميل أو إعادة تشغيلها. اطلب من المسؤول صلاحية «تعليق العملاء».',
  refusedReactivate:
    'هذا الحساب التشغيلي غير مصرّح له بإيقاف خدمة العميل أو إعادة تشغيلها. اطلب من المسؤول صلاحية «تعليق العملاء».',
  refusedRetry:
    'هذا الحساب التشغيلي غير مصرّح له بإعادة تشغيل تجهيز العميل. اطلب من المسؤول صلاحية «إعادة محاولة عمليات التجهيز».',
  refusedDelete:
    'هذا الحساب التشغيلي غير مصرّح له بإزالة عميل. اطلب من المسؤول صلاحية «حذف العملاء».',
  refusedPurge:
    'هذا الحساب التشغيلي غير مصرّح له بمحو بيانات عميل. اطلب من المسؤول صلاحية «محو بيانات العملاء».',
  refusedAcceptVerification:
    'هذا الحساب التشغيلي غير مصرّح له بقبول عميل دون الفحص النهائي. اطلب من المسؤول صلاحية «التحقّق من العملاء».',
  rejected: 'لا يمكن تغيير هذا العميل بهذه الطريقة الآن. لم يتغيّر شيء.',
  conflict: 'تغيّرت حالة هذا العميل بالفعل. حدّث القائمة.',
  unavailable:
    'لا يُعرف ما إذا تمّ هذا الإجراء. لم تستجب أنظمتنا، لذلك قد يكون قد تمّ وقد لا يكون.',
  refusalInvalidRequest:
    'لم تقبل أنظمتنا هذا الطلب. قد يكون السبب طويلاً أكثر من اللازم — اختصره وأعد المحاولة. لم يتغيّر شيء.',
  refusalTenantNotFound: 'لم يعد هذا العميل موجوداً في أنظمتنا. ارجع إلى القائمة وحدّثها.',
  refusalNoOperation:
    'لا يوجد سجل تجهيز لهذا العميل، فلا شيء يمكن فعله من هنا. العميل المُضاف مباشرة إلى الخلية ليس له سجل.',
  refusalNotRetryable:
    'هذا التجهيز ليس متوقّفاً، فلا شيء لإعادة بدئه — فهو إمّا قيد التشغيل الآن أو مكتمل بالفعل. حدّث الصفحة لترى إلى أين وصل.',
  refusalNothingToResume: 'نجحت كل خطوات هذا التجهيز بالفعل، فلا شيء متبقٍّ لإعادة تشغيله.',
  refusalTransitionNotLegal:
    'لن تُجري أنظمتنا هذا التغيير من الحالة التي عليها هذا العميل الآن. حدّث الصفحة: من المرجّح أن حالته تغيّرت بعد قراءتها.',
  refusalOperationInFlight:
    'هناك تغيير آخر على هذا العميل قيد التنفيذ. انتظر انتهاءه، ثم حدّث الصفحة وأعد المحاولة.',
  refusalIdempotencyConflict:
    'استُخدم هذا الطلب من قبل لتغيير مختلف. أغلق هذه النافذة ثم افتحها من جديد لبدء طلب جديد.',
  refusalConfirmationRequired:
    'لهذا العميل مساحة هوية بالفعل، لذلك تحتاج إزالته إلى كتابة عنوان مساحة عمله من جديد. اكتبه أعلاه واضغط «إزالة» مرة أخرى.',
  refusalConfirmationMismatch:
    'هذا ليس عنوان مساحة عمل هذا العميل. تحقّق من أنك على العميل الصحيح — لم يتغيّر شيء.',
  refusalVerificationNotAcceptable:
    'الفحص النهائي لهذا العميل لا ينتظرك. فهو إمّا قيد التشغيل الآن، أو مكتمل بالفعل، أو متوقّف — حدّث الصفحة لترى أيّها.',
  refusalPurgeSecondPerson:
    'يجب أن ينفّذ خطوة المحو موظف آخر — فمن طلب الإزالة لا يمكنه أيضاً محو البيانات. اطلب من زميل تسجيل الدخول والضغط هنا. لم يتغيّر شيء.',
  refusalPurgeNoDeletionRequest:
    'لم يطلب أحد إزالة هذا العميل، فلا شيء لمحوه بعد. استخدم «إزالة» أولاً — ويجب أن ينفّذها شخص غير الذي سيمحو لاحقاً.',
  sameRequest:
    'السبب أعلاه مقفل عن قصد: الضغط على الزر الآن يرسل الطلب نفسه تماماً، وهو ما لا يمكن أن يحدث مرتين. حدّث القائمة بدلاً من ذلك لترى إلى أين وصل هذا العميل.',
  ownerDetail: 'ردّت أنظمتنا: {detail}',
};

/**
 * The tenant detail screen — "why is this customer stuck" (register T2-1 item c, playbook § 13).
 *
 * Every `next*` key answers "and what do I do about it", because a diagnosis an operator cannot act
 * on is a status message with extra words. `nextWaitingOperator` carries playbook § 13.2 verbatim
 * in substance: fix the named thing and it resumes itself — no database surgery, ever.
 */
const PLATFORM_DETAIL_MESSAGES_EN = {
  backToList: 'All customers',
  titleFallback: 'Customer',
  description: 'One customer, and what their setup is doing.',
  loading: 'Reading this customer…',
  whyTitle: 'What has happened',
  // "Actions" verbatim, because the operator playbook's own script reads
  // "Tenants -> customer -> Actions -> Suspend" and the acceptance test is that the words on the
  // screen are the words in the script. It is also the word the list's own column already uses.
  actionsTitle: 'Actions',
  /**
   * THE SECTION THE OWNER ASKED FOR, IN HIS OWN WORDS: "ensure the customer detail are shown when
   * clicked on the customer name including the phone number and address."
   *
   * `notRecorded` is grey and is never a blank cell and never an em dash. Absence here is a FACT AN
   * OPERATOR ACTS ON — there is nobody to phone — and a blank looks like a rendering fault while a
   * dash looks like a value that did not fit.
   *
   * These three fields, and `adminEmail`, appear on THIS SCREEN AND NOWHERE ELSE. Not in the list (a
   * list is read over somebody's shoulder), not in the copy-for-engineering paste, not in any
   * catalog or discovery surface. `platformTenantRowSchema` makes the list half a compile error.
   */
  contactTitle: 'Contact',
  contactAdminEmail: 'Administrator email',
  contactPhone: 'Phone',
  contactAddress: 'Postal address',
  notRecorded: 'Not recorded',
  contactNote:
    'Only the details recorded when this customer was created are shown here. There is no way to change them from this console.',
  workspaceUrl: 'Sign-in address',
  planCode: 'Plan code',
  planCodeNote:
    'The plan they were created on. This console has no plan catalogue to name it from.',
  dataRegion: 'Data region',
  hostedIn: 'Hosted in',
  isolation: 'Isolation',
  identityShow: 'Who they are, in detail',
  /**
   * THE ONE PLACE ON THIS CONSOLE WHERE A MACHINE TOKEN MAY BE THE PRIMARY TEXT, because quoting it
   * is its entire purpose. Collapsed, so it is never what an operator reads first.
   */
  technicalTitle: 'Technical details',
  technicalNote: 'Nothing here means anything to a customer. It is what engineering asks for.',
  internalId: 'Customer id',
  operationIdLabel: 'Operation id',
  operationTypeLabel: 'Operation',
  failureCodeLabel: 'Failure code',
  copyForEngineering: 'Copy details for engineering',
  copyForEngineeringDone: 'Copied',
  copyForEngineeringFailed:
    'This browser would not let the page copy. Select the text and copy it.',
  /**
   * FIVE SENTENCES WHERE THERE WAS ONE, because there were five different next moves behind it.
   *
   * The sentence these replace was "There is nothing to do from here for a customer in this state." —
   * true, and useless. It named no cause, so an operator could not tell a customer who is mid-setup from
   * one on the deletion chain from one this build has no name for, and all three were told the same
   * thing. Each of these names what is true and what to do about it.
   */
  noActionUnderway:
    'Their setup is still running, so there is nothing to press. Read what is happening above: if it is waiting on something, that is the thing to fix, and the setup carries on by itself once it is.',
  noActionMoving:
    'A change you or someone else asked for is still going through. It finishes on its own; refresh in a minute. If it has not moved by then, it is stuck — copy this page to engineering.',
  /**
   * REWRITTEN FOR THE DEEP PURGE. This used to say "Deletion is driven by the platform team, not
   * from this screen", which was true while the thirteen purge commands had no handler anywhere and
   * became false the day `tenancy.tenant.purge` landed. The erasing is now real machinery with its
   * own steps and its own second approval — it is simply not started from this console, which is a
   * different sentence and the one that stays true.
   */
  noActionDeleting:
    'This customer is on the way to being removed, and there is no button here that brings them back. The erasing itself is approved and started separately, and it needs a second operator — not this screen.',
  noActionDeleted: 'This customer has been removed. Nothing can be done to them from here.',
  /**
   * THE STANDING SENTENCE UNDER A REMOVED CUSTOMER, and it is deliberately not "permanently
   * deleted". The owner's ruling stands: payment records and the record of messages we sent survive
   * a customer's removal, and no lane may write copy that will be false once the purge has run.
   * This is the sentence a customer would quote back, so it has to be true the first time.
   */
  deletionSurvivors:
    'Removed. Their sign-ins, cameras and recordings are gone. Their payment records and the record of messages we sent them are kept — we are required to keep those, and this console cannot delete them.',
  noActionUnrecognised:
    'This customer is in a state this screen has no name for, so it is not offering any action rather than guessing at one. Copy this page and send it to engineering.',
  /**
   * A PARKED SETUP IS NOT ONE THAT IS RUNNING, and telling an operator otherwise is the sentence that
   * left the only live customer on this cell looking like they were making progress.
   *
   * `noActionUnderway` says "the setup carries on by itself once it is fixed" — true of a step that is
   * working, false of one that has been waiting since the day the customer was created and will wait for
   * ever. This one names the wait, names what clears it, and does not promise it will clear itself.
   */
  noActionParked:
    'Their setup has STOPPED AND IS WAITING, not still running — it re-checks every half minute and will keep waiting until the thing named above is changed. It uses up no attempts, so nothing is being lost, but nothing will move on its own either. Fix what it is waiting on, or ask engineering: this step needs a platform change, not a button here.',
  refreshing: 'Reading again…',
  goneTitle: 'No such customer',
  goneDescription:
    'This address does not name a customer on this cell. Check the link, or go back to the list.',
  unreachableTitle: 'This customer could not be read',
  unreachableDescription:
    'Our own systems did not answer, so nothing about this customer can be shown. This is a failure to read, not a customer who is missing.',
  setupLoading: 'Reading their setup record…',
  setupForbidden:
    'This operator account is not allowed to read setup records, so this customer’s progress cannot be shown here.',
  setupUnreadable:
    'Their setup record could not be read. The status above therefore does not say whether their setup is moving or waiting on something — treat it as a customer to ask about, not a healthy one.',
  setupUnreadableNext:
    'The customer read fine, so this is the setup record alone: either our own systems did not answer, or it answered with something this screen could not make sense of. Try again — if it keeps failing, the customer is not necessarily in trouble but nobody can see whether they are, so send this page to engineering.',
  setupNone:
    'This customer has no setup record. Their status above is all there is, and nothing is running for them right now.',
  /**
   * "no intimation that the mail to customer has been sent" — the owner's second console complaint,
   * answered from the step that sends it rather than at the moment of approval.
   *
   * NO ADDRESS IS NAMED, and that is a gap rather than a choice. `TenancyTenantRecord` carries no
   * administrator email — it is a create input only — so the console genuinely does not know the address
   * for any customer. Naming it needs `adminEmail` on the tenant read; a browser-side cache of what this
   * tab happened to type would name it for one customer in one tab and not for the same customer
   * tomorrow, which reads as data loss rather than as a missing field.
   *
   * `invitationAlreadyAccepted` is separate from `invitationSent` because NOTHING WAS MAILED on that
   * branch. An operator told "sent" would go hunting for an email that was never dispatched.
   */
  /**
   * `invitationSentTo` NAMES THE ADDRESS, which this screen could not do until the contact contract
   * put `adminEmail` on the tenant read. The unnamed version stays and is not a fallback for a bug:
   * a customer imported onto the cell rather than created here legitimately has no recorded address,
   * and so does every customer created before that contract merged. Naming a blank would be worse
   * than not naming.
   */
  invitationSentTo:
    'Their invitation email has been sent to {email}. If they say it has not arrived, check their spam folder first — it can only be sent once, so there is no resend from here.',
  invitationSent:
    'Their invitation email has been sent, to the address recorded when this customer was created. If they say it has not arrived, check their spam folder first — it can only be sent once, so there is no resend from here.',
  invitationAlreadyAccepted:
    'No invitation email was sent, because their administrator had already set a password. That is the expected outcome for a customer being set up a second time, not a fault.',
  invitationSending:
    'Their invitation email is being sent now. This line changes once it has gone, or says so if it fails.',
  invitationFailed:
    'Their invitation email did NOT go out. Nobody at this customer can sign in until it does, and it is not retried from this screen — read the reason above and send this page to engineering.',
  invitationNotYet:
    'No invitation email yet. It goes out during setup, a few steps in, and this line reports it when it does.',
  /**
   * `{work}` IS WHAT STOPS THIS SCREEN CALLING EVERYTHING A SETUP.
   *
   * These five sentences rendered over `tenant.suspend`, `tenant.reactivate`, `tenant.delete` and
   * now `tenant.purge` alike, so an operator watching a removal stall read "Setup failed at turning
   * off their access". `operationType` was parsed by the schema and read by no screen at all.
   *
   * A noun in one sentence rather than five sentences per operation type: five diagnoses times five
   * types is twenty-five strings per locale, and the sentence shape is genuinely the same in each.
   */
  workCreate: 'their setup',
  workSuspend: 'stopping them',
  workReactivate: 'turning them back on',
  workDelete: 'removing them',
  workPurge: 'erasing their records',
  workUnknown: 'this change',
  whyInFlight: '{work}: {step}. Started {since}.',
  whyWaitingApproval: 'Waiting for your approval since {since}.',
  whyWaitingOperator: 'Stopped at {step} since {since}, waiting for someone to act.',
  whyFailed: '{work} failed at {step}, {at}.',
  whyDone: '{work} finished {at}.',
  whyUnknownState: 'This change is in a state this screen has no name for.',
  waitingOn: 'Waiting on: {detail}',
  waitingOnUnstated:
    'It did not say what it is waiting on. Nothing has been lost; the record is intact.',
  // Deliberately labelled as a reference to quote, NOT as the sentence. The value is a machine
  // token, and a token presented as an explanation is the leak `SETUP_REASON_MESSAGE_KEYS` closes;
  // presented as something to read out to the platform team, it is the useful half of the same
  // string. The explanation itself is above this line, in words.
  failureCode: 'Quote this reference when you ask for help: {code}',
  retryScheduled: 'It will try again by itself at {at}.',
  retryExhausted: 'It will not try again by itself.',
  nextUnreadable:
    'Next: ask the platform team to read this customer’s setup record. Do not create them again.',
  nextInFlight: 'Next: nothing. Come back in a few minutes.',
  nextWaitingApproval: 'Next: approve them, below.',
  nextWaitingOperator:
    'Next: fix the thing named above and it resumes by itself. Never edit the database.',
  nextFailed:
    'Next: fix the reason above, then ask the platform team to restart this setup. Do not create this customer a second time — they already exist.',
  nextDone: 'Next: nothing. This customer is set up.',
  nextUnknownState:
    'Next: ask the platform team. This screen is older than the systems it is reading, so it will not guess.',
  timelineEmpty: 'No steps have been recorded yet.',
  /**
   * ELAPSED, NOT TWO CLOCK TIMES. `started 14:02, finished 14:05` hands an operator two timestamps
   * and asks them to subtract. What they want to know is whether a step took three minutes or three
   * days.
   */
  timelineTook: 'started {started} · took {duration}',
  timelineSoFar: 'started {started} · {duration} so far',
  timelineStartUnknown: 'when it started was not recorded',
  /** Shown on the failed or parked step, never on a healthy one, where it would read as a fault. */
  attemptsMade: 'Attempt {count}',
  timeNotRecorded: 'time not recorded',
  unnamedStep: 'a step this screen has no name for',
  stepStateRunning: 'running',
  stepStateSucceeded: 'done',
  stepStateFailed: 'failed',
  stepStateUnknown: 'in a state this screen has no name for',
  unnamedReason: 'a reason this screen has no name for',
  /**
   * A step's `detailSafe` rendered as an unlabelled fragment, and the sentences it maps to are
   * written as narration — "their place on this cell was reserved", "the mail service has not been
   * set up". Nothing on the row said whether that was a success note or the cause of a stall.
   */
  stepReasonWhy: 'Why: {detail}',
  stepReasonResult: 'Result: {detail}',

  // Every reason our own systems can record, as a sentence. See `SETUP_REASON_MESSAGE_KEYS`:
  // the raw values are machine tokens and none of them may reach a person.
  reasonIntentValid: 'their details were checked and are usable',
  reasonSlugNotDnsSafe: 'their workspace address cannot be used as a web address',
  reasonDisplayNameEmpty: 'they were created without a business name',
  reasonPlanIdNotAToken: 'the plan they were created on is not a plan this cell stocks',
  reasonInvalidIntent: 'the details they were created with cannot be used',
  reasonApproved: 'an operator approved them',
  reasonOperatorApprovalRequired: 'an operator has not approved them yet',
  reasonPlacementReserved: 'their place on this cell was reserved',
  reasonPlacementCellNotConfigured:
    'this deployment was never told which cell to put customers on. A platform-team setting, fixed by a deploy — nothing an operator can type here will move it.',
  reasonPlacementCellNotValid:
    'this deployment names a cell, and the name it gives is not one. The setting exists and its value is wrong.',
  reasonPlacementCellDiverged:
    'this customer already names a different cell than this deployment does. Do not guess which is right; ask the platform team.',
  reasonRealmClientsRolesConverged: 'their sign-in workspace, applications and roles were set up',
  reasonIamRolesBootstrapped: 'the roles their administrator will need were created',
  reasonIdentityProvisionerNotWired:
    'this deployment has nothing wired up to create sign-in workspaces. A platform-team setting.',
  reasonEntitlementReadCapabilityMissing:
    'the setup reached the roles step without permission to read what this customer is entitled to. A build fault, not a setting.',
  reasonModuleSetMigrationPending:
    'the list of features this customer bought has not been written onto their record yet. Nothing to fix — it is written automatically, and this step waits for it.',
  reasonModuleSetNotComposed:
    'their roles were not set up yet, because the list of features they bought had not been written down at the moment this looked. It tries again by itself.',
  reasonIdentityEntitlementUnconfigured:
    'nothing on this deployment can say what this customer’s plan entitles them to. A platform-team setting, fixed by a deploy.',
  reasonIamEntitlementReaderNotConfigured:
    'the sign-in service has no way to read entitlements on this deployment. A platform-team setting.',
  reasonIamEntitlementPlanCatalogueNotConfigured:
    'this deployment’s list of plans cannot serve the plan this customer is on. A platform-team setting.',
  reasonIamUnreachable: 'the sign-in service could not be reached, so nothing was set up yet',
  reasonIamRejectedRequest: 'the sign-in service read the request and refused it',
  reasonIamCommandNotServed:
    'the sign-in service on this deployment does not answer the request this step makes. The two sides are different versions; it clears with a deploy, never with a retry.',
  reasonIamConvergeIncomplete:
    'the sign-in service started setting their workspace up and did not finish. It tries again by itself.',
  reasonIamConvergeMalformed:
    'the sign-in service answered something this build cannot read. That is a wiring or version fault rather than a busy service.',
  reasonIamConvergeRealmMismatch:
    'a sign-in workspace was set up, and it is not the one this customer asked for. Stop and ask the platform team.',
  reasonIamTokenUnavailable:
    'this deployment could not read its own credential for the sign-in service, so nothing was sent. A broken secret mount on our side, not an outage on theirs.',
  reasonIamRoleForeign:
    'their sign-in workspace already holds roles this setup did not create — usually a workspace name reused from an earlier customer. Setup stopped rather than overwrite them. Use a different workspace name, or have the platform team clear the old one first.',
  reasonInvitationDispatched:
    'their administrator’s invitation was accepted for sending. Nothing here proves it arrived.',
  reasonInvitationAlreadyAccepted:
    'their administrator has already set a password, so there was nothing to invite them to',
  reasonInvitationSendIncomplete:
    'the invitation did not finish sending. It tries again by itself.',
  reasonInvitationResendLimit:
    'as many invitation links as may be live at once already are. It clears when the outstanding ones expire — hours, not minutes.',
  reasonInvitationReplyMalformed:
    'the sign-in service answered something this build cannot read as an invitation reply',
  reasonInvitationRequestInvalid:
    'the sign-in service refused an invitation this deployment built. The fault is on our side; it will not clear by itself.',
  reasonInvitationRefused:
    'the sign-in service refused to invite their administrator over the state of that account. An operator has to decide; the account detail is in the platform team’s log, not here.',
  reasonInvitationSmtpNotConfigured:
    'their sign-in workspace has no mail settings, so nothing could be sent from it. A platform-team setting.',
  reasonAdminEmailAbsent:
    'this customer carries no administrator address, so there is nobody to invite. No retry invents one.',
  reasonInvitationReadDegraded:
    'the sign-in service could not be read, so whether the invitation stands is unknown. It is not a verdict.',
  reasonInvitationNotConfirmed:
    'the invitation is neither waiting nor accepted — it expired, was withdrawn, or is not there',
  reasonCatalogPublishedUnobserved:
    'their settings were published, and nothing has confirmed applying them yet',
  reasonCatalogPublishedObserved: 'their settings were published and every service confirmed them',
  reasonCatalogAcksIncomplete:
    'not every service has confirmed this customer’s settings yet. It tries again by itself.',
  reasonCatalogComponentReportedFailure:
    'a service reported that it could not apply this customer’s settings',
  reasonCatalogProjectionIncoherent:
    'the settings built for this customer do not hold together, so they were not published',
  reasonCatalogPublisherNotWired:
    'this deployment has nothing wired up to publish customer settings. A platform-team setting.',
  reasonCatalogPublishContended:
    'something else was writing this customer’s settings at the same moment. It tries again by itself.',
  reasonVerificationPassed:
    'their sign-in workspace was checked and answered as itself. This is the only result here that means the check actually passed.',
  reasonVerificationProbeRefused:
    'the check ran, and the service that has to serve their sign-in workspace turned it away. That is a real failure rather than a missing check.',
  reasonVerificationControlServed:
    'the check disproved itself: a workspace that does not exist was answered as well, so this service answers anything and the half that passed proves nothing. Treat the result as untrustworthy, not as a verdict on this customer.',
  reasonVerificationSurfaceUnreachable:
    'the check asked and got no answer, so nothing was proved and nothing was disproved. Not a pass and not a failure; it asks again by itself.',
  reasonVerificationNotConfigured:
    'this deployment has nothing wired up to run the check, so none was attempted. Nobody looked — that is not the same as looking and finding a fault. A platform-team setting.',
  reasonVerificationNoProbes:
    'the check was set up with nothing to look at, so it is recorded as unchecked rather than as passed. Nothing was proved either way. A platform-team setting.',
  reasonVerificationAcceptedByOperator:
    'nobody could run the check, so a named member of the platform team accepted this customer without one. Their name and their reason are on the record beside this line. It does NOT mean the check passed — it means somebody decided to proceed without it.',
  reasonVerificationFailed:
    'the check ran and would not agree that this customer is set up, so they were not switched on. It tries again by itself; the line above says which half disagreed.',
  reasonVerificationCouldNotCheck:
    'nobody could tell whether this customer is set up — the check neither passed nor failed. It waits and asks again by itself, and nothing here says anything is wrong with them.',
  reasonActivated: 'they were switched on',
  reasonSuspensionCatalogRepublished: 'their settings were published again with them marked paused',
  reasonSuspensionConfirmed: 'the published settings were read back and agree that they are paused',
  reasonReactivationCatalogRepublished:
    'their settings were published again with them marked active',
  reasonReactivationConfirmed:
    'the published settings were read back and agree that they are active again',
  reasonDeletionRequested:
    'their removal was requested, so they were taken out of the list of customers this platform serves. Nothing of theirs has been erased by that on its own — erasing is a separate, separately approved step.',
  /**
   * THE REMOVAL CHAIN'S OWN REASONS. Every one of these is reachable today: the deep purge walks
   * thirteen owner services, every one of which now serves a handler, so the codes that stay
   * reachable on any cell are the configuration ones — `reasonPurgeTargetNotConfigured` and its
   * delegated twin `reasonPurgeDelegateNotConfigured`.
   *
   * Both of those say the same true thing in different words: the erasing STOPPED and nothing of
   * that service's was removed. Neither may read as a completion. A purge that stops has removed
   * everything before its stopping point and nothing after it, and the timeline above shows which.
   */
  reasonTenantFrozen:
    'their access was cut off for good. This is the removal starting, not a pause — nothing brings them back from here.',
  reasonRetentionHoldEntered:
    'their records are being held before erasing. Nothing has been erased yet, and nothing is on a timer: the hold ends when a second operator approves the erasing.',
  reasonPurgeApproved: 'a second operator approved erasing their records',
  reasonOwnerPurgedRowsRemoved: 'their records here were erased',
  reasonOwnerPurgedNothingLeft:
    'there was nothing left here to erase. That is the expected answer when this step has already run once.',
  reasonOwnerPurgeUnserved:
    'this part of the product cannot erase a customer’s records yet — that piece is not built. NOTHING HERE WAS ERASED, and the removal stops at this step until it is. A platform change, not something an operator can press.',
  reasonOwnerPurgeRefused:
    'this part of the product refused to erase their records and said why in its own log. Nothing here was erased.',
  reasonOwnerPurgeDelegateRefused:
    'this part of the product erased what it holds, then could not finish the part it erases on another piece of the product’s behalf — so the step is not done and it counts as not done. The refusal is in the platform team’s log, and it is NOT about the records this step is named after.',
  reasonPurgeDelegateNotConfigured:
    'this deployment never gave one of the pieces involved the settings it needs, so the erasing stopped there. It uses up no attempts and resumes by itself once the setting is deployed.',
  reasonOwnerPurgeUnreachable:
    'this part of the product could not be reached, so nothing here was erased. It tries again by itself.',
  reasonPurgePortNotWired:
    'this deployment has no way to ask the rest of the product to erase anything, so nothing was erased anywhere. A platform-team setting, fixed by a deploy.',
  reasonPurgeTargetNotConfigured:
    'this deployment was never told where to find the part of the product that holds these records, so nothing here was erased. It uses up no attempts and resumes by itself once the setting is deployed.',
  reasonPurgeCompleted:
    'every part of the product that can erase this customer has done so. Their payment records and the record of messages we sent them are kept, because we are required to keep those.',
  reasonCatalogReadbackDisagreed:
    'this customer moved, and the settings read back afterwards do not agree that they did. It tries again by itself.',
  reasonUnknownOperationType:
    'this record asks for work this build does not know how to do. It clears with a deploy.',
  reasonTenantRowAbsent:
    'the customer this record belongs to is not there. Do not create them again; ask the platform team.',
  reasonLifecycleStateDiverged:
    'this customer moved to a state this piece of work did not expect, so the work stopped rather than acting on a stale reading',
  reasonDetailWithheldUnsafe:
    'our own systems withheld the reason because it could not prove the text was safe to show. Nothing was lost; the platform team’s log has it.',
  reasonStepNotImplemented: 'this build does not carry the step the setup reached',
  reasonUnexpectedStepError:
    'a step failed in a way nothing anticipated. The platform team’s log is the only place with more.',
  reasonAttemptsExhausted:
    'it tried as many times as it is allowed to and stopped. It will not start again by itself.',
  reasonClaimLost:
    'another worker took this piece of work over mid-run. Nothing was lost, and nothing is duplicated.',
  reasonUpstreamUnavailable: 'a service this step needs could not be reached',
  reasonUpstreamRejected:
    'a service this step needs answered and refused. Retrying gives the same answer; the request has to change.',
};

const PLATFORM_DETAIL_MESSAGES_AR = {
  backToList: 'كل العملاء',
  titleFallback: 'العميل',
  description: 'عميل واحد، وما الذي يجري في تجهيزه.',
  loading: 'جارٍ قراءة بيانات هذا العميل…',
  whyTitle: 'ما الذي حدث',
  actionsTitle: 'الإجراءات',
  contactTitle: 'بيانات التواصل',
  contactAdminEmail: 'البريد الإلكتروني للمسؤول',
  contactPhone: 'الهاتف',
  contactAddress: 'العنوان البريدي',
  notRecorded: 'غير مسجَّل',
  contactNote:
    'لا تُعرض هنا سوى البيانات المسجَّلة عند إنشاء هذا العميل. ولا توجد طريقة لتغييرها من وحدة التحكّم هذه.',
  workspaceUrl: 'عنوان تسجيل الدخول',
  planCode: 'رمز الخطة',
  planCodeNote: 'الخطة التي أُنشئوا عليها. لا تملك وحدة التحكّم هذه دليل خطط لتسميتها منه.',
  dataRegion: 'منطقة البيانات',
  hostedIn: 'مكان التشغيل',
  isolation: 'العزل',
  identityShow: 'من هم، بالتفصيل',
  technicalTitle: 'تفاصيل تقنية',
  technicalNote: 'لا يعني أي مما هنا شيئاً للعميل. هذا ما يطلبه فريق الهندسة.',
  internalId: 'معرّف العميل',
  operationIdLabel: 'معرّف العملية',
  operationTypeLabel: 'العملية',
  failureCodeLabel: 'رمز الفشل',
  copyForEngineering: 'نسخ التفاصيل للهندسة',
  copyForEngineeringDone: 'تم النسخ',
  copyForEngineeringFailed: 'لم يسمح هذا المتصفّح للصفحة بالنسخ. حدّد النص وانسخه بنفسك.',
  noActionUnderway:
    'ما زال تجهيزهم قيد التنفيذ، لذلك لا يوجد ما تضغطه. اقرأ ما يجري أعلاه: إن كان بانتظار شيء فذلك هو ما يجب معالجته، ويتابع التجهيز بنفسه بعد ذلك.',
  noActionMoving:
    'هناك تغيير طلبته أنت أو غيرك وما زال قيد التنفيذ. سينتهي وحده؛ حدّث الصفحة بعد دقيقة. وإن لم يتحرّك حينها فهو متوقّف — انسخ هذه الصفحة وأرسلها للهندسة.',
  noActionDeleting:
    'هذا العميل في مسار الإزالة، ولا يوجد زر هنا يعيده. أمّا المحو نفسه فيُعتمد ويبدأ بشكل منفصل ويحتاج مشغّلاً ثانياً — لا من هذه الشاشة.',
  noActionDeleted: 'أُزيل هذا العميل. لا يمكن اتخاذ أي إجراء بشأنه من هنا.',
  deletionSurvivors:
    'أُزيل. اختفت حسابات دخولهم وكاميراتهم وتسجيلاتهم. أمّا سجلات مدفوعاتهم وسجل الرسائل التي أرسلناها إليهم فمحفوظة — نحن مُلزمون بحفظها، ولا تستطيع وحدة التحكّم هذه حذفها.',
  noActionUnrecognised:
    'هذا العميل في حالة لا تعرف هذه الشاشة اسماً لها، لذلك لا تعرض أي إجراء بدل التخمين. انسخ هذه الصفحة وأرسلها للهندسة.',
  noActionParked:
    'توقّف تجهيزهم وهو في الانتظار، وليس قيد التنفيذ — يعيد الفحص كل نصف دقيقة وسيبقى منتظراً حتى يُغيَّر ما ذُكر أعلاه. لا يستهلك أي محاولات، لذلك لا يُفقد شيء، لكنه لن يتحرّك من تلقاء نفسه أيضاً. عالِج ما ينتظره أو اسأل الهندسة: هذه الخطوة تحتاج تغييراً في المنصّة وليس زراً هنا.',
  refreshing: 'جارٍ القراءة من جديد…',
  goneTitle: 'لا يوجد عميل بهذا العنوان',
  goneDescription: 'هذا العنوان لا يشير إلى عميل في هذه الخلية. تحقّق من الرابط أو ارجع للقائمة.',
  unreachableTitle: 'تعذّرت قراءة بيانات هذا العميل',
  unreachableDescription:
    'لم تستجب أنظمتنا، لذلك لا يمكن عرض أي شيء عن هذا العميل. هذا فشل في القراءة وليس عميلاً مفقوداً.',
  setupLoading: 'جارٍ قراءة سجل التجهيز…',
  setupForbidden:
    'هذا الحساب التشغيلي غير مصرّح له بقراءة سجلات التجهيز، لذلك لا يمكن عرض تقدّم هذا العميل هنا.',
  setupUnreadable:
    'تعذّرت قراءة سجل التجهيز الخاص بهم. لذلك لا تكفي الحالة أعلاه لمعرفة ما إذا كان التجهيز يتقدّم أم ينتظر شيئاً — تعامل معه كعميل يستحق السؤال عنه، لا كعميل سليم.',
  setupUnreadableNext:
    'قراءة بيانات العميل نجحت، فالمشكلة في سجل التجهيز وحده: إمّا أن أنظمتنا لم تستجب، أو أنها ردّت بشيء لم تفهمه هذه الشاشة. أعد المحاولة — وإن استمر الفشل فالعميل ليس بالضرورة في مشكلة، لكن لا أحد يستطيع رؤية ما إذا كان كذلك، فأرسل هذه الصفحة للهندسة.',
  setupNone:
    'لا يوجد سجل تجهيز لهذا العميل. الحالة أعلاه هي كل المتاح، ولا يجري تنفيذ أي شيء لهم الآن.',
  invitationSentTo:
    'أُرسلت رسالة الدعوة إليهم إلى {email}. إن قالوا إنها لم تصل فتحقّق من مجلد البريد المزعج أولاً — لا يمكن إرسالها إلا مرة واحدة، ولا توجد إعادة إرسال من هنا.',
  invitationSent:
    'أُرسلت رسالة الدعوة إليهم، إلى العنوان المسجّل عند إنشاء هذا العميل. إن قالوا إنها لم تصل فتحقّق من مجلد البريد المزعج أولاً — لا يمكن إرسالها إلا مرة واحدة، ولا توجد إعادة إرسال من هنا.',
  invitationAlreadyAccepted:
    'لم تُرسل رسالة دعوة، لأن المسؤول عندهم كان قد عيّن كلمة مرور بالفعل. هذه هي النتيجة المتوقّعة لعميل يُجهَّز مرة ثانية، وليست خللاً.',
  invitationSending:
    'جارٍ إرسال رسالة الدعوة إليهم الآن. يتغيّر هذا السطر بعد إرسالها، أو يخبرك إن فشلت.',
  invitationFailed:
    'لم تُرسل رسالة الدعوة إليهم. لا يستطيع أي أحد عند هذا العميل تسجيل الدخول حتى تُرسل، ولا تُعاد المحاولة من هذه الشاشة — اقرأ السبب أعلاه وأرسل هذه الصفحة للهندسة.',
  invitationNotYet:
    'لم تُرسل رسالة دعوة بعد. تُرسل أثناء التجهيز بعد عدة خطوات، ويعرض هذا السطر ذلك عند حدوثه.',
  workCreate: 'تجهيزهم',
  workSuspend: 'إيقافهم',
  workReactivate: 'إعادة تشغيلهم',
  workDelete: 'إزالتهم',
  workPurge: 'محو سجلاتهم',
  workUnknown: 'هذا التغيير',
  whyInFlight: '{work}: {step}. بدأت {since}.',
  whyWaitingApproval: 'بانتظار موافقتك منذ {since}.',
  whyWaitingOperator: 'متوقّف عند {step} منذ {since}، بانتظار تدخّل أحدهم.',
  whyFailed: 'فشل {work} عند {step}، {at}.',
  whyDone: 'اكتمل {work} {at}.',
  whyUnknownState: 'هذا التغيير في حالة لا تعرف هذه الشاشة اسماً لها.',
  waitingOn: 'بانتظار: {detail}',
  waitingOnUnstated: 'لم يوضّح ما الذي ينتظره. لم يُفقد شيء؛ السجل سليم.',
  failureCode: 'اذكر هذا المرجع عند طلب المساعدة: {code}',
  retryScheduled: 'سيحاول من تلقاء نفسه مرة أخرى في {at}.',
  retryExhausted: 'لن يحاول من تلقاء نفسه مرة أخرى.',
  nextUnreadable:
    'الخطوة التالية: اطلب من فريق المنصّة قراءة سجل تجهيز هذا العميل. لا تُنشئه مجدداً.',
  nextInFlight: 'الخطوة التالية: لا شيء. عد بعد بضع دقائق.',
  nextWaitingApproval: 'الخطوة التالية: وافق عليهم من الأسفل.',
  nextWaitingOperator:
    'الخطوة التالية: أصلح ما ورد اسمه أعلاه وسيستأنف من تلقاء نفسه. لا تعدّل قاعدة البيانات أبداً.',
  nextFailed:
    'الخطوة التالية: عالج السبب أعلاه، ثم اطلب من فريق المنصّة إعادة تشغيل التجهيز. لا تُنشئ هذا العميل مرة ثانية — فهو موجود بالفعل.',
  nextDone: 'الخطوة التالية: لا شيء. اكتمل تجهيز هذا العميل.',
  nextUnknownState:
    'الخطوة التالية: اسأل فريق المنصّة. هذه الشاشة أقدم من الأنظمة التي تقرأ منها، ولن تخمّن.',
  timelineEmpty: 'لم تُسجَّل أي خطوة بعد.',
  timelineTook: 'بدأت {started} · استغرقت {duration}',
  timelineSoFar: 'بدأت {started} · {duration} حتى الآن',
  timelineStartUnknown: 'لم يُسجَّل وقت بدايتها',
  attemptsMade: 'المحاولة {count}',
  stepReasonWhy: 'السبب: {detail}',
  stepReasonResult: 'النتيجة: {detail}',
  timeNotRecorded: 'الوقت غير مسجّل',
  unnamedStep: 'خطوة لا تعرف هذه الشاشة اسماً لها',
  stepStateRunning: 'قيد التنفيذ',
  stepStateSucceeded: 'اكتملت',
  stepStateFailed: 'فشلت',
  stepStateUnknown: 'في حالة لا تعرف هذه الشاشة اسماً لها',
  unnamedReason: 'سبب لا تعرف هذه الشاشة اسماً له',

  reasonIntentValid: 'جرى فحص بياناتهم وهي صالحة للاستخدام',
  reasonSlugNotDnsSafe: 'عنوان مساحة عملهم لا يصلح ليكون عنواناً على الويب',
  reasonDisplayNameEmpty: 'أُنشئوا بدون اسم نشاط تجاري',
  reasonPlanIdNotAToken: 'الباقة التي أُنشئوا عليها ليست من الباقات المتاحة في هذه الخلية',
  reasonInvalidIntent: 'البيانات التي أُنشئوا بها لا يمكن استخدامها',
  reasonApproved: 'وافق عليهم أحد المشغّلين',
  reasonOperatorApprovalRequired: 'لم يوافق عليهم أي مشغّل بعد',
  reasonPlacementReserved: 'حُجز مكانهم في هذه الخلية',
  reasonPlacementCellNotConfigured:
    'لم يُبلَّغ هذا النشر أبداً بالخلية التي يوضع فيها العملاء. إعداد يخص فريق المنصّة، ويُصلح بعملية نشر — ولا شيء يكتبه المشغّل هنا يحرّكه.',
  reasonPlacementCellNotValid:
    'يذكر هذا النشر اسم خلية، والاسم المذكور ليس خلية. الإعداد موجود وقيمته خاطئة.',
  reasonPlacementCellDiverged:
    'هذا العميل يذكر بالفعل خلية مختلفة عن التي يذكرها هذا النشر. لا تخمّن أيهما الصحيح؛ اسأل فريق المنصّة.',
  reasonRealmClientsRolesConverged: 'جرى تجهيز مساحة الدخول والتطبيقات والأدوار الخاصة بهم',
  reasonIamRolesBootstrapped: 'أُنشئت الأدوار التي سيحتاجها مسؤولهم',
  reasonIdentityProvisionerNotWired:
    'لا يوجد في هذا النشر ما يُنشئ مساحات الدخول. إعداد يخص فريق المنصّة.',
  reasonEntitlementReadCapabilityMissing:
    'بلغ التجهيز خطوة الأدوار دون صلاحية قراءة ما يستحقه هذا العميل. خلل في البناء وليس في الإعدادات.',
  reasonModuleSetMigrationPending:
    'لم تُسجَّل بعد قائمة الميزات التي اشتراها هذا العميل في سجلّه. لا شيء يُصلَح — تُسجَّل تلقائيًا، وهذه الخطوة تنتظرها.',
  reasonModuleSetNotComposed:
    'لم تُجهَّز أدوارهم بعد، لأن قائمة الميزات التي اشتروها لم تكن قد سُجّلت لحظة القراءة. ستعيد المحاولة من تلقاء نفسها.',
  reasonIdentityEntitlementUnconfigured:
    'لا شيء في هذا النشر يستطيع تحديد ما تمنحه باقة هذا العميل. إعداد يخص فريق المنصّة، ويُصلح بعملية نشر.',
  reasonIamEntitlementReaderNotConfigured:
    'لا تملك خدمة الدخول وسيلة لقراءة الاستحقاقات في هذا النشر. إعداد يخص فريق المنصّة.',
  reasonIamEntitlementPlanCatalogueNotConfigured:
    'قائمة الباقات في هذا النشر لا تخدم الباقة التي يشترك بها هذا العميل. إعداد يخص فريق المنصّة.',
  reasonIamUnreachable: 'تعذّر الوصول إلى خدمة الدخول، فلم يُجهَّز شيء بعد',
  reasonIamRejectedRequest: 'قرأت خدمة الدخول الطلب ورفضته',
  reasonIamCommandNotServed:
    'خدمة الدخول في هذا النشر لا تستجيب للطلب الذي ترسله هذه الخطوة. الجانبان بإصدارين مختلفين؛ يُحلّ بعملية نشر لا بإعادة المحاولة.',
  reasonIamConvergeIncomplete:
    'بدأت خدمة الدخول بتجهيز مساحتهم ولم تُكمل. ستعيد المحاولة من تلقاء نفسها.',
  reasonIamConvergeMalformed:
    'ردّت خدمة الدخول بشيء لا يستطيع هذا الإصدار قراءته. هذا خلل توصيل أو اختلاف إصدارات وليس خدمة مشغولة.',
  reasonIamConvergeRealmMismatch:
    'جُهّزت مساحة دخول، وهي ليست التي طلبها هذا العميل. توقّف واسأل فريق المنصّة.',
  reasonIamTokenUnavailable:
    'تعذّر على هذا النشر قراءة بيانات اعتماده الخاصة بخدمة الدخول، فلم يُرسل شيء. خلل في تركيب السرّ لدينا وليس عطلاً لديهم.',
  reasonIamRoleForeign:
    'تحتوي مساحة الدخول الخاصة بهم على أدوار لم يُنشئها هذا التجهيز — غالباً اسم مساحة أُعيد استخدامه من عميل سابق. توقّف التجهيز بدل الكتابة فوقها. استخدم اسم مساحة مختلفاً، أو اطلب من فريق المنصّة إزالة القديمة أولاً.',
  reasonInvitationDispatched: 'قُبلت دعوة مسؤولهم للإرسال. ولا شيء هنا يثبت وصولها.',
  reasonInvitationAlreadyAccepted: 'سبق أن عيّن مسؤولهم كلمة مرور، فلم تعد هناك دعوة تُرسل',
  reasonInvitationSendIncomplete: 'لم يكتمل إرسال الدعوة. ستعاد المحاولة من تلقاء نفسها.',
  reasonInvitationResendLimit:
    'بلغ عدد روابط الدعوة الفعّالة حدّه الأقصى. ينفرج الأمر عند انتهاء صلاحية الروابط القائمة — ساعات لا دقائق.',
  reasonInvitationReplyMalformed: 'ردّت خدمة الدخول بما لا يقرأه هذا الإصدار كردّ على دعوة',
  reasonInvitationRequestInvalid:
    'رفضت خدمة الدخول دعوة أنشأها هذا النشر. الخلل من جانبنا ولن ينحلّ من تلقاء نفسه.',
  reasonInvitationRefused:
    'رفضت خدمة الدخول دعوة مسؤولهم بسبب حالة ذلك الحساب. القرار للمشغّل؛ وتفاصيل الحساب في سجل فريق المنصّة لا هنا.',
  reasonInvitationSmtpNotConfigured:
    'لا تحمل مساحة الدخول الخاصة بهم إعدادات بريد، فلم يكن بالإمكان إرسال شيء منها. إعداد يخص فريق المنصّة.',
  reasonAdminEmailAbsent:
    'لا يحمل هذا العميل عنوان مسؤول، فلا يوجد من تُرسل إليه الدعوة. ولا تخترع إعادة المحاولة عنواناً.',
  reasonInvitationReadDegraded:
    'تعذّرت قراءة خدمة الدخول، لذا لا يُعرف ما إذا كانت الدعوة قائمة. وهذا ليس حكماً نهائياً.',
  reasonInvitationNotConfirmed:
    'الدعوة ليست بانتظار القبول ولا مقبولة — انتهت صلاحيتها أو سُحبت أو غير موجودة',
  reasonCatalogPublishedUnobserved: 'نُشرت إعداداتهم، ولم يؤكّد أحد تطبيقها بعد',
  reasonCatalogPublishedObserved: 'نُشرت إعداداتهم وأكّدتها كل الخدمات',
  reasonCatalogAcksIncomplete:
    'لم تؤكّد كل الخدمات إعدادات هذا العميل بعد. ستعاد المحاولة من تلقاء نفسها.',
  reasonCatalogComponentReportedFailure: 'أبلغت إحدى الخدمات بتعذّر تطبيق إعدادات هذا العميل',
  reasonCatalogProjectionIncoherent: 'الإعدادات المبنيّة لهذا العميل غير متّسقة، فلم تُنشر',
  reasonCatalogPublisherNotWired:
    'لا يوجد في هذا النشر ما ينشر إعدادات العملاء. إعداد يخص فريق المنصّة.',
  reasonCatalogPublishContended:
    'كان شيء آخر يكتب إعدادات هذا العميل في اللحظة نفسها. ستعاد المحاولة من تلقاء نفسها.',
  reasonVerificationPassed:
    'جرى فحص مساحة الدخول الخاصة بهم فأجابت بأنها هي. وهذه هي النتيجة الوحيدة هنا التي تعني أن الفحص نجح فعلاً.',
  reasonVerificationProbeRefused:
    'أُجري الفحص، ورفضت الخدمةُ التي يجب أن تخدم مساحة دخولهم أن تخدمها. هذا فشل حقيقي وليس فحصاً غائباً.',
  reasonVerificationControlServed:
    'نقض الفحص نفسه: أُجيبت أيضاً مساحةٌ لا وجود لها، أي أن هذه الخدمة تجيب أي شيء ولا يثبت الجزء الناجح شيئاً. اعتبر النتيجة غير موثوقة، لا حكماً على هذا العميل.',
  reasonVerificationSurfaceUnreachable:
    'سأل الفحص فلم يحصل على إجابة، فلم يثبت شيء ولم يُنفَ شيء. ليس نجاحاً وليس فشلاً؛ وسيسأل مرة أخرى من تلقاء نفسه.',
  reasonVerificationNotConfigured:
    'لا يوجد في هذا النشر ما يُجري الفحص، فلم تُجرَ أي محاولة. لم ينظر أحد، وهذا ليس كمن نظر فوجد خللاً. إعداد يخص فريق المنصّة.',
  reasonVerificationNoProbes:
    'أُعدّ الفحص دون شيء ينظر إليه، فسُجّل على أنه غير مفحوص لا على أنه ناجح. لم يثبت شيء في أي اتجاه. إعداد يخص فريق المنصّة.',
  reasonVerificationAcceptedByOperator:
    'تعذّر إجراء الفحص، فقبِل أحد أعضاء فريق المنصّة هذا العميل باسمه دون فحص. اسمه وسببه مسجّلان بجانب هذا السطر. وهذا لا يعني أن الفحص نجح، بل يعني أن شخصاً قرّر المضي دونه.',
  reasonVerificationFailed:
    'أُجري الفحص فلم يوافق على أن هذا العميل مجهّز، فلم يجرِ تشغيلهم. ستعاد المحاولة من تلقاء نفسها؛ والسطر أعلاه يوضّح أي جزء لم يوافق.',
  reasonVerificationCouldNotCheck:
    'لم يستطع أحد معرفة ما إذا كان هذا العميل مجهّزاً — فالفحص لم ينجح ولم يفشل. ينتظر ويسأل مرة أخرى من تلقاء نفسه، ولا شيء هنا يقول إن بهم خللاً.',
  reasonActivated: 'جرى تشغيلهم',
  reasonSuspensionCatalogRepublished: 'أُعيد نشر إعداداتهم وهم مُعلَّمون كموقوفين',
  reasonSuspensionConfirmed: 'أُعيدت قراءة الإعدادات المنشورة وهي توافق على أنهم موقوفون',
  reasonReactivationCatalogRepublished: 'أُعيد نشر إعداداتهم وهم مُعلَّمون كنشطين',
  reasonReactivationConfirmed: 'أُعيدت قراءة الإعدادات المنشورة وهي توافق على أنهم نشطون من جديد',
  reasonDeletionRequested:
    'طُلبت إزالتهم، فأُخرجوا من قائمة العملاء الذين تخدمهم هذه المنصّة. ولم يُمحَ بذلك وحده أي شيء يخصّهم — فالمحو خطوة منفصلة تُعتمد على حدة.',
  reasonTenantFrozen:
    'أُوقف وصولهم نهائياً. هذه بداية الإزالة وليست تعليقاً — ولا شيء يعيدهم من هنا.',
  reasonRetentionHoldEntered:
    'سجلاتهم محفوظة قبل محوها. لم يُمحَ شيء بعد، ولا يوجد مؤقّت: ينتهي الحفظ عندما يوافق مشغّل ثانٍ على المحو.',
  reasonPurgeApproved: 'وافق مشغّل ثانٍ على محو سجلاتهم',
  reasonOwnerPurgedRowsRemoved: 'مُحيت سجلاتهم هنا',
  reasonOwnerPurgedNothingLeft:
    'لم يبقَ هنا ما يُمحى. وهذه هي الإجابة المتوقّعة عندما تكون هذه الخطوة قد نُفّذت من قبل.',
  reasonOwnerPurgeUnserved:
    'لا يستطيع هذا الجزء من المنتج محو سجلات عميل بعد — فهذا الجزء غير مبنيّ. لم يُمحَ شيء هنا، وتتوقّف الإزالة عند هذه الخطوة حتى يُبنى. تغيير على مستوى المنصّة، لا شيء يستطيع المشغّل ضغطه.',
  reasonOwnerPurgeRefused:
    'رفض هذا الجزء من المنتج محو سجلاتهم وذكر السبب في سجلّه الخاص. لم يُمحَ شيء هنا.',
  reasonOwnerPurgeDelegateRefused:
    'محا هذا الجزء من المنتج ما لديه، ثم تعذّر عليه إتمام الجزء الذي يمحوه نيابةً عن جزء آخر من المنتج — فالخطوة غير مكتملة وتُحتسب كذلك. سبب الرفض في سجلّ فريق المنصّة، وهو لا يخصّ السجلات التي تحمل هذه الخطوة اسمها.',
  reasonPurgeDelegateNotConfigured:
    'لم تُعطَ هذه النسخة الإعدادات التي يحتاجها أحد الأجزاء المعنيّة، فتوقّف المحو عنده. ولا يستهلك ذلك أي محاولة، ويستأنف من تلقاء نفسه فور نشر الإعداد.',
  reasonOwnerPurgeUnreachable:
    'تعذّر الوصول إلى هذا الجزء من المنتج، فلم يُمحَ شيء هنا. وستعاد المحاولة من تلقاء نفسها.',
  reasonPurgePortNotWired:
    'لا تملك هذه النسخة أي وسيلة لمطالبة بقية المنتج بالمحو، فلم يُمحَ شيء في أي مكان. إعداد يخصّ فريق المنصّة ويُعالَج بنشر جديد.',
  reasonPurgeTargetNotConfigured:
    'لم تُخبَر هذه النسخة أين تجد الجزء من المنتج الذي يحتفظ بهذه السجلات، فلم يُمحَ شيء هنا. ولا يستهلك ذلك أي محاولة، ويستأنف من تلقاء نفسه فور نشر الإعداد.',
  reasonPurgeCompleted:
    'محا كل جزء من المنتج يستطيع محو هذا العميل ما لديه. أمّا سجلات مدفوعاتهم وسجل الرسائل التي أرسلناها إليهم فمحفوظة، لأننا مُلزمون بحفظها.',
  reasonCatalogReadbackDisagreed:
    'تغيّرت حالة هذا العميل، ولم توافق الإعدادات التي أُعيدت قراءتها بعد ذلك على أنها تغيّرت. ستعاد المحاولة من تلقاء نفسها.',
  reasonUnknownOperationType:
    'يطلب هذا السجل عملاً لا يعرف هذا الإصدار كيف ينفّذه. يُحلّ بعملية نشر.',
  reasonTenantRowAbsent: 'العميل صاحب هذا السجل غير موجود. لا تُنشئه مجدداً؛ اسأل فريق المنصّة.',
  reasonLifecycleStateDiverged:
    'انتقل هذا العميل إلى حالة لم يتوقّعها هذا العمل، فتوقّف العمل بدل أن يتصرّف بناءً على قراءة قديمة',
  reasonDetailWithheldUnsafe:
    'حجبت أنظمتنا السبب لأنها لم تستطع إثبات أن النص آمن للعرض. لم يُفقد شيء؛ والسجل لدى فريق المنصّة يحتويه.',
  reasonStepNotImplemented: 'لا يحمل هذا الإصدار الخطوة التي بلغها التجهيز',
  reasonUnexpectedStepError:
    'فشلت إحدى الخطوات بصورة لم يتوقّعها شيء. سجل فريق المنصّة هو المكان الوحيد الذي يحمل تفاصيل أكثر.',
  reasonAttemptsExhausted: 'حاول العدد المسموح به من المرات ثم توقّف. ولن يبدأ من تلقاء نفسه.',
  reasonClaimLost: 'تسلّم عاملٌ آخر هذا العمل أثناء تنفيذه. لم يُفقد شيء، ولم يتكرّر شيء.',
  reasonUpstreamUnavailable: 'تعذّر الوصول إلى خدمة تحتاجها هذه الخطوة',
  reasonUpstreamRejected:
    'ردّت خدمة تحتاجها هذه الخطوة بالرفض. إعادة المحاولة تعطي الجواب نفسه؛ لا بد أن يتغيّر الطلب.',
};

/**
 * STAFF — Veyviz's own colleagues, not a customer's users.
 *
 * THE WORD ON THE SCREEN IS "STAFF" AND NEVER "OPERATOR", and that is a copy decision rather than a
 * synonym. `operator` is what the permission keys, the realm and this repository call the audience;
 * the audience calls itself the people who work here. The route, the permission and the API keep the
 * internal word, and no screen shows it.
 *
 * EVERY STATE SENTENCE ANSWERS "what do I do now", because the seven states exist precisely so an
 * operator is never left to infer. Two of them are the ones this screen was worth building for:
 * `awaitingAccess` (they set a password and hold nothing yet — a colleague who would otherwise be
 * reported as working) and `notSent` (a row was claimed and no email ever left — the case that looks
 * identical to "waiting for them" and is the opposite of it).
 */
const PLATFORM_STAFF_MESSAGES_EN = {
  title: 'Staff',
  subtitle: 'The people we invited to this console, and where each one got to.',
  refresh: 'Refresh',
  invite: 'Invite a colleague',
  loading: 'Reading the staff list…',
  columns: {
    person: 'Colleague',
    state: 'Where they got to',
    invitedBy: 'Invited by',
    sent: 'Invited',
    actions: 'Action',
  },
  stateActive: 'Working',
  stateAwaitingAccess: 'Signed in, no access yet',
  stateInvited: 'Waiting for them to accept',
  stateNotSent: 'The email never went out',
  stateExpired: 'Their link has expired',
  stateStopped: 'Stopped',
  stateUnreadable: 'We could not check',
  stateActiveHelp: 'They can sign in and use this console.',
  stateAwaitingAccessHelp:
    'They have set a password but hold no permissions yet. This repairs itself on its own — look again in a few minutes.',
  stateInvitedHelp: 'Their link is in their inbox. It stops working 24 hours after it was sent.',
  stateNotSentHelp:
    'We recorded the invitation but no email ever left. Nobody has been asked to join. Send it again.',
  stateExpiredHelp: 'A link lasts 24 hours. Send them a new one.',
  stateStoppedHelp: 'This invitation was withdrawn. They cannot use it.',
  stateUnreadableHelp:
    'We could not read where this colleague got to, so nothing here is known about them. It is not a sign that anything is wrong with them.',
  /**
   * SHOWN WHENEVER THE COLUMN CANNOT NAME A PERSON, and that now covers two different facts: the
   * bootstrap Job invited the first operator with no human in the request, and a name the gateway
   * could not resolve. Both read the same here on purpose — the alternative is rendering the raw
   * subject, and an internal identifier on screen is worse than an honest blank.
   */
  invitedByUnknown: 'Not recorded',
  resend: 'Send a new link',
  /**
   * THE ONE SENTENCE THIS SCREEN CANNOT LEAVE OUT. A resend deletes and rebuilds the account behind
   * the address, so every link ever minted for it dies. An operator who read "resend" as "send
   * another copy" would tell a colleague to use the first email, which by then opens nothing.
   */
  resendReplaces:
    'Sending a new link replaces the previous one. The old link stops working at once.',
  dialogTitle: 'Invite a colleague',
  dialogResendTitle: 'Send {email} a new link',
  emailLabel: 'Their work email address',
  emailHint:
    'We email them a link to set their own password. Nobody else can use it, and it stops working after 24 hours.',
  /**
   * THE CONSEQUENCE, STATED BEFORE THE BUTTON RATHER THAN AFTER. There is one kind of colleague and
   * they arrive holding everything this operator holds — including asking for a customer's records to
   * be erased, which is the one action the product deliberately requires two different people for.
   */
  consequence:
    'They will hold the same permissions you do — creating customers, stopping them, and asking for a customer’s records to be erased.',
  submit: 'Send the invitation',
  cancel: 'Cancel',
  sending: 'Sending…',
  noticeSending: 'Sending an invitation to {email}…',
  noticeSent: 'We emailed {email} a link. It stops working in 24 hours.',
  /**
   * THE HONEST THIRD ANSWER, and the reason the notice is a state machine rather than a spinner. A
   * reload cannot resume a request whose reply went to a tab that no longer exists — so it reports
   * what is true, and says the safe thing to do about it.
   */
  noticeInterrupted:
    'An invitation to {email} was sent from this tab and we never saw the answer. Sending again is safe: it replaces the link rather than adding a second one.',
  dismissNotice: 'Dismiss',
  empty: 'Nobody else has been invited yet.',
  /**
   * SCOPE, STATED RATHER THAN IMPLIED. This lists invitations, not accounts. A colleague added to the
   * sign-in system another way holds no invitation and does not appear, and a staff list that quietly
   * omitted somebody would be worse than one that admits what it covers.
   */
  emptyHelp:
    'This lists the people invited through this console. Anyone added to the sign-in system another way would not appear here.',
  truncated: 'Only the most recent invitations are shown.',
  degraded: 'Something is wrong with this row: {reason}',
  refusedReadTitle: 'You cannot see the staff list',
  /**
   * THE REMEDY NAMED HERE HAS TO BE ONE THAT EXISTS. Both sentences used to end "Another operator
   * can grant it", and no operator can: what an operator holds is a fixed list written by the
   * platform deployment, and every screen that edits permissions is refused for this realm. An
   * operator who followed that sentence would have asked a colleague for something the colleague
   * has no way to do, and then waited.
   */
  refusedRead:
    'Your account does not have permission to see who is on staff (platform.operators.view). It cannot be granted from here — this permission arrives with a Veyviz platform deployment, so ask whoever runs those.',
  refusedWrite:
    'Your account does not have permission to invite a colleague (platform.operators.invite). It cannot be granted from here — this permission arrives with a Veyviz platform deployment, so ask whoever runs those.',
  unreachableTitle: 'We could not read the staff list',
  unreachableBody:
    'Nothing is wrong with your account. Try again in a moment; if it keeps happening it is ours to fix.',
  inviteRejected: 'That address was not accepted: {detail}',
  inviteConflict: 'We could not send that invitation: {detail}',
  inviteRejectedNoDetail: 'That address was not accepted, and no reason was given.',
  inviteConflictNoDetail: 'We could not send that invitation, and no reason was given.',
  /**
   * UNKNOWN, NOT FAILED. The request may well have gone through; saying "it failed" would send an
   * operator to re-send a link that already works, and telling them nothing would leave them guessing.
   */
  inviteUnavailable:
    'We did not get an answer, so we cannot say whether the invitation went out. Refresh the list, and send again if it did not.',
};

const PLATFORM_STAFF_MESSAGES_AR = {
  title: 'فريق العمل',
  subtitle: 'الأشخاص الذين دعوناهم إلى وحدة التحكّم هذه، وإلى أين وصل كلٌّ منهم.',
  refresh: 'تحديث',
  invite: 'دعوة زميل',
  loading: 'جارٍ قراءة قائمة فريق العمل…',
  columns: {
    person: 'الزميل',
    state: 'إلى أين وصل',
    invitedBy: 'دعاه',
    sent: 'تاريخ الدعوة',
    actions: 'الإجراء',
  },
  stateActive: 'يعمل',
  stateAwaitingAccess: 'دخل، وبلا صلاحيات بعد',
  stateInvited: 'بانتظار قبوله الدعوة',
  stateNotSent: 'لم تُرسَل الرسالة قط',
  stateExpired: 'انتهت صلاحية رابطه',
  stateStopped: 'موقوف',
  stateUnreadable: 'تعذّر التحقّق',
  stateActiveHelp: 'يستطيع تسجيل الدخول واستخدام وحدة التحكّم هذه.',
  stateAwaitingAccessHelp:
    'ضبط كلمة مروره لكنه لا يملك أي صلاحية بعد. يُصلَح ذلك من تلقاء نفسه — راجع بعد بضع دقائق.',
  stateInvitedHelp: 'الرابط في بريده. يتوقّف عن العمل بعد ٢٤ ساعة من إرساله.',
  stateNotSentHelp:
    'سجّلنا الدعوة لكن لم تخرج أي رسالة. لم يُطلَب من أحد الانضمام. أرسلها من جديد.',
  stateExpiredHelp: 'يدوم الرابط ٢٤ ساعة. أرسل له رابطاً جديداً.',
  stateStoppedHelp: 'سُحبت هذه الدعوة. لا يمكنه استخدامها.',
  stateUnreadableHelp:
    'تعذّرت علينا قراءة ما وصل إليه هذا الزميل، فلا شيء هنا معروف عنه. وليس ذلك دليلاً على وجود خطب ما لديه.',
  invitedByUnknown: 'غير مسجّل',
  resend: 'إرسال رابط جديد',
  resendReplaces: 'إرسال رابط جديد يلغي الرابط السابق. يتوقّف الرابط القديم عن العمل فوراً.',
  dialogTitle: 'دعوة زميل',
  dialogResendTitle: 'إرسال رابط جديد إلى {email}',
  emailLabel: 'عنوان بريده في العمل',
  emailHint:
    'نرسل إليه رابطاً ليضبط كلمة مروره بنفسه. لا يستطيع أحد غيره استخدامه، ويتوقّف عن العمل بعد ٢٤ ساعة.',
  consequence: 'سيملك الصلاحيات نفسها التي تملكها — إنشاء العملاء وإيقافهم وطلب محو سجلات عميل.',
  submit: 'إرسال الدعوة',
  cancel: 'إلغاء',
  sending: 'جارٍ الإرسال…',
  noticeSending: 'جارٍ إرسال دعوة إلى {email}…',
  noticeSent: 'أرسلنا رابطاً إلى {email}. يتوقّف عن العمل خلال ٢٤ ساعة.',
  noticeInterrupted:
    'أُرسلت دعوة إلى {email} من هذه النافذة ولم نرَ الردّ. الإرسال مرة أخرى آمن: فهو يستبدل الرابط ولا يضيف رابطاً ثانياً.',
  dismissNotice: 'إخفاء',
  empty: 'لم تُوجَّه دعوة إلى أحد آخر بعد.',
  emptyHelp:
    'تعرض هذه القائمة من دُعوا عبر وحدة التحكّم هذه. ومن أُضيف إلى نظام الدخول بطريقة أخرى لن يظهر هنا.',
  truncated: 'تُعرض أحدث الدعوات فقط.',
  degraded: 'ثمة خطب في هذا السطر: {reason}',
  refusedReadTitle: 'لا يمكنك عرض قائمة فريق العمل',
  refusedRead:
    'لا يملك حسابك صلاحية معرفة من في فريق العمل (platform.operators.view). ولا يمكن منحها من هنا — فهذه الصلاحية تصل مع نشر منصّة Veyviz، فاطلبها ممّن يتولّى عمليات النشر.',
  refusedWrite:
    'لا يملك حسابك صلاحية دعوة زميل (platform.operators.invite). ولا يمكن منحها من هنا — فهذه الصلاحية تصل مع نشر منصّة Veyviz، فاطلبها ممّن يتولّى عمليات النشر.',
  unreachableTitle: 'تعذّرت علينا قراءة قائمة فريق العمل',
  unreachableBody: 'لا خطب في حسابك. أعد المحاولة بعد قليل؛ وإن تكرّر الأمر فالإصلاح علينا.',
  inviteRejected: 'لم يُقبل هذا العنوان: {detail}',
  inviteConflict: 'تعذّر إرسال هذه الدعوة: {detail}',
  inviteRejectedNoDetail: 'لم يُقبل هذا العنوان، ولم يُذكر سبب.',
  inviteConflictNoDetail: 'تعذّر إرسال هذه الدعوة، ولم يُذكر سبب.',
  inviteUnavailable:
    'لم نتلقَّ رداً، فلا نستطيع الجزم بخروج الدعوة من عدمه. حدّث القائمة، وأعد الإرسال إن لم تكن قد خرجت.',
};

/**
 * PLAN & FEATURES (owner decision D15). The section where an operator composes one customer.
 *
 * THE TWO SENTENCES THIS COPY EXISTS TO GET RIGHT, because in both a wrong word is a wrong fact:
 *
 *  - `priceAbsent`. Neither seeded plan carries a rate card, so EVERY module on a real customer's
 *    screen is unpriced today. "Free" would be a claim about money nobody made; "No price
 *    published" is the truth, and it is what an operator needs to know before promising one.
 *  - `unsellableReason`. `operations-ledger` is named as sellable in D15 and has no capability pack
 *    on this deployment. Omitting the row would make "we do not sell that" and "we forgot to list
 *    it" the same screen — and a review measured that composing such an id makes `deriveRoleSpecs`
 *    throw, failing that customer's ENTIRE role bootstrap, so the sentence says that rather than
 *    implying a missing feature.
 *
 * `baseNote` is D15b in the owner's own terms: drawing is an independent tool, every customer has
 * it, and no plan and no module can take it away. Its rows carry no checkbox, because a checkbox
 * implies a customer who does not have it and D15b calls such a customer a defect.
 */
const PLATFORM_PLAN_FEATURES_MESSAGES_EN = {
  title: 'Plan & features',
  loading: 'Reading what this customer is entitled to…',
  retry: 'Try again',
  refusedRead: 'You do not hold the permission to see what this customer is entitled to.',
  goneRead: 'This customer no longer exists.',
  unreachable: 'We could not read what this customer is entitled to.',
  unreachableNext: 'Nothing has been changed. Try again in a moment.',
  planLabel: 'Plan',
  planUnknown: 'This deployment has no catalogue entry for the plan recorded on this customer.',
  planNote:
    'The plan sets capacity and service level. Features are the modules below, and any plan can carry any of them.',
  originMigrated:
    'These modules were inherited from the tier this customer was on before features were separated from plans. Nobody has chosen them yet.',
  originPlanDefault:
    'These are the plan’s default modules, given when this customer was created. Nobody has chosen them yet.',
  originComposed: 'These modules were chosen by a member of staff.',
  originNone: 'Nobody has composed this customer yet, and their plan has no default.',
  baseTitle: 'Included for every customer',
  baseNote:
    'These are base tools, drawing zones and rules among them. Every customer has them on every plan, and no module can take them away.',
  offersTitle: 'Modules',
  offersNone: 'This deployment has no modules to sell.',
  priceMonthly: '{amount} per month',
  priceAbsent: 'No price published',
  priceNote:
    'Prices are shown for reference only. Nothing on this screen charges a customer or changes an invoice.',
  unsellableTitle: 'Not available on this deployment',
  unsellableNoPack:
    'This platform cannot sell this yet: nothing on this deployment grants it, and a customer given it would be left unable to sign in at all.',
  unsellableNoSurface:
    'This is not ready to sell: the delivery mechanism exists, but there is no screen for a customer to say where their events should go, nothing to read data back, and alerts never travel this way — they reach people.',
  unsellableNamedAs: 'Named {name} in the plan decision.',
  strandedNote:
    'This customer holds this, and this deployment no longer sells it. While it is here they can reach nothing at all. Untick it and save.',
  // THE THREE SENTENCES A SAVE CAN HONESTLY END WITH. The composition being stored and the customer
  // being able to USE it are two different facts, and until the convergence finishes only the first
  // one is true. The old single line — "Saved. This customer's modules are now as shown." — asserted
  // the second, which is the claim this screen must never make before it is true.
  savedApplying:
    'Saved. We are now updating this customer’s access to match, which takes a moment. Nobody needs to do anything.',
  savedConverged: 'Saved. This customer’s modules are now as shown, and their access matches.',
  savedNotApplied:
    'Saved, but this customer’s access was NOT updated, so they cannot use anything added here yet. Press Save modules again to try once more.',
  accessApplying:
    'These modules are saved. This customer’s own access is still being brought in line with them, so they may not see everything yet.',
  accessFailed:
    'These modules are saved, but this customer’s access was never brought in line with them — they cannot use what is shown here. Press Save modules to try again.',
  save: 'Save modules',
  saving: 'Saving…',
  discard: 'Discard changes',
  unsaved: 'Unsaved changes.',
  adding: 'Adding: {modules}',
  removing: 'Removing: {modules}',
  nothingChanged: 'Nothing has been changed yet.',
  draftRestored: 'Your unsaved changes from earlier in this session have been restored.',
  draftDiscarded:
    'This customer’s modules changed while you were away, so your earlier unsaved changes were dropped. What is shown is the current state.',
  blockedUnsellable:
    'This cannot be saved: it names a module this deployment cannot sell ({modules}).',
  refusedNotSellable:
    'This deployment cannot sell one of the modules chosen, so nothing was changed.',
  refusedConflict:
    'Somebody else changed this customer’s modules while you were deciding. Nothing was overwritten.',
  refusedLifecycle: 'This customer is being removed, so their modules can no longer be changed.',
  refusedSetupIncomplete:
    'This customer’s setup did not finish, so modules cannot be applied to them yet. Retry their setup first, then set the modules.',
  refusedGone: 'This customer no longer exists, so nothing was changed.',
  refusedInvalid: 'This request was refused. Nothing was changed.',
  refusedOther: 'This change was refused and no reason was given. Nothing was changed.',
  refusedForbidden: 'You do not hold the permission to change what a customer is sold.',
  unknownOutcome:
    'We did not get a reply, so we cannot say whether this was saved. Read it again before deciding.',
  rereadNow: 'Read it again',
  whyTitle: 'Why this customer has what they have',
  whyBase: 'Base tool: every customer has it',
  whyTier: 'From their plan',
  whyModule: 'From a module they hold',
  whySubscription: 'From their subscription',
  whyDegraded: 'Reduced because they have stopped paying',
  whyGrant: 'Granted by staff until {expires}',
  whyGrantForever: 'Granted by staff, with no end date',
  whyUnresolved:
    'This deployment could not work out what this customer can reach, so nothing is claimed here. Asking again will not change it.',
  whyUnresolvedComposition:
    'This customer’s saved modules include one this platform cannot sell, so nothing they can reach could be worked out — and until it is corrected they hold nothing at all. Untick it above and save.',
  whyNone: 'Nothing resolved for this customer.',
};

const PLATFORM_PLAN_FEATURES_MESSAGES_AR = {
  title: 'الخطة والميزات',
  loading: 'جارٍ قراءة ما يستحقّه هذا العميل…',
  retry: 'أعد المحاولة',
  refusedRead: 'لا تملك الصلاحية لرؤية ما يستحقّه هذا العميل.',
  goneRead: 'لم يعد هذا العميل موجوداً.',
  unreachable: 'تعذّر علينا قراءة ما يستحقّه هذا العميل.',
  unreachableNext: 'لم يتغيّر شيء. أعد المحاولة بعد قليل.',
  planLabel: 'الخطة',
  planUnknown: 'لا يوجد في هذا النشر سجلّ للخطة المسجّلة على هذا العميل.',
  planNote:
    'الخطة تحدّد السعة ومستوى الخدمة فقط. أمّا الميزات فهي الوحدات أدناه، وأيّ خطة تقبل أيّاً منها.',
  originMigrated:
    'هذه الوحدات موروثة من الفئة التي كان عليها العميل قبل فصل الميزات عن الخطط. لم يخترها أحد بعد.',
  originPlanDefault:
    'هذه هي الوحدات الافتراضية للخطة، أُعطيت عند إنشاء هذا العميل. لم يخترها أحد بعد.',
  originComposed: 'اختار هذه الوحدات أحد الموظّفين.',
  originNone: 'لم يركّب أحد وحدات هذا العميل بعد، ولا توجد وحدات افتراضية لخطّته.',
  baseTitle: 'متاح لكلّ عميل',
  baseNote:
    'هذه أدوات أساسية، منها رسم المناطق والقواعد. يملكها كلّ عميل على أيّ خطة، ولا تستطيع أيّ وحدة سحبها.',
  offersTitle: 'الوحدات',
  offersNone: 'لا توجد وحدات للبيع في هذا النشر.',
  priceMonthly: '{amount} شهريّاً',
  priceAbsent: 'لا يوجد سعر منشور',
  priceNote: 'الأسعار للاطّلاع فقط. لا شيء في هذه الشاشة يحاسب عميلاً أو يغيّر فاتورة.',
  unsellableTitle: 'غير متاح في هذا النشر',
  unsellableNoPack:
    'لا تستطيع المنصّة بيع هذه الوحدة بعد: لا شيء في هذا النشر يمنحها، والعميل الذي تُسنَد إليه لن يتمكّن من تسجيل الدخول أصلاً.',
  unsellableNoSurface:
    'هذه الوحدة غير جاهزة للبيع: آليّة الإرسال موجودة، لكن لا توجد شاشة يحدّد فيها العميل وجهة أحداثه، ولا سبيل لقراءة البيانات، والتنبيهات لا تسلك هذا الطريق أصلاً — فهي تصل إلى الأشخاص.',
  unsellableNamedAs: 'وردت باسم {name} في قرار الخطط.',
  strandedNote:
    'يملك هذا العميل هذه الوحدة، ولم يعد هذا النشر يبيعها. وما دامت مسنَدة إليه فلن يصل إلى أيّ شيء إطلاقاً. أزِل تحديدها ثمّ احفظ.',
  savedApplying:
    'تمّ الحفظ. نحدّث الآن صلاحيات هذا العميل لتطابقها، ويستغرق ذلك لحظات. لا يلزم أحداً فعل شيء.',
  savedConverged: 'تمّ الحفظ. وحدات هذا العميل الآن كما هو معروض، وصلاحياته مطابقة لها.',
  savedNotApplied:
    'تمّ الحفظ، لكن صلاحيات هذا العميل لم تُحدَّث، فلا يستطيع استخدام ما أُضيف هنا بعد. اضغط «احفظ الوحدات» مرّة أخرى للمحاولة من جديد.',
  accessApplying:
    'هذه الوحدات محفوظة. ما زالت صلاحيات هذا العميل تُحدَّث لتطابقها، فقد لا يرى كلّ شيء بعد.',
  accessFailed:
    'هذه الوحدات محفوظة، لكن صلاحيات هذا العميل لم تُحدَّث لتطابقها إطلاقاً — فهو لا يستطيع استخدام ما هو معروض هنا. اضغط «احفظ الوحدات» للمحاولة من جديد.',
  save: 'احفظ الوحدات',
  saving: 'جارٍ الحفظ…',
  discard: 'التخلّي عن التغييرات',
  unsaved: 'تغييرات غير محفوظة.',
  adding: 'إضافة: {modules}',
  removing: 'إزالة: {modules}',
  nothingChanged: 'لم يتغيّر شيء بعد.',
  draftRestored: 'استُعيدت تغييراتك غير المحفوظة من هذه الجلسة.',
  draftDiscarded:
    'تغيّرت وحدات هذا العميل أثناء غيابك، فأُسقطت تغييراتك السابقة. المعروض هو الحالة الحالية.',
  blockedUnsellable: 'تعذّر الحفظ: يشمل وحدة لا يستطيع هذا النشر بيعها ({modules}).',
  refusedNotSellable: 'لا يستطيع هذا النشر بيع إحدى الوحدات المختارة، فلم يتغيّر شيء.',
  refusedConflict: 'غيّر شخص آخر وحدات هذا العميل أثناء اتّخاذك القرار. لم يُستبدل شيء.',
  refusedLifecycle: 'يجري حذف هذا العميل، فلم يعد ممكناً تغيير وحداته.',
  refusedSetupIncomplete:
    'لم يكتمل إعداد هذا العميل، فلا يمكن تطبيق الوحدات عليه بعد. أعد محاولة الإعداد أوّلاً ثمّ حدّد الوحدات.',
  refusedGone: 'لم يعد هذا العميل موجوداً، فلم يتغيّر شيء.',
  refusedInvalid: 'رُفض هذا الطلب. لم يتغيّر شيء.',
  refusedOther: 'رُفض هذا التغيير دون ذكر سبب. لم يتغيّر شيء.',
  refusedForbidden: 'لا تملك الصلاحية لتغيير ما يُباع للعميل.',
  unknownOutcome: 'لم يصلنا ردّ، فلا نستطيع الجزم بحفظ التغيير. أعد القراءة قبل أيّ قرار.',
  rereadNow: 'أعد القراءة',
  whyTitle: 'لماذا يملك هذا العميل ما يملك',
  whyBase: 'أداة أساسية: يملكها كلّ عميل',
  whyTier: 'من خطّته',
  whyModule: 'من وحدة يملكها',
  whySubscription: 'من اشتراكه',
  whyDegraded: 'مخفّض لتوقّفه عن الدفع',
  whyGrant: 'منحة من الموظّفين حتّى {expires}',
  whyGrantForever: 'منحة من الموظّفين دون تاريخ انتهاء',
  whyUnresolved:
    'تعذّر على هذا النشر تحديد ما يمكن لهذا العميل الوصول إليه، فلا يُدّعى هنا شيء. وإعادة المحاولة لن تغيّر ذلك.',
  whyUnresolvedComposition:
    'تشمل وحدات هذا العميل المحفوظة وحدة لا تستطيع المنصّة بيعها، فتعذّر تحديد ما يصل إليه — وحتّى تُصحّح لا يملك شيئاً على الإطلاق. أزِل تحديدها أعلاه ثمّ احفظ.',
  whyNone: 'لم يُحسم شيء لهذا العميل.',
};

export const PLATFORM_MESSAGES = {
  en: {
    platform: {
      inventory: PLATFORM_INVENTORY_MESSAGES_EN,
      lifecycle: PLATFORM_LIFECYCLE_MESSAGES_EN,
      create: PLATFORM_CREATE_MESSAGES_EN,
      approve: PLATFORM_APPROVE_MESSAGES_EN,
      provisioning: PLATFORM_PROVISIONING_MESSAGES_EN,
      health: PLATFORM_HEALTH_MESSAGES_EN,
      lifecycleAction: PLATFORM_LIFECYCLE_ACTION_MESSAGES_EN,
      detail: PLATFORM_DETAIL_MESSAGES_EN,
      shell: PLATFORM_SHELL_MESSAGES_EN,
      staff: PLATFORM_STAFF_MESSAGES_EN,
      planFeatures: PLATFORM_PLAN_FEATURES_MESSAGES_EN,
    },
  },
  ar: {
    platform: {
      inventory: PLATFORM_INVENTORY_MESSAGES_AR,
      lifecycle: PLATFORM_LIFECYCLE_MESSAGES_AR,
      create: PLATFORM_CREATE_MESSAGES_AR,
      approve: PLATFORM_APPROVE_MESSAGES_AR,
      provisioning: PLATFORM_PROVISIONING_MESSAGES_AR,
      health: PLATFORM_HEALTH_MESSAGES_AR,
      lifecycleAction: PLATFORM_LIFECYCLE_ACTION_MESSAGES_AR,
      detail: PLATFORM_DETAIL_MESSAGES_AR,
      shell: PLATFORM_SHELL_MESSAGES_AR,
      staff: PLATFORM_STAFF_MESSAGES_AR,
      planFeatures: PLATFORM_PLAN_FEATURES_MESSAGES_AR,
    },
  },
} as const;
