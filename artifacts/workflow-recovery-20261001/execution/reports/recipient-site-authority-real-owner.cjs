const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
require('reflect-metadata');
const net = require('node:net');
const mongoose = require('mongoose'), { defer, throwError } = require('rxjs');
const root = process.cwd(), report = file => require(path.join(root, 'services/reports/dist/services/reports/src', file));
const alert = file => require(path.join(root, 'services/alerts/dist', file));
// Prior-compiled baseline fingerprints captured before the assigned-site repair build.
const priorReceipt = "lpr-facts-admission-2026-10-02T13-00-20.619Z-3f5e3d9b-4840-4478-9f24-2b7972689384.json";
const priorCompiledPins = {
  "services/reports/dist/libs/shared/src/domain/report-contract.js": "c1552a57ede83f8785a3a04b883c2bd77e15c0f5de9897f6b86b49f8ebb32318",
  "services/reports/dist/libs/shared/src/domain/report-run-context.js": "4f4c745a2b8a33e8865382b63944b1145c4eec4a51ed85bd67b20f32857f81d3",
  "services/reports/dist/libs/shared/src/i18n.js": "064d3c1fd23d238e86a82ed9c079cdd91c840916be5870435c406186cc70f93d",
  "services/reports/dist/services/reports/src/app.module.js": "4bed44768fc0bee01501bc085d33de531cd895d2bbd81185248446545b8f09e6",
  "services/reports/dist/services/reports/src/bootstrap-microservice.js": "9215e71acd697fcdd06a58ccc0800786445acc97403c22361583ed9dedc4798d",
  "services/reports/dist/services/reports/src/config/mongo.module.js": "221afc5a153e9632bb5f8a489067459462462199bf7b10ccc6218929816684d0",
  "services/reports/dist/services/reports/src/config/observability.module.js": "8a3faa149d65e7aaa9b6ee4c78f62c778e493118bd520f76e80dc50d8c0eeb16",
  "services/reports/dist/services/reports/src/domains/internal-auth.js": "7abeff52d7dc7b4be87171f6517a23eedc6dc38e6fe69c13f3337cd003ceed19",
  "services/reports/dist/services/reports/src/domains/reports/reports.controller.js": "9e8f903385494cb7f67169feacf1166b1a37b95419a1aa39cfa0e3ee0d8c4906",
  "services/reports/dist/services/reports/src/domains/reports/reports.service.js": "cb1977a5b7ce4de5208c9dd4746458e8ed33f15718b99489b962110051bbc673",
  "services/reports/dist/services/reports/src/domains/reports/tenant-purge.service.js": "789dd3b2ae87b038ae16217f7896e87873b8a0b1af221232c0c36f6b6afacabc",
  "services/reports/dist/services/reports/src/events/reports-nats-publisher.js": "68572d9e2f369a3b5af2f63ac76904941ae0512ed393ac0fbe2580d13c1b6f9e",
  "services/reports/dist/services/reports/src/health/reports-health.controller.js": "ed49bb0b9e7a9f2a8214c85e42d43ec9ec80f24f70297aa71f19d659ca8148e0",
  "services/reports/dist/services/reports/src/http-rpc-exception.filter.js": "9a7e10bbb4f06fac95936ef0c62f036e343211ae00fd967efc8a757961f45dec",
  "services/reports/dist/services/reports/src/i18n/ar/report.js": "bbf36ba41852f1c722dc4b342c24384c335dc5f381a33e3fa7e449230a58cd7a",
  "services/reports/dist/services/reports/src/i18n/en/report.js": "df937dd9b4227e9d9b2fac77a83bb57adbb88ddcf4d4ccd6197fa766899c955c",
  "services/reports/dist/services/reports/src/i18n/report-i18n.js": "3052390cb29e42dfe6015f392942fca148d509697ed9dcca34789b912d6d6cbb",
  "services/reports/dist/services/reports/src/main.js": "50c42047b73233284d6f27b12ca8d2c1b871f3e1011bf4563a7350020578f3d4",
  "services/reports/dist/services/reports/src/models/agent.model.js": "f5eef948c62314525c7b49be4f62a57e352db1a81b09bb34551c959c3f6415da",
  "services/reports/dist/services/reports/src/models/alert.model.js": "d574c6346914768371cea90216bb5f582013311b131a6ec7931c48c82f5d4180",
  "services/reports/dist/services/reports/src/models/camera.model.js": "cfebba4bf86a79e8f8e26419f6c0d93967a95eeeabef83e5db2e6fa96db4becf",
  "services/reports/dist/services/reports/src/models/delivery-attempt.model.js": "4cc92644b8659be36338d75a69fb6e68b5af400f2a98b2e4eeca247628a33c24",
  "services/reports/dist/services/reports/src/models/delivery-job.model.js": "2a8c4767fb4d403c3a7486e1d07b74db7db9ce6ae2ba8886b4e57b5c919c2334",
  "services/reports/dist/services/reports/src/models/incident-projection.model.js": "6d9db844efab8d5a5b7844f6a485f59f346c6370a4199c61ea5caefa8fb81eee",
  "services/reports/dist/services/reports/src/models/livestate.model.js": "3e6b106be64debdeb9279511c75bae25b7923c44568151bab1d99f0250e4502f",
  "services/reports/dist/services/reports/src/models/occupancy-event.model.js": "38d2ae8dae56d4459f5824a2e495a10e026c5312bc781e10314ca2dedfe8ecbf",
  "services/reports/dist/services/reports/src/models/perimeter-event.model.js": "d41cf03e09df77b8de2b8246891b272c6a8b1e11cd39468d73a954c5ef79d32e",
  "services/reports/dist/services/reports/src/models/perimeter.model.js": "5e3e09e1ce1666ba0cfe6a15d927809538e0f0dbef4a4f564541461db49ebfe4",
  "services/reports/dist/services/reports/src/models/recording.model.js": "7b867b445eb30a1168b134b3438cbfa8d9f094ad4b0fc86d97832f0e6c2f9114",
  "services/reports/dist/services/reports/src/models/report-delivery-event.model.js": "5460abf424a98ac0bceda69c4d55e4df20cf826cd76154d2c7382bc55c0ee05d",
  "services/reports/dist/services/reports/src/models/report-run.model.js": "1cf2248a7925fcca0388cd1c7d0b43394272485fbf7333162e22426855959814",
  "services/reports/dist/services/reports/src/models/report-settings.model.js": "920092dd6794a9106186f33eebf3600b19d43c58908d250c1d2d97aed5859c9b",
  "services/reports/dist/services/reports/src/models/scheduled-report-tick.model.js": "56bb7ea8f992b0fec2e409ab572b4245e0167d87832f9da901b8bdb9e8109281",
  "services/reports/dist/services/reports/src/models/tenant-catalog-state.model.js": "d6bf24dd065cdddf39e740f201318deaccbfca519219cadbeada8f37a6a252da",
  "services/reports/dist/services/reports/src/modules/reports.module.js": "eed52092a467da8753123629d3342674f7131c0f42195d4eace4214845ddd251",
  "services/reports/dist/services/reports/src/modules/shared-domain-imports.js": "c317929fdb4193617de6d5831f9571a547bff16ad07e18207f0aa63ba7f97fe6",
  "services/reports/dist/services/reports/src/observability/delivery-metrics.controller.js": "09350c4219182df45e31450146b4f5d95892d6f55328659c18dbca2a48faab11",
  "services/reports/dist/services/reports/src/observability/report-delivery-observability.js": "a778d0b61be91e4be091c07186542bbb6db44ec1dd8261cedc3bc92617048d00",
  "services/reports/dist/services/reports/src/services/delivery-outbox.service.js": "43c64f42a8c33ed827ac1e6031133412d87a4f6f0e6922c3b2ec2f14f93151e1",
  "services/reports/dist/services/reports/src/services/provider-delivery-callback-v1.js": "995df0a8fc9f406b41479e583436cf2025ebabeb641df005d59a95bf8f1f311e",
  "services/reports/dist/services/reports/src/services/report-artifact-access.js": "b83eb837167d82f7be4aadde985c3fae134456d282f7fbeb6ef717d547e57b8a",
  "services/reports/dist/services/reports/src/services/report-artifact.js": "096ab916b203f653a51cdbfa0d5bd3d5258839ebdc8a4057726b1b160e26398c",
  "services/reports/dist/services/reports/src/services/report-charts.js": "1bb51778476885ea17883aef67c53f39de7ca26448cd76d51dae7cded896eb87",
  "services/reports/dist/services/reports/src/services/report-contract.js": "8eb2bd20c18dce7ab6cf76e3e5eefd70cd83553eb814c26c857794ce25d0a865",
  "services/reports/dist/services/reports/src/services/report-email-renderer.js": "ec23b8b77eb05d85c35e34ec6a796118b1bab5b967ee4b6812cd47f0fe86c320",
  "services/reports/dist/services/reports/src/services/report-enterprise-html.renderer.js": "37489f01141d4db9363e7d8b873faaa293da27b7389f08f1f5f36cd405b415b1",
  "services/reports/dist/services/reports/src/services/report-evidence.js": "61c262866cb046590ec3376fa2967bcb68b86d4c82700ba11819a499caa99236",
  "services/reports/dist/services/reports/src/services/report-forecast-owner-adapter.js": "f12ae47e44eecb52a2a8f7ff8bf26fc76d26f547cdcc0f952e8d19eb244d9cb0",
  "services/reports/dist/services/reports/src/services/report-forecast-renderer.js": "3475e5b10aa9c7a83d532e8fc92f0a2e66ec4f4aabcbd1f49359240b2f63ece6",
  "services/reports/dist/services/reports/src/services/report-forecast.js": "7af533fb9701a44895a859086e33f9cfaa76f06f86f9f960fe176ddd43b5a664",
  "services/reports/dist/services/reports/src/services/report-html.renderer.js": "b4d3fb3327ea8b1a78960328c742ae375975945e189e75d84b3b4cbe41abd3aa",
  "services/reports/dist/services/reports/src/services/report-incident-facts.js": "143512e94aae23775f28cecae0143677350b3deabf3ac4c013bbd89d9b5e22e8",
  "services/reports/dist/services/reports/src/services/report-incident-projection.service.js": "1ad7036a02148be367c78f58af9e3d679609641e588b0e2bb49fb71272610a2d",
  "services/reports/dist/services/reports/src/services/report-metrics.js": "68cfe6d5d8fc5d2ce7d36f651edd98d799a5b03be80cdb7424c765f2f8ccb207",
  "services/reports/dist/services/reports/src/services/report-pdf.js": "163739684b7415fefeda621ab03067f695666e47ae3614641900f751f5df7643",
  "services/reports/dist/services/reports/src/services/report-pdf.renderer.js": "9c14691fd87f0117d926039a36cb2fe4248a74e415b9ba8bf8e72364eacd4620",
  "services/reports/dist/services/reports/src/services/report-run-context.js": "85d929b8726cfd09a7ebfdf811323501241830812a60055091e84995a770f33a",
  "services/reports/dist/services/reports/src/services/report-settings.service.js": "70f3700c06c8c9d1003d08d118277abf4aca90fe6714efc65b2697edd7bea3de",
  "services/reports/dist/services/reports/src/services/report-site-facts.js": "ab4cfd220f222d04a274ce3709d11ab37b46beca90a82d3e3a0e9a5998af6610",
  "services/reports/dist/services/reports/src/services/report-snapshots.service.js": "5cd2720468de8ef5e8ee8815e8202a733f24553dbd827e758d9137a83da35cb9",
  "services/reports/dist/services/reports/src/services/report-source-reconciliation.js": "a00914d60f3879397b54223edd075f93820f7125da462b5ba0d3f81e7d859387",
  "services/reports/dist/services/reports/src/services/report-summary-facts.js": "07c5a997e8d93da8b528583a2e40dd2ae026f069be470f1a5bf3ebe757641db8",
  "services/reports/dist/services/reports/src/services/report-summary-llm.service.js": "be60634534143d0e076c8dd2cff5c11081bead0c33bb2d5f8dcbf6b6015a12b0",
  "services/reports/dist/services/reports/src/services/report-template.builder.js": "84b1b53ad0be89312da33b82b51a8d163af8c4c398611ed4b8ebb2efcede9781",
  "services/reports/dist/services/reports/src/services/reports.service.js": "9c31e05b90e63a26dadf2d8b48e4186ffcc0dae6ddbf2571138d0821ce3225af",
  "services/reports/dist/services/reports/src/services/storage.service.js": "a1ac35010f9233957b9a9e084b996f62942fa490cbfec88ce29e2a99fcd3a9f1",
  "services/reports/dist/services/reports/src/services/tenant-index-maintenance.service.js": "a2b0be042d2623bc8c6f10efc10972e99ba4c49821c3441e7859bee26ead05c8",
  "services/reports/dist/services/reports/src/services/tenant-report-catalog.reader.js": "bf0454628c5cce0ec9dcf46f62d94ec00c1ca98db278f32d73fd5ff4fef6953c",
  "services/reports/dist/services/reports/src/services/upload-security.js": "f46b1e9044ecbb45bc210b86580d5b521a074a2b054c9abe5795fc976277616d",
  "services/reports/dist/services/reports/src/services/__fixtures__/report-forecast-owner.fixture.js": "260dba58ff76da2df28cad7004fce5a3aa24412ebeb565f9a46cdfd26716d5e6",
  "services/reports/dist/services/reports/src/services/__fixtures__/report-owner-summary.fixture.js": "568c3d85fe4f8ae4622b55e9385568f99c109ba11cc3fcbdebf6dd7432c4cd5b",
  "services/reports/dist/services/reports/src/services/__fixtures__/reports-service.fixture.js": "4811bfc3777a90f8c706bb3dd533be6c6f5f939d75d9d8b62928f4501a896784",
  "services/reports/dist/services/reports/src/types/vendor-modules.js": "77f5eec38c5ef075e11892244ccf9e249d82937e07401398df98319568775a17",
  "services/reports/dist/services/reports/src/utils/html.js": "e269312e068f71f166edf81f676120133b38c1efa63fd72d03bc424aa8e0c0fd",
  "services/reports/dist/services/reports/src/utils/sort.js": "9537c73b912d284af4abb2b97857734ddd192a7fa4909741febbb35c97ae3d9b",
  "services/reports/dist/services/reports/src/utils/storage.js": "d862c81f7583dd0d741d7e5ba25445264089f7a77100c908eaf1dd7106c63777"
};
const priorLibraryTrees={
  "libs/shared/dist": {
    "count": 53,
    "sha256": "4e882eab69c0f2aa0c1f33dcc0e35d4ed31677e7a0059e1809467ed7cd7e6bd5"
  },
  "libs/contracts/dist": {
    "count": 29,
    "sha256": "e8847382e0eaa9ed09ec5d31883c75f512ef97587e155e53c15f37e805a6b9dc"
  }
};
const nativeOwnerPins=[
  {
    "source": "services/topology/src/domains/topology/topology.service.ts",
    "dist": "services/topology/dist/domains/topology/topology.service.js",
    "sourceSha256": "b6a770e9e5cf4ddeb87edf4446c74234baa6d182044a6b8e42ba26b5c4b4ce58",
    "distSha256": "408d0ed9328a99f49e77ddb4ab0a911fb461a415334e622574f3c4fc7541d9ae"
  },
  {
    "source": "services/topology/src/domains/topology/topology.controller.ts",
    "dist": "services/topology/dist/domains/topology/topology.controller.js",
    "sourceSha256": "5697ee900a601add8130bcd64546136587f44e29da057259b47bdf1b496856b4",
    "distSha256": "931cea6651da4c10dbac8ec961ccaf57ed3e46358b5f0cb01c9177b12c3259a5"
  },
  {
    "source": "services/topology/src/services/sites.service.ts",
    "dist": "services/topology/dist/services/sites.service.js",
    "sourceSha256": "c7b7fc592cf0ccecb68c2042802465cf97e6974f14c26303a459162ce5cc56c2",
    "distSha256": "66ef6a87015b659401670af3cbfe6926cc38e3903faed6b11a622a3b7fcdbedd"
  },
  {
    "source": "services/topology/src/services/cameras.service.ts",
    "dist": "services/topology/dist/services/cameras.service.js",
    "sourceSha256": "c37ed71b9598d4c8316d59a9c22d8abaf293b936f25ec9ed988099f81319e8a3",
    "distSha256": "91cce13a10b9150df67f283ea36ee3202b147ffdd09ba23782573e6c84723191"
  },
  {
    "source": "services/topology/src/models/camera.model.ts",
    "dist": "services/topology/dist/models/camera.model.js",
    "sourceSha256": "dfd91c79da314039845fd2bb3a54764d510e3ace6ff79079eeb4ea3fefa526d4",
    "distSha256": "abf95b45c0c239be126a9c0340af7fe09b9b11dc95437f1c6ca5813bdb627543"
  },
  {
    "source": "services/topology/src/models/site.model.ts",
    "dist": "services/topology/dist/models/site.model.js",
    "sourceSha256": "743d959181086850c6cf0a0486cbb4ca17bd80b4d04794dc648b3ae8ea609ead",
    "distSha256": "887477d206c2cc0b3c533e1b14fe86a55f6167752bbd31704600d7c9b42e3e91"
  },
  {
    "source": "services/alerts/src/app.service.ts",
    "dist": "services/alerts/dist/app.service.js",
    "sourceSha256": "adee9e4ac5b41dd3809c6a2695cd0ec94620701437fa020c90fb794c751e243c",
    "distSha256": "441e9c7e3bea7798ae2143e1c6e517a27b4717542b388cedcc8d795e3c4cccc4"
  },
  {
    "source": "services/alerts/src/domains/alerts/alerts.service.ts",
    "dist": "services/alerts/dist/domains/alerts/alerts.service.js",
    "sourceSha256": "7458bdc690067f2239402cc4d154c8cdd043a66c9f60e514b22ab4fe25cd3374",
    "distSha256": "b1072b57fe569690dbe5dbd0b482c0aaf29ad4168c7c102090c003b3f818315b"
  },
  {
    "source": "services/alerts/src/domains/alerts/alerts.controller.ts",
    "dist": "services/alerts/dist/domains/alerts/alerts.controller.js",
    "sourceSha256": "50e8f12bf8ac49a64b1115a88fa21443ca803baf76ab477ce0540ffd98b72a6e",
    "distSha256": "eb50721a764c9932c9e087e2bf682a16b9e534162825f3751970ecde47110251"
  },
  {
    "source": "services/alerts/src/services/alerts-incident-journal.service.ts",
    "dist": "services/alerts/dist/services/alerts-incident-journal.service.js",
    "sourceSha256": "5bfdb4463c9fa9becf042ea5189b1f3e096d24129eabf64587ed38ca0539b64b",
    "distSha256": "ff80d2fc93175a7cdb15c6cf3d42b64fd6909240756f2619feabdcc5c766d3ee"
  },
  {
    "source": "services/alerts/src/models/alert.model.ts",
    "dist": "services/alerts/dist/models/alert.model.js",
    "sourceSha256": "a91397230be240b1ffd2c24b8643194813ab8ac4a12d5f2aab224d273c1c8b97",
    "distSha256": "e20a78d1a878042a647bace5226acb3fb9722908c0f9c055f3bf99894929b4c4"
  },
  {
    "source": "services/alerts/src/models/alerts-incident-journal.model.ts",
    "dist": "services/alerts/dist/models/alerts-incident-journal.model.js",
    "sourceSha256": "102691d9517e4b6912d602239e4ad91c33c88f8048289fb56f8cfb17e9a48bd6",
    "distSha256": "1151ef75059490b07cef06b7f46e3ef01ad548741aa9709e56d3bffc28d58b74"
  },
  {
    "source": "services/alerts/src/models/alert-type.model.ts",
    "sourceSha256": "9ef56d378ec6664f5ad51f90098896de606c6f7f8678adb7b224c02a4627d0c6",
    "dist": "services/alerts/dist/models/alert-type.model.js",
    "distSha256": "6d865751841d7ec258f2923304ce516eea3523cae93eb2fd5bb8ebbaee5e62dd"
  },
  {
    "source": "services/alerts/src/http-rpc-exception.filter.ts",
    "sourceSha256": "8b4885058801052af05ab0a3fdd8048b028036c1d7ea1274d25ef0b28e75d8b2",
    "dist": "services/alerts/dist/http-rpc-exception.filter.js",
    "distSha256": "3840989264c9149da76dea57cd690b4729ed778ea9f2ba002c8c9e213179d1fa"
  }
];
const { ReportsService } = report('services/reports.service');
const { ReportsDomainService } = report('domains/reports/reports.service');
const { ReportSettingsService } = report('services/report-settings.service');
const { ReportSnapshotsService } = report('services/report-snapshots.service');
const { ReportSummaryLlmService } = report('services/report-summary-llm.service');
const { DeliveryOutboxService } = report('services/delivery-outbox.service');
const { reportArtifactSchema } = report('services/report-artifact');
const { AppService } = alert('app.service');
const { AlertsDomainService } = alert('domains/alerts/alerts.service');
const { AlertTypesService } = alert('services/alert-types.service');
const { AlertsIncidentJournalService } = alert('services/alerts-incident-journal.service');
const sha = value => createHash('sha256').update(value).digest('hex');

const currentOwnerPins=[
  {
    "source": "libs/shared/src/domain/report-contract.ts",
    "sourceSha256": "a727608553f759a98041a4c9d8325c67f52110a368103f7d24eae07df846a809",
    "dist": "services/reports/dist/libs/shared/src/domain/report-contract.js",
    "distSha256": "c1552a57ede83f8785a3a04b883c2bd77e15c0f5de9897f6b86b49f8ebb32318"
  },
  {
    "source": "libs/shared/src/domain/report-run-context.ts",
    "sourceSha256": "5ea3780c9115864afce69e57348a58cfccd0ff8248733872675d5c708a107a24",
    "dist": "services/reports/dist/libs/shared/src/domain/report-run-context.js",
    "distSha256": "4f4c745a2b8a33e8865382b63944b1145c4eec4a51ed85bd67b20f32857f81d3"
  },
  {
    "source": "libs/shared/src/i18n.ts",
    "sourceSha256": "5c89b891f3f91b244bfc63b9d73ec0b0e5160a3535e171d39807f9605de8a427",
    "dist": "services/reports/dist/libs/shared/src/i18n.js",
    "distSha256": "064d3c1fd23d238e86a82ed9c079cdd91c840916be5870435c406186cc70f93d"
  },
  {
    "source": "services/reports/src/app.module.ts",
    "sourceSha256": "b10e6f98b0731e5b227e6a6c7a5d3793afa56f319bdfc8a0868bb3525d79e3b2",
    "dist": "services/reports/dist/services/reports/src/app.module.js",
    "distSha256": "4bed44768fc0bee01501bc085d33de531cd895d2bbd81185248446545b8f09e6"
  },
  {
    "source": "services/reports/src/bootstrap-microservice.ts",
    "sourceSha256": "81f81f79d3a6c053f4d972d108fd736cd3ad73a77e37b0290bbc0cc4956d041e",
    "dist": "services/reports/dist/services/reports/src/bootstrap-microservice.js",
    "distSha256": "9215e71acd697fcdd06a58ccc0800786445acc97403c22361583ed9dedc4798d"
  },
  {
    "source": "services/reports/src/config/mongo.module.ts",
    "sourceSha256": "cce72b06203617f7dba5b33897080161d28bd7fd7109b221453b36cd32107c37",
    "dist": "services/reports/dist/services/reports/src/config/mongo.module.js",
    "distSha256": "221afc5a153e9632bb5f8a489067459462462199bf7b10ccc6218929816684d0"
  },
  {
    "source": "services/reports/src/config/observability.module.ts",
    "sourceSha256": "6205bd06741f4a7842743e992bc44399d2ad32d00a237f71d2f1836b1157bed3",
    "dist": "services/reports/dist/services/reports/src/config/observability.module.js",
    "distSha256": "8a3faa149d65e7aaa9b6ee4c78f62c778e493118bd520f76e80dc50d8c0eeb16"
  },
  {
    "source": "services/reports/src/domains/internal-auth.ts",
    "sourceSha256": "1391db051acfdb1ff0cf502d7186610711338d920e5bf721622552cce8ed5496",
    "dist": "services/reports/dist/services/reports/src/domains/internal-auth.js",
    "distSha256": "7abeff52d7dc7b4be87171f6517a23eedc6dc38e6fe69c13f3337cd003ceed19"
  },
  {
    "source": "services/reports/src/domains/reports/reports.controller.ts",
    "sourceSha256": "587408174699d31ce97c9f1a41eb924174c8c5c244aa3d4ad74e0c31e4218e43",
    "dist": "services/reports/dist/services/reports/src/domains/reports/reports.controller.js",
    "distSha256": "9e8f903385494cb7f67169feacf1166b1a37b95419a1aa39cfa0e3ee0d8c4906"
  },
  {
    "source": "services/reports/src/domains/reports/reports.service.ts",
    "sourceSha256": "d6b475c7d77d0cf5e01850ef6d4660a5cc2fef0e6b963e958033a8ae2d3d1dd4",
    "dist": "services/reports/dist/services/reports/src/domains/reports/reports.service.js",
    "distSha256": "5b13855581903657711f55ff97f98cda659473ce2a4e06734afc93c05169c840"
  },
  {
    "source": "services/reports/src/domains/reports/tenant-purge.service.ts",
    "sourceSha256": "4ae87b0f863fe1ef3d4d779af7e117c5e3c71c69ceca65785685612da7dc2ed0",
    "dist": "services/reports/dist/services/reports/src/domains/reports/tenant-purge.service.js",
    "distSha256": "789dd3b2ae87b038ae16217f7896e87873b8a0b1af221232c0c36f6b6afacabc"
  },
  {
    "source": "services/reports/src/events/reports-nats-publisher.ts",
    "sourceSha256": "7af40f73eefab7c5fe0f62cf117387088c18b114de820083789e12c0f778eb54",
    "dist": "services/reports/dist/services/reports/src/events/reports-nats-publisher.js",
    "distSha256": "68572d9e2f369a3b5af2f63ac76904941ae0512ed393ac0fbe2580d13c1b6f9e"
  },
  {
    "source": "services/reports/src/health/reports-health.controller.ts",
    "sourceSha256": "0fdfbefc0cf92eafc67cc2bf1470191e82e75ca178adab102a2fcda1b3c2bbf2",
    "dist": "services/reports/dist/services/reports/src/health/reports-health.controller.js",
    "distSha256": "ed49bb0b9e7a9f2a8214c85e42d43ec9ec80f24f70297aa71f19d659ca8148e0"
  },
  {
    "source": "services/reports/src/http-rpc-exception.filter.ts",
    "sourceSha256": "f49f40c32daf19e6e59517eac3252f1c2687f545a1a3d9b585582e841abe3763",
    "dist": "services/reports/dist/services/reports/src/http-rpc-exception.filter.js",
    "distSha256": "9a7e10bbb4f06fac95936ef0c62f036e343211ae00fd967efc8a757961f45dec"
  },
  {
    "source": "services/reports/src/i18n/ar/report.ts",
    "sourceSha256": "3fd9e8e217e4bcbed02fa8ac9cac7ff8c9321dda7027037eabb9763d10a6fe77",
    "dist": "services/reports/dist/services/reports/src/i18n/ar/report.js",
    "distSha256": "bbf36ba41852f1c722dc4b342c24384c335dc5f381a33e3fa7e449230a58cd7a"
  },
  {
    "source": "services/reports/src/i18n/en/report.ts",
    "sourceSha256": "de04d48e6bf32ab5c140a0638e1298f543a90aeadac2a4c63462fd48afa5b239",
    "dist": "services/reports/dist/services/reports/src/i18n/en/report.js",
    "distSha256": "df937dd9b4227e9d9b2fac77a83bb57adbb88ddcf4d4ccd6197fa766899c955c"
  },
  {
    "source": "services/reports/src/i18n/report-i18n.ts",
    "sourceSha256": "1cb29f663b0b20cd06007f9d66d6bad34595a9d502d250c5dd6f01b70637902e",
    "dist": "services/reports/dist/services/reports/src/i18n/report-i18n.js",
    "distSha256": "3052390cb29e42dfe6015f392942fca148d509697ed9dcca34789b912d6d6cbb"
  },
  {
    "source": "services/reports/src/main.ts",
    "sourceSha256": "3c0bf3a97d9b0e68de21b0668e3eb8bd09110e5e7e27d4dd85a98403cc128b2a",
    "dist": "services/reports/dist/services/reports/src/main.js",
    "distSha256": "50c42047b73233284d6f27b12ca8d2c1b871f3e1011bf4563a7350020578f3d4"
  },
  {
    "source": "services/reports/src/models/agent.model.ts",
    "sourceSha256": "ceb5e71641d1459b585f2589ca83bebf6bb21453cf29829f2760912d312739c2",
    "dist": "services/reports/dist/services/reports/src/models/agent.model.js",
    "distSha256": "f5eef948c62314525c7b49be4f62a57e352db1a81b09bb34551c959c3f6415da"
  },
  {
    "source": "services/reports/src/models/alert.model.ts",
    "sourceSha256": "6205cea26b8462957886b5cb9e858a9842009d679ed36817f72c74a7b0ab1bac",
    "dist": "services/reports/dist/services/reports/src/models/alert.model.js",
    "distSha256": "d574c6346914768371cea90216bb5f582013311b131a6ec7931c48c82f5d4180"
  },
  {
    "source": "services/reports/src/models/camera.model.ts",
    "sourceSha256": "c8d881eb3741182d0ffc16caed3648ced263a29ea046d1631f62e72ea023d66a",
    "dist": "services/reports/dist/services/reports/src/models/camera.model.js",
    "distSha256": "cfebba4bf86a79e8f8e26419f6c0d93967a95eeeabef83e5db2e6fa96db4becf"
  },
  {
    "source": "services/reports/src/models/delivery-attempt.model.ts",
    "sourceSha256": "5ed3c34bf0e37f6cfe2688db03b5a5b9e57f955568eb23b7fe5783e73eb04745",
    "dist": "services/reports/dist/services/reports/src/models/delivery-attempt.model.js",
    "distSha256": "4cc92644b8659be36338d75a69fb6e68b5af400f2a98b2e4eeca247628a33c24"
  },
  {
    "source": "services/reports/src/models/delivery-job.model.ts",
    "sourceSha256": "5b79b7ac5b1548e16cd86eacb07faaed3bbd994d0018b2401284446cf016af18",
    "dist": "services/reports/dist/services/reports/src/models/delivery-job.model.js",
    "distSha256": "2a8c4767fb4d403c3a7486e1d07b74db7db9ce6ae2ba8886b4e57b5c919c2334"
  },
  {
    "source": "services/reports/src/models/incident-projection.model.ts",
    "sourceSha256": "9b9a0b199afeb98357189200459ae1a6daec516dfb4e4116b2c56815bce42ddb",
    "dist": "services/reports/dist/services/reports/src/models/incident-projection.model.js",
    "distSha256": "6d9db844efab8d5a5b7844f6a485f59f346c6370a4199c61ea5caefa8fb81eee"
  },
  {
    "source": "services/reports/src/models/livestate.model.ts",
    "sourceSha256": "a794ec04c79eb4df1902818785290611956303028e4b5496cf9ff61ab1e50267",
    "dist": "services/reports/dist/services/reports/src/models/livestate.model.js",
    "distSha256": "3e6b106be64debdeb9279511c75bae25b7923c44568151bab1d99f0250e4502f"
  },
  {
    "source": "services/reports/src/models/occupancy-event.model.ts",
    "sourceSha256": "3495c5ee2fe31be58692efd7ee43bdee550f75c098747f01c455fd8b848b10f0",
    "dist": "services/reports/dist/services/reports/src/models/occupancy-event.model.js",
    "distSha256": "38d2ae8dae56d4459f5824a2e495a10e026c5312bc781e10314ca2dedfe8ecbf"
  },
  {
    "source": "services/reports/src/models/perimeter-event.model.ts",
    "sourceSha256": "d2746c8de0b45f7c55598974e49d9a25a4e4c9b1f21bc829193fe31d703c7b35",
    "dist": "services/reports/dist/services/reports/src/models/perimeter-event.model.js",
    "distSha256": "d41cf03e09df77b8de2b8246891b272c6a8b1e11cd39468d73a954c5ef79d32e"
  },
  {
    "source": "services/reports/src/models/perimeter.model.ts",
    "sourceSha256": "0d56459b9e28c5a7015b53ba8825d5dafe958eaf5857fc04d21a6dae0f7177c4",
    "dist": "services/reports/dist/services/reports/src/models/perimeter.model.js",
    "distSha256": "5e3e09e1ce1666ba0cfe6a15d927809538e0f0dbef4a4f564541461db49ebfe4"
  },
  {
    "source": "services/reports/src/models/recording.model.ts",
    "sourceSha256": "c6a231f1da35f7d41fb07ac9b0f53914506de6a428230d6cac258161275fd4cc",
    "dist": "services/reports/dist/services/reports/src/models/recording.model.js",
    "distSha256": "7b867b445eb30a1168b134b3438cbfa8d9f094ad4b0fc86d97832f0e6c2f9114"
  },
  {
    "source": "services/reports/src/models/report-delivery-event.model.ts",
    "sourceSha256": "8b475cbe97b10abd97dcb9ec1cffc239df5d66872db1534b2329fe0d8d08990a",
    "dist": "services/reports/dist/services/reports/src/models/report-delivery-event.model.js",
    "distSha256": "5460abf424a98ac0bceda69c4d55e4df20cf826cd76154d2c7382bc55c0ee05d"
  },
  {
    "source": "services/reports/src/models/report-run.model.ts",
    "sourceSha256": "62cd0db8c16648f9ec6955c46f428fcd3029e8ebc114ff8ecffe0bacc1176351",
    "dist": "services/reports/dist/services/reports/src/models/report-run.model.js",
    "distSha256": "1cf2248a7925fcca0388cd1c7d0b43394272485fbf7333162e22426855959814"
  },
  {
    "source": "services/reports/src/models/report-settings.model.ts",
    "sourceSha256": "2745c265cc65e9d5f53e0a012a6572a76aa14191c7813ff41c18d1f12695eaa1",
    "dist": "services/reports/dist/services/reports/src/models/report-settings.model.js",
    "distSha256": "920092dd6794a9106186f33eebf3600b19d43c58908d250c1d2d97aed5859c9b"
  },
  {
    "source": "services/reports/src/models/scheduled-report-tick.model.ts",
    "sourceSha256": "2a6ea4dd0e1783f0a77fc9cb1c1349a3235e05e32473cc1d33e8f617caba1eea",
    "dist": "services/reports/dist/services/reports/src/models/scheduled-report-tick.model.js",
    "distSha256": "56bb7ea8f992b0fec2e409ab572b4245e0167d87832f9da901b8bdb9e8109281"
  },
  {
    "source": "services/reports/src/models/tenant-catalog-state.model.ts",
    "sourceSha256": "175bce448be4ca42adfddf61c1a418fdbd0868f0410419095ee58e4bf700dfb6",
    "dist": "services/reports/dist/services/reports/src/models/tenant-catalog-state.model.js",
    "distSha256": "d6bf24dd065cdddf39e740f201318deaccbfca519219cadbeada8f37a6a252da"
  },
  {
    "source": "services/reports/src/modules/reports.module.ts",
    "sourceSha256": "3b8c78c68f899cb3de335826bcc9c9e7c1e4746c6e9d526b45307e26076725b1",
    "dist": "services/reports/dist/services/reports/src/modules/reports.module.js",
    "distSha256": "eed52092a467da8753123629d3342674f7131c0f42195d4eace4214845ddd251"
  },
  {
    "source": "services/reports/src/modules/shared-domain-imports.ts",
    "sourceSha256": "ae1b0d0d971bfda7cd87b99312b20f044b4cc1e963df1a3e70c103d5d6385da7",
    "dist": "services/reports/dist/services/reports/src/modules/shared-domain-imports.js",
    "distSha256": "c317929fdb4193617de6d5831f9571a547bff16ad07e18207f0aa63ba7f97fe6"
  },
  {
    "source": "services/reports/src/observability/delivery-metrics.controller.ts",
    "sourceSha256": "e9fba468131fdde72f6776ff7f230719be67557f9e2eae1933f6195833a63801",
    "dist": "services/reports/dist/services/reports/src/observability/delivery-metrics.controller.js",
    "distSha256": "09350c4219182df45e31450146b4f5d95892d6f55328659c18dbca2a48faab11"
  },
  {
    "source": "services/reports/src/observability/report-delivery-observability.ts",
    "sourceSha256": "436981a1ce395a298733fcb4b2478e043a32076df094b541d447ca59c72219d5",
    "dist": "services/reports/dist/services/reports/src/observability/report-delivery-observability.js",
    "distSha256": "a778d0b61be91e4be091c07186542bbb6db44ec1dd8261cedc3bc92617048d00"
  },
  {
    "source": "services/reports/src/services/delivery-outbox.service.ts",
    "sourceSha256": "b35183a398509208d85b648f104fae3ad305b047ab8be9ae3d2e22e3b17b3cf2",
    "dist": "services/reports/dist/services/reports/src/services/delivery-outbox.service.js",
    "distSha256": "1e8551e059910c6399d5ace3019a38d2c28ccbbd4d8cacef31c2064b3213d735"
  },
  {
    "source": "services/reports/src/services/provider-delivery-callback-v1.ts",
    "sourceSha256": "27afa7041cf507d29fd6fd7dba2bc7e34545fb61acdecb6ea65d4c591d690299",
    "dist": "services/reports/dist/services/reports/src/services/provider-delivery-callback-v1.js",
    "distSha256": "995df0a8fc9f406b41479e583436cf2025ebabeb641df005d59a95bf8f1f311e"
  },
  {
    "source": "services/reports/src/services/report-artifact-access.ts",
    "sourceSha256": "98c3249949bc09d3d6ff195e561e361c85b0829a5fea3fbe3f79349ea5405c24",
    "dist": "services/reports/dist/services/reports/src/services/report-artifact-access.js",
    "distSha256": "b83eb837167d82f7be4aadde985c3fae134456d282f7fbeb6ef717d547e57b8a"
  },
  {
    "source": "services/reports/src/services/report-artifact.ts",
    "sourceSha256": "c1f36eecedc2ef00dac2f9fe9de5778dfec4bb9f502c08f94aec7c392470983f",
    "dist": "services/reports/dist/services/reports/src/services/report-artifact.js",
    "distSha256": "096ab916b203f653a51cdbfa0d5bd3d5258839ebdc8a4057726b1b160e26398c"
  },
  {
    "source": "services/reports/src/services/report-charts.ts",
    "sourceSha256": "d08c887f0ba632c3c943f25a6db51c31128a41b3c4c13071ff4481ff8b15a86c",
    "dist": "services/reports/dist/services/reports/src/services/report-charts.js",
    "distSha256": "1bb51778476885ea17883aef67c53f39de7ca26448cd76d51dae7cded896eb87"
  },
  {
    "source": "services/reports/src/services/report-contract.ts",
    "sourceSha256": "52503909a73074400c23a1fb376136712888040c85003e451764b7d99250ce83",
    "dist": "services/reports/dist/services/reports/src/services/report-contract.js",
    "distSha256": "8eb2bd20c18dce7ab6cf76e3e5eefd70cd83553eb814c26c857794ce25d0a865"
  },
  {
    "source": "services/reports/src/services/report-email-renderer.ts",
    "sourceSha256": "68d360cd49a7f6be9e30a1da1d8cfc6283c0a83f4e2430e6e2b345b3fa8716ab",
    "dist": "services/reports/dist/services/reports/src/services/report-email-renderer.js",
    "distSha256": "ec23b8b77eb05d85c35e34ec6a796118b1bab5b967ee4b6812cd47f0fe86c320"
  },
  {
    "source": "services/reports/src/services/report-enterprise-html.renderer.ts",
    "sourceSha256": "e9ee1073fd7a0272017521c2e38607632b221b46dd6803c551284864114d6547",
    "dist": "services/reports/dist/services/reports/src/services/report-enterprise-html.renderer.js",
    "distSha256": "ac8ec152aa19aa066bf249b9a3d0a4da2c60da56a9d697da3d14c88906a51757"
  },
  {
    "source": "services/reports/src/services/report-evidence.ts",
    "sourceSha256": "395f41c9f4fe8e37228de96b4affef8bd4053262f60cc44dbe9561ec72f583c5",
    "dist": "services/reports/dist/services/reports/src/services/report-evidence.js",
    "distSha256": "61c262866cb046590ec3376fa2967bcb68b86d4c82700ba11819a499caa99236"
  },
  {
    "source": "services/reports/src/services/report-forecast-owner-adapter.ts",
    "sourceSha256": "bb4ae62119cd02794935edf657d74b84e8123b24996a2e610eb8dee3f8727c15",
    "dist": "services/reports/dist/services/reports/src/services/report-forecast-owner-adapter.js",
    "distSha256": "f12ae47e44eecb52a2a8f7ff8bf26fc76d26f547cdcc0f952e8d19eb244d9cb0"
  },
  {
    "source": "services/reports/src/services/report-forecast-renderer.ts",
    "sourceSha256": "292c48dbbaa91a54b91a1514757a7eb98c2f6d1f03034c965bcc6bf018c2784a",
    "dist": "services/reports/dist/services/reports/src/services/report-forecast-renderer.js",
    "distSha256": "3475e5b10aa9c7a83d532e8fc92f0a2e66ec4f4aabcbd1f49359240b2f63ece6"
  },
  {
    "source": "services/reports/src/services/report-forecast.ts",
    "sourceSha256": "53b1147dde8b59482331dd63906e35e52e1169d128377f4e8945a1936d1a8c8f",
    "dist": "services/reports/dist/services/reports/src/services/report-forecast.js",
    "distSha256": "7af533fb9701a44895a859086e33f9cfaa76f06f86f9f960fe176ddd43b5a664"
  },
  {
    "source": "services/reports/src/services/report-html.renderer.ts",
    "sourceSha256": "e0dabfb7424344d1dd015bc8a4b0bdfeff66fcd60099f6fdd3e1d9e20cf34528",
    "dist": "services/reports/dist/services/reports/src/services/report-html.renderer.js",
    "distSha256": "b4d3fb3327ea8b1a78960328c742ae375975945e189e75d84b3b4cbe41abd3aa"
  },
  {
    "source": "services/reports/src/services/report-incident-facts.ts",
    "sourceSha256": "9ef5720aa8fd8555c5b65b2bd8c9897e5febb7e2db749d67918fcc0a4e8a102b",
    "dist": "services/reports/dist/services/reports/src/services/report-incident-facts.js",
    "distSha256": "143512e94aae23775f28cecae0143677350b3deabf3ac4c013bbd89d9b5e22e8"
  },
  {
    "source": "services/reports/src/services/report-incident-projection.service.ts",
    "sourceSha256": "6f82c1182143434f97b634852296c6aab9e1015ae6de5473828c96ad6917a897",
    "dist": "services/reports/dist/services/reports/src/services/report-incident-projection.service.js",
    "distSha256": "1ad7036a02148be367c78f58af9e3d679609641e588b0e2bb49fb71272610a2d"
  },
  {
    "source": "services/reports/src/services/report-metrics.ts",
    "sourceSha256": "4e3e26504af09312920a736b1b2d65a7896c867de8a91e24f2a364eea7cb57ca",
    "dist": "services/reports/dist/services/reports/src/services/report-metrics.js",
    "distSha256": "68cfe6d5d8fc5d2ce7d36f651edd98d799a5b03be80cdb7424c765f2f8ccb207"
  },
  {
    "source": "services/reports/src/services/report-pdf.ts",
    "sourceSha256": "a9b0c4e575c377eb6766601f11cef6b7554e7013bcea331a8df951b7659a6f36",
    "dist": "services/reports/dist/services/reports/src/services/report-pdf.js",
    "distSha256": "163739684b7415fefeda621ab03067f695666e47ae3614641900f751f5df7643"
  },
  {
    "source": "services/reports/src/services/report-pdf.renderer.ts",
    "sourceSha256": "b633b0994b6d5a333375f61e7d8046f9767d4d45425dcbe754f794828038e70c",
    "dist": "services/reports/dist/services/reports/src/services/report-pdf.renderer.js",
    "distSha256": "9c14691fd87f0117d926039a36cb2fe4248a74e415b9ba8bf8e72364eacd4620"
  },
  {
    "source": "services/reports/src/services/report-run-context.ts",
    "sourceSha256": "c248ac6b3bb6351320da950f440a02c5f46caae544f6e831714bc209623016e6",
    "dist": "services/reports/dist/services/reports/src/services/report-run-context.js",
    "distSha256": "85d929b8726cfd09a7ebfdf811323501241830812a60055091e84995a770f33a"
  },
  {
    "source": "services/reports/src/services/report-settings.service.ts",
    "sourceSha256": "ababe11b044cd4d2530eeebca3eb129fdaa3bacc9c9b2b09b285b4110006d437",
    "dist": "services/reports/dist/services/reports/src/services/report-settings.service.js",
    "distSha256": "4a9f66728c7110688d524316674367bf0c47f5afeb7ff3d184e1750b1981d956"
  },
  {
    "source": "services/reports/src/services/report-site-facts.ts",
    "sourceSha256": "d09d39b4f0e6734cf74edc65d42c44aab6aed2dc2a052fa31787b5996e732838",
    "dist": "services/reports/dist/services/reports/src/services/report-site-facts.js",
    "distSha256": "ab4cfd220f222d04a274ce3709d11ab37b46beca90a82d3e3a0e9a5998af6610"
  },
  {
    "source": "services/reports/src/services/report-snapshots.service.ts",
    "sourceSha256": "a17cb767aef400f047bad2e560a7b0789a846b2a4b2f75b8d812eba0205a8b18",
    "dist": "services/reports/dist/services/reports/src/services/report-snapshots.service.js",
    "distSha256": "5cd2720468de8ef5e8ee8815e8202a733f24553dbd827e758d9137a83da35cb9"
  },
  {
    "source": "services/reports/src/services/report-source-reconciliation.ts",
    "sourceSha256": "4b023d3cac96f6ca43325e5083319bd0d7e000f7a2faa6d9be9f6cccd3703c62",
    "dist": "services/reports/dist/services/reports/src/services/report-source-reconciliation.js",
    "distSha256": "a00914d60f3879397b54223edd075f93820f7125da462b5ba0d3f81e7d859387"
  },
  {
    "source": "services/reports/src/services/report-summary-facts.ts",
    "sourceSha256": "a4e81c4023f5b88b24e32288ae4b8e547afbb664cdba5a26f6a98c741ba7693b",
    "dist": "services/reports/dist/services/reports/src/services/report-summary-facts.js",
    "distSha256": "07c5a997e8d93da8b528583a2e40dd2ae026f069be470f1a5bf3ebe757641db8"
  },
  {
    "source": "services/reports/src/services/report-summary-llm.service.ts",
    "sourceSha256": "f32d06a640c98304e2bd48b11f821b49e5bbdeb99d3df9e33012bee16ba5ea6b",
    "dist": "services/reports/dist/services/reports/src/services/report-summary-llm.service.js",
    "distSha256": "be60634534143d0e076c8dd2cff5c11081bead0c33bb2d5f8dcbf6b6015a12b0"
  },
  {
    "source": "services/reports/src/services/report-template.builder.ts",
    "sourceSha256": "449cfa4e789596bdc19b6b4f90e194fd2b6a60f4b7b2fa83183eb68fab05a9e8",
    "dist": "services/reports/dist/services/reports/src/services/report-template.builder.js",
    "distSha256": "84b1b53ad0be89312da33b82b51a8d163af8c4c398611ed4b8ebb2efcede9781"
  },
  {
    "source": "services/reports/src/services/reports.service.ts",
    "sourceSha256": "c1d1953ec143b856cd4589aaa8049fa0c3937c2f0fffa01710ee2d93d0fe7620",
    "dist": "services/reports/dist/services/reports/src/services/reports.service.js",
    "distSha256": "efe241ffc356832512af35f5ec1f82a10cd52dc23122357d05c074f246574674"
  },
  {
    "source": "services/reports/src/services/storage.service.ts",
    "sourceSha256": "16f85d1e1ecef6734eda580fa57649a40e89765f1d87a398bb7f9514e4ee00fe",
    "dist": "services/reports/dist/services/reports/src/services/storage.service.js",
    "distSha256": "a1ac35010f9233957b9a9e084b996f62942fa490cbfec88ce29e2a99fcd3a9f1"
  },
  {
    "source": "services/reports/src/services/tenant-index-maintenance.service.ts",
    "sourceSha256": "49ee993c6e25e5f2db7eb72f5a08dcea01c7019128d3c826b1bfb2397ce83462",
    "dist": "services/reports/dist/services/reports/src/services/tenant-index-maintenance.service.js",
    "distSha256": "a2b0be042d2623bc8c6f10efc10972e99ba4c49821c3441e7859bee26ead05c8"
  },
  {
    "source": "services/reports/src/services/tenant-report-catalog.reader.ts",
    "sourceSha256": "84bbed1385ab85237537ec1e68195bbdc4e3a0f236be8c760967cdde0cfa6924",
    "dist": "services/reports/dist/services/reports/src/services/tenant-report-catalog.reader.js",
    "distSha256": "bf0454628c5cce0ec9dcf46f62d94ec00c1ca98db278f32d73fd5ff4fef6953c"
  },
  {
    "source": "services/reports/src/services/upload-security.ts",
    "sourceSha256": "4a7d112fed82808386b328d0a7116cb546593a3e1e8e64d147d8ccb0ee26b42d",
    "dist": "services/reports/dist/services/reports/src/services/upload-security.js",
    "distSha256": "f46b1e9044ecbb45bc210b86580d5b521a074a2b054c9abe5795fc976277616d"
  },
  {
    "source": "services/reports/src/services/__fixtures__/report-forecast-owner.fixture.ts",
    "sourceSha256": "5db605f4afa5b987faf5b5ecf6ec91435102638a57d9e611a0ee98ce69613602",
    "dist": "services/reports/dist/services/reports/src/services/__fixtures__/report-forecast-owner.fixture.js",
    "distSha256": "260dba58ff76da2df28cad7004fce5a3aa24412ebeb565f9a46cdfd26716d5e6"
  },
  {
    "source": "services/reports/src/services/__fixtures__/report-owner-summary.fixture.ts",
    "sourceSha256": "701cf50898704aec5a1c49aa23c2833bf15fc29849328dced0f72ba0cf2359de",
    "dist": "services/reports/dist/services/reports/src/services/__fixtures__/report-owner-summary.fixture.js",
    "distSha256": "568c3d85fe4f8ae4622b55e9385568f99c109ba11cc3fcbdebf6dd7432c4cd5b"
  },
  {
    "source": "services/reports/src/services/__fixtures__/reports-service.fixture.ts",
    "sourceSha256": "27fca3d0530aec79c31259d3f743cd20886d2dd3ce103998c8b8f83a99f370dc",
    "dist": "services/reports/dist/services/reports/src/services/__fixtures__/reports-service.fixture.js",
    "distSha256": "4811bfc3777a90f8c706bb3dd533be6c6f5f939d75d9d8b62928f4501a896784"
  },
  {
    "source": "services/reports/src/types/vendor-modules.ts",
    "sourceSha256": "b795d995a054f30bfdd4ece0086054a03c3a71d39897e17ce63a99eb3a7f641b",
    "dist": "services/reports/dist/services/reports/src/types/vendor-modules.js",
    "distSha256": "77f5eec38c5ef075e11892244ccf9e249d82937e07401398df98319568775a17"
  },
  {
    "source": "services/reports/src/utils/html.ts",
    "sourceSha256": "ef4b9a1f3f9edafb96d6050835ffe0ffe048d542d96012965f75c038f048df46",
    "dist": "services/reports/dist/services/reports/src/utils/html.js",
    "distSha256": "e269312e068f71f166edf81f676120133b38c1efa63fd72d03bc424aa8e0c0fd"
  },
  {
    "source": "services/reports/src/utils/sort.ts",
    "sourceSha256": "ffcf55f190c3ea484d020b13b1e768e909f2782f09302db0d0ad7bc22d543f5a",
    "dist": "services/reports/dist/services/reports/src/utils/sort.js",
    "distSha256": "9537c73b912d284af4abb2b97857734ddd192a7fa4909741febbb35c97ae3d9b"
  },
  {
    "source": "services/reports/src/utils/storage.ts",
    "sourceSha256": "dc6ed227302413374e763498fd8a291f9f8472c1b785cee3c4fec8ec210b4060",
    "dist": "services/reports/dist/services/reports/src/utils/storage.js",
    "distSha256": "d862c81f7583dd0d741d7e5ba25445264089f7a77100c908eaf1dd7106c63777"
  },
  {
    "source": "libs/shared/src/config/dashboard.ts",
    "sourceSha256": "08809ab2769cf7471a8fa09fb36e7be5a1847d458dcbb456beebf9ad82994ce7",
    "dist": "libs/shared/dist/config/dashboard.js",
    "distSha256": "3c775f2cedf09c3a7d7dbb273bfadf219d26f0bf37b52d1336fccfd1dfb17892"
  },
  {
    "source": "libs/shared/src/config/secret-env.ts",
    "sourceSha256": "dc9ef60b777c1c0d552880d974bb7408f76def01f172641f13824d50fe8e6783",
    "dist": "libs/shared/dist/config/secret-env.js",
    "distSha256": "5f8ae5ed40e01922338d498720e1fa1bed79367f7660d92ba56933d42d7cf412"
  },
  {
    "source": "libs/shared/src/config/secret-env.spec.ts",
    "sourceSha256": "1e07b533ed082deb3d6dbc5467a64b780d2b9659b3035b6a0b6a8d6880bbe05e",
    "dist": "libs/shared/dist/config/secret-env.spec.js",
    "distSha256": "99fdbb591b60aed89bfcabdb580e6f7009fa0c271b030367848b56738627e986"
  },
  {
    "source": "libs/shared/src/config/service-mongo.ts",
    "sourceSha256": "0b9eae514ddf2a68fa3a35b236e859e8c6f2fd923203f2937a5cde168bd76d3a",
    "dist": "libs/shared/dist/config/service-mongo.js",
    "distSha256": "093af5f73bc2241702257b03235958fff89f692928a0cba7e9160a8899adf0a2"
  },
  {
    "source": "libs/shared/src/config/timeline.ts",
    "sourceSha256": "29224c335f562310a37074e16ad0b12961897e07977f4fffd186e9702e514642",
    "dist": "libs/shared/dist/config/timeline.js",
    "distSha256": "e26e0b56d9f91c5067a297571c5b06878caaae3aa7b9b54d035358254c9ae559"
  },
  {
    "source": "libs/shared/src/domain/adaptive-poller.ts",
    "sourceSha256": "21af935ae147d01d2ae853bb6b70510c12c405dba68ad44021bb178d3b775c65",
    "dist": "libs/shared/dist/domain/adaptive-poller.js",
    "distSha256": "d5649ff43149e24be740f12651e6386c9b9783797b519a6d6b9ee1526200d006"
  },
  {
    "source": "libs/shared/src/domain/agent.ts",
    "sourceSha256": "66724085d0ca3db4cce8507eed6e7d73a51c21d2ea0a13d29182ad9dfb480ac3",
    "dist": "libs/shared/dist/domain/agent.js",
    "distSha256": "bec2723c5157aa9f4edd155acc5ad9223bdc0baf9bc902f51dc8892213d636bd"
  },
  {
    "source": "libs/shared/src/domain/ai-rule-criteria.ts",
    "sourceSha256": "d872a09d4f5c71ffe1cf8dd957b5a32e0d53071b9af5fc7b574ddab8e9a8939e",
    "dist": "libs/shared/dist/domain/ai-rule-criteria.js",
    "distSha256": "abc3e3db1cc292ee0637d8e961c5e65f57a531b7efc9e509c42edc0216200754"
  },
  {
    "source": "libs/shared/src/domain/ai-rule-measurements.ts",
    "sourceSha256": "542f1ccdc6f8649325d2bca4785901fb57c7c0d91d624360ce3048082c81b946",
    "dist": "libs/shared/dist/domain/ai-rule-measurements.js",
    "distSha256": "ccfefbaa017dc3ab00694881fd3cc54a17c3f9cd67601c7a6c282e87fce1bb4c"
  },
  {
    "source": "libs/shared/src/domain/alert-type-scope.ts",
    "sourceSha256": "3b85121d118d9dd60d2197e63fe76a336b3a4845ada18286b9c62070e3192f11",
    "dist": "libs/shared/dist/domain/alert-type-scope.js",
    "distSha256": "549c8d4aed799923606406fd0122525855ee18312e1e072627c31b21d3735825"
  },
  {
    "source": "libs/shared/src/domain/alert-type.ts",
    "sourceSha256": "1265781bf61d8eb0b7082211b2d225ece8d951ac1a9b8fa76bc2e74eef1be1f6",
    "dist": "libs/shared/dist/domain/alert-type.js",
    "distSha256": "964bc5cb141990df2212b6570331714f0a190e33a78d62a7b4c93e901fe6d4c6"
  },
  {
    "source": "libs/shared/src/domain/alert.ts",
    "sourceSha256": "9a976bb838be5cb7c2d56bfe0e4b4189ffebc219db565c4e4b89a998a350dec6",
    "dist": "libs/shared/dist/domain/alert.js",
    "distSha256": "3f226c6891608ff9f5da8da30d945fddb62bb0b20c906eafdf0c4fc0c434c2b1"
  },
  {
    "source": "libs/shared/src/domain/camera-calibration.ts",
    "sourceSha256": "c32c316486bfb1c608d318e0195c3729771694d7022045dc908610572dd9c7ba",
    "dist": "libs/shared/dist/domain/camera-calibration.js",
    "distSha256": "becf0474ec91a8d1be97d3fcf04df4c097fffd0723963cf7c303071f15ee3442"
  },
  {
    "source": "libs/shared/src/domain/camera.ts",
    "sourceSha256": "94f39287bf56db30d62ed6997f35ef29a79a248183dacb220168b6aa5606863d",
    "dist": "libs/shared/dist/domain/camera.js",
    "distSha256": "c6c7f61e0db06848703dfacc4819b04a4c8e593c7178e4485c515425b9d1c75f"
  },
  {
    "source": "libs/shared/src/domain/capability-pack-catalog.ts",
    "sourceSha256": "e9ce28af3603bcb603109ddac6271e8e898d419ad4809fc418a9b2f054709fc5",
    "dist": "libs/shared/dist/domain/capability-pack-catalog.js",
    "distSha256": "cdf5ea00e56649a5059bc679b81029cd51fc9a69bdbc0342ea2ebdebb4519eed"
  },
  {
    "source": "libs/shared/src/domain/dashboard.ts",
    "sourceSha256": "cd13170127f62f3ee72fc17513ed329fa8d8604bd4c5168b5304523d7276da48",
    "dist": "libs/shared/dist/domain/dashboard.js",
    "distSha256": "5704dee41d066994c5e146c4675a7af6619eff11e0b9367428e42d2b86090a70"
  },
  {
    "source": "libs/shared/src/domain/delivery-outbox-hash.ts",
    "sourceSha256": "09377d8332a243002339c466294ab1eba65bdf7f8da1c6a5a71f93409b75742b",
    "dist": "libs/shared/dist/domain/delivery-outbox-hash.js",
    "distSha256": "3220dbfeebbb1b858d536625a81ebb8354cf5f1a7b5446cdb17808047ee56c2c"
  },
  {
    "source": "libs/shared/src/domain/delivery-outbox.ts",
    "sourceSha256": "ea02339449df9bc78574577a3567f749e87cc9af6fe6cf65dda57fbfe0f4f4fd",
    "dist": "libs/shared/dist/domain/delivery-outbox.js",
    "distSha256": "6769514bc359baf875c494a50ee54a9e1501885d60d3a55a772f63805d597f84"
  },
  {
    "source": "libs/shared/src/domain/enums.ts",
    "sourceSha256": "95be14c4593058e96a1dca5a73679d32ffd808254ff837de6864c3e4e983ea72",
    "dist": "libs/shared/dist/domain/enums.js",
    "distSha256": "b9ffb1d11297dd6a7ec67ac50eeb267c7fcbea5cea54fcac7ac3f15407d6f099"
  },
  {
    "source": "libs/shared/src/domain/heartbeat.ts",
    "sourceSha256": "5ca97effc67af83788e7accda3564ace0af4881dfe3b5e4b9358900b43da38d5",
    "dist": "libs/shared/dist/domain/heartbeat.js",
    "distSha256": "ebcd970ff30642e4b072461c6d2d79b5fedd7b579f2026a3f35882a7add89571"
  },
  {
    "source": "libs/shared/src/domain/history.ts",
    "sourceSha256": "cb7dee89317b0ca0159804fa12d887ac923e91c55452afde2acd9b2163903e83",
    "dist": "libs/shared/dist/domain/history.js",
    "distSha256": "d43aa81f5bc89faa359e0f97c814ba25155591ff078fbb9bfd40f8c7c9683230"
  },
  {
    "source": "libs/shared/src/domain/ids.ts",
    "sourceSha256": "2730578cbdbc398fd9dd6ac307db348662e6e415ee8b9854e9b626580340c172",
    "dist": "libs/shared/dist/domain/ids.js",
    "distSha256": "692d69a2d8e0ff578ede8d26d9dde9de0d0135458933f694fe73d4fb80bed9f8"
  },
  {
    "source": "libs/shared/src/domain/integration-providers.ts",
    "sourceSha256": "1254fb93dc1dc55e5f8aaf5dea3e470e88f65df8b2126d4ba44cc43b619ad8f6",
    "dist": "libs/shared/dist/domain/integration-providers.js",
    "distSha256": "1fdbee6ad3556014cef12a36049d68992299fba1e72ee36fae0463fdcfeee4a8"
  },
  {
    "source": "libs/shared/src/domain/livestate.ts",
    "sourceSha256": "c8971e071c2a87f5243d7372c615448db13ed8e01ea9748bb687e7e42d433c5a",
    "dist": "libs/shared/dist/domain/livestate.js",
    "distSha256": "01d05753d39b55f9baa6e79e8ab2605fc3a2c7c766b6c8560492c773bab2908e"
  },
  {
    "source": "libs/shared/src/domain/measurement-v2-flags.ts",
    "sourceSha256": "81d1b72dd4e4864c332931ed3494e3e8f35196c816f6f3bd9577c9ae3149c66b",
    "dist": "libs/shared/dist/domain/measurement-v2-flags.js",
    "distSha256": "a7fbb29b76a7f8b2b250ea00f6f25cf29420c8f36f315145da8ebeb3fda8f875"
  },
  {
    "source": "libs/shared/src/domain/measurement-v2.ts",
    "sourceSha256": "4d5ffb525c7a4942bfa3c901a25b41bf5bf28cd32f05e030278f931781fe30d4",
    "dist": "libs/shared/dist/domain/measurement-v2.js",
    "distSha256": "7ce7f5cc4233f55ded652f4dc777cfd69864d98585e0bff22a5112269af19e7b"
  },
  {
    "source": "libs/shared/src/domain/menu-projection.ts",
    "sourceSha256": "2313834ba5248e9fed80332ba10b60a1e37b0c48520e31bc96e9d8f2bf895d6a",
    "dist": "libs/shared/dist/domain/menu-projection.js",
    "distSha256": "f019fadae93420c5cbbff2bfc217945efc736d01a75ff537e007334276608d65"
  },
  {
    "source": "libs/shared/src/domain/notification-recipient.ts",
    "sourceSha256": "6ffae9962da0f7d934eb8f019543cbd90717e059f6f8a2c2ca2f3027f224ba26",
    "dist": "libs/shared/dist/domain/notification-recipient.js",
    "distSha256": "09132dd5dd95b6651b1809b3de40ef01d5b75dd697a770513c1a780d08094c0f"
  },
  {
    "source": "libs/shared/src/domain/operations-ledger.ts",
    "sourceSha256": "b65035e3f3e8bf356ac5927f5c880eab71588313938d4cd06eccd28f9085efe0",
    "dist": "libs/shared/dist/domain/operations-ledger.js",
    "distSha256": "770c94f50043c1ef3e863624727dd3acca1a89f49f64bebeaf98e2faa3c1cd1e"
  },
  {
    "source": "libs/shared/src/domain/pagination.ts",
    "sourceSha256": "86c12717e22e2d96197cec5113d32ba50b523f9e90a071f5266e265c7cd8be05",
    "dist": "libs/shared/dist/domain/pagination.js",
    "distSha256": "a0a696c9b209f7cae0f5a7cf4a81bda9a81ba352917bbfef55c702aa576cb5ba"
  },
  {
    "source": "libs/shared/src/domain/permission-catalog.ts",
    "sourceSha256": "a770114b296efb1455d602536502dd35423245eeb3241b1082ed7e77c93ad288",
    "dist": "libs/shared/dist/domain/permission-catalog.js",
    "distSha256": "37d40ca6f72460f475f6a4827e4f4f0cf94b0882a83ee486555e9b7f5f96fd73"
  },
  {
    "source": "libs/shared/src/domain/plate-text.ts",
    "sourceSha256": "25015689f8bda41298a618ce9018a9e9ad8b2488126d4f126f426cccd9bb99be",
    "dist": "libs/shared/dist/domain/plate-text.js",
    "distSha256": "d0c6009ca3ac8bc536e44607a3c2b0249c76b653fc4280de231644a292c99a16"
  },
  {
    "source": "libs/shared/src/domain/recording.ts",
    "sourceSha256": "e2cbe5089b9266c3d332bd6126110b1279fd8726c018e2958afaaaf52ef45870",
    "dist": "libs/shared/dist/domain/recording.js",
    "distSha256": "84515c8f3dd5a326832e36ab67d4b60d98defba0ac0dbce55f602e1cac020c2c"
  },
  {
    "source": "libs/shared/src/domain/redis-publisher.ts",
    "sourceSha256": "209c0c92263ef1a615a6027e499ba9180bc9bb75ff007b5bd5f757e46687a268",
    "dist": "libs/shared/dist/domain/redis-publisher.js",
    "distSha256": "d16cc428e13ead8e5b8c2dd6529bf29ae7f3334ae8616b4d3165a0299db8d82d"
  },
  {
    "source": "libs/shared/src/domain/report-contract.ts",
    "sourceSha256": "a727608553f759a98041a4c9d8325c67f52110a368103f7d24eae07df846a809",
    "dist": "libs/shared/dist/domain/report-contract.js",
    "distSha256": "c1552a57ede83f8785a3a04b883c2bd77e15c0f5de9897f6b86b49f8ebb32318"
  },
  {
    "source": "libs/shared/src/domain/report-owner-scope.ts",
    "sourceSha256": "ace8adf4689ea3f41df1a900e50229f1a8a12e1ea454407216bdf8c735920289",
    "dist": "libs/shared/dist/domain/report-owner-scope.js",
    "distSha256": "a07ce9549ee8e28ec92d033714d9a4b278e566e624f201e03f147beea47b9a08"
  },
  {
    "source": "libs/shared/src/domain/report-run-context.ts",
    "sourceSha256": "5ea3780c9115864afce69e57348a58cfccd0ff8248733872675d5c708a107a24",
    "dist": "libs/shared/dist/domain/report-run-context.js",
    "distSha256": "4f4c745a2b8a33e8865382b63944b1145c4eec4a51ed85bd67b20f32857f81d3"
  },
  {
    "source": "libs/shared/src/domain/service-pack-catalog.ts",
    "sourceSha256": "16281dbee8a1be5ea68065ca9ebb0a764647bf44f525251b43f00f9e283afc8e",
    "dist": "libs/shared/dist/domain/service-pack-catalog.js",
    "distSha256": "c9a9507542ac7410d5c432f9fb518fdb9d812a7ae3991d2f8bf68a4d1edc142d"
  },
  {
    "source": "libs/shared/src/domain/site.ts",
    "sourceSha256": "dc96fbcb2307064266bcb78f070241fc429e8c3d3ead2ff33f215195fbb0a8a4",
    "dist": "libs/shared/dist/domain/site.js",
    "distSha256": "696591751bb3f12e6a05ffc0f7f5b37bddb87eca2552836b33eb93196a61890c"
  },
  {
    "source": "libs/shared/src/domain/tenant-catalog-projection.ts",
    "sourceSha256": "2656886577ce266f312305cf9cfc545d613d292cbf9b81711fa750de6e9fdbdb",
    "dist": "libs/shared/dist/domain/tenant-catalog-projection.js",
    "distSha256": "38d1cce3c9e142963b4e65c3d9094452176d4c5dad1e5ae5cd92344d2431661d"
  },
  {
    "source": "libs/shared/src/domain/tenant-deployment-profile.ts",
    "sourceSha256": "ad6149aa4f2c240575145cb5551ae46a63c17d5e7b96819dd6cb9fda07465b3f",
    "dist": "libs/shared/dist/domain/tenant-deployment-profile.js",
    "distSha256": "cfad5dcbdc87d8594eba572bf3890ae456d3b8007803f182c6e49c84e5f6741b"
  },
  {
    "source": "libs/shared/src/domain/tenant-deployment-rendering.ts",
    "sourceSha256": "07fd3d745760b185ba72cbc8c02ea6cf7d5179a6357ed54bbe25873fc764805d",
    "dist": "libs/shared/dist/domain/tenant-deployment-rendering.js",
    "distSha256": "785d64e7bd3f67b7aa6aa9e67af202ba0de571a8a07eaa84b945f398263655c5"
  },
  {
    "source": "libs/shared/src/domain/tenant-workspace-catalog.ts",
    "sourceSha256": "7feaf1a0b944dd036012641725d70e8f8583b9fe4cc49a978bbdbbd9bfeff942",
    "dist": "libs/shared/dist/domain/tenant-workspace-catalog.js",
    "distSha256": "48abb540fd1e5ffd4b83f9a0a0878443204ea054f62c8692e081efa9ca860130"
  },
  {
    "source": "libs/shared/src/domain/timezone.ts",
    "sourceSha256": "e5fd8275494ccf6403383f7da93b832c91568308c58e7c5dc109f3032cc8cc8c",
    "dist": "libs/shared/dist/domain/timezone.js",
    "distSha256": "b9d1b4b3a795b9eed89e15358525359c06917aa4e45dc794d21a10657a95533c"
  },
  {
    "source": "libs/shared/src/domain/zone.ts",
    "sourceSha256": "879e84cbc5d435ffde61d649df61b627d4427cc93638c97f5b8ef5969dbdcfba",
    "dist": "libs/shared/dist/domain/zone.js",
    "distSha256": "6338134a978d0722e3e46fb3d27cf866aba22655dee50d28e5560ef4c30ec0d6"
  },
  {
    "source": "libs/shared/src/i18n.ts",
    "sourceSha256": "5c89b891f3f91b244bfc63b9d73ec0b0e5160a3535e171d39807f9605de8a427",
    "dist": "libs/shared/dist/i18n.js",
    "distSha256": "064d3c1fd23d238e86a82ed9c079cdd91c840916be5870435c406186cc70f93d"
  },
  {
    "source": "libs/shared/src/index.ts",
    "sourceSha256": "d51acf16ef465f1a267a83932d3a16f99b0aba29c3fbd27e021be3cb7c208548",
    "dist": "libs/shared/dist/index.js",
    "distSha256": "1c5075a10e2ee006900b99e6cecdfe476f3e3299ff3a5c6d402faf47e7fc8c73"
  },
  {
    "source": "libs/shared/src/media/connection-mode.ts",
    "sourceSha256": "10cf33d52b5b01b6504f9a44dc7b40315d20cabf2c389f66dd6c07db75f3a180",
    "dist": "libs/shared/dist/media/connection-mode.js",
    "distSha256": "73ec47b952c3e668e7c8540deca57ee61d44d6450e79fd33c0b7925a20ea1213"
  },
  {
    "source": "libs/shared/src/media/recent-routes.ts",
    "sourceSha256": "11550b8e699fb7686ecef87605280cb85d02ce26bc347ad585819119b067e243",
    "dist": "libs/shared/dist/media/recent-routes.js",
    "distSha256": "7e338f288da2786fbc1ec607027c0e3db8b8063f8756f8e82faf5d6357d2d07c"
  },
  {
    "source": "libs/shared/src/schemas/alert.ts",
    "sourceSha256": "cf54a842d8b98c4b09dee4b979e262b01077a5704230d7db83e8daa12b8bf986",
    "dist": "libs/shared/dist/schemas/alert.js",
    "distSha256": "e2b04fdbb4e3bef281fb911588beb6b22317527c017961f65171a21cc203f04f"
  },
  {
    "source": "libs/shared/src/types.ts",
    "sourceSha256": "7962a2d1a91bf8f51dafa79dc73e0b6d9282cebaac4ea2e5d1e8dd13695269b3",
    "dist": "libs/shared/dist/types.js",
    "distSha256": "d43aa81f5bc89faa359e0f97c814ba25155591ff078fbb9bfd40f8c7c9683230"
  },
  {
    "source": "libs/shared/src/wire-payloads-are-unknown.ts",
    "sourceSha256": "5fb89ebbfbf0f00d30cb117239896002b42ba1566389d6b8f41d4d1a7ed90482",
    "dist": "libs/shared/dist/wire-payloads-are-unknown.js",
    "distSha256": "b9678aaa0251358d96683cfc6e76d7cbab4e0cb492fe52d8a7231bfb76a49e1a"
  },
  {
    "source": "libs/shared/src/ws/socket-expiry.ts",
    "sourceSha256": "9bae736f940c6786c3856b764f49e4d6dfcf4bbdca46bed92498220540843b49",
    "dist": "libs/shared/dist/ws/socket-expiry.js",
    "distSha256": "ab8eafc4df48398707acecc28f162af535b83d772e5ba075b31c829b1577cef2"
  },
  {
    "source": "libs/contracts/src/ai-assignment-resolution-v1.ts",
    "sourceSha256": "212ca1ec3c3b48fb60e24fd2a44063046cbffd2fe87131e016d4af25a0d9d20b",
    "dist": "libs/contracts/dist/ai-assignment-resolution-v1.js",
    "distSha256": "883f2fb3420d0ffa745a89a79e85f657ee4d064ff1dff09f5c657924f76f93b0"
  },
  {
    "source": "libs/contracts/src/ai-scope-v1.ts",
    "sourceSha256": "88d88808f5d2036134296195cb5a9d9885a60b74a48d824926a36d13c02c5434",
    "dist": "libs/contracts/dist/ai-scope-v1.js",
    "distSha256": "4603c36c2e7ec97c6bac9b45b942f979743cbbee49dd3e3d182a4950ce6e41d0"
  },
  {
    "source": "libs/contracts/src/ai-wakeup-v1.ts",
    "sourceSha256": "22e05cd5c04059ba888f987e577ea571233c52f7fd437339da973eba711e3a86",
    "dist": "libs/contracts/dist/ai-wakeup-v1.js",
    "distSha256": "b8a1c8b39d3a1df2a5baeccd450b262dce251f3528c4de9be841b558f8de676c"
  },
  {
    "source": "libs/contracts/src/api-gateway-commands.ts",
    "sourceSha256": "5b14c30ee6157aa28e7488a6537044bd2aaf9511069b144deb2dda6e363382c9",
    "dist": "libs/contracts/dist/api-gateway-commands.js",
    "distSha256": "0781bd678006db2dc90cfae4cad8958c23ea2adf613c568e8d416e49699e1e2a"
  },
  {
    "source": "libs/contracts/src/billing-commands.ts",
    "sourceSha256": "866615d15fa0caecf01b466f5fdb89343cf7f86b6a1feb04d1bc3dffe70a82e0",
    "dist": "libs/contracts/dist/billing-commands.js",
    "distSha256": "5d3560cb5550c979d28147ceca19e4f89804a5062cac1c2c3a30e32c5224b4e3"
  },
  {
    "source": "libs/contracts/src/billing-entitlements.ts",
    "sourceSha256": "58b99cb44e5172bcdc54d4a24b969789a0794e0252771f457abafd90386a57d2",
    "dist": "libs/contracts/dist/billing-entitlements.js",
    "distSha256": "e7dff8712ca09dadcefdf3972ea16f09a46629095238c134dc62e1902d86a84c"
  },
  {
    "source": "libs/contracts/src/contract-error.ts",
    "sourceSha256": "265012a43cf69a3acdc65414bd7302a47ab91c8653c273d7047dd12c93176f5f",
    "dist": "libs/contracts/dist/contract-error.js",
    "distSha256": "f970379045499fdedbc90cd0ebfe0e88a1809926cae4a2aa38c0f1fab5bc5520"
  },
  {
    "source": "libs/contracts/src/customer-stabilization-v1-3.ts",
    "sourceSha256": "d2db26e7eeb9f1c521d59966eae13a264e15b474728b2f15de76c5ed74489d33",
    "dist": "libs/contracts/dist/customer-stabilization-v1-3.js",
    "distSha256": "5025bba99910a509241fac8cc137c8415851f993b418184ed8a04b6f75b3abb6"
  },
  {
    "source": "libs/contracts/src/device-identity-commands.ts",
    "sourceSha256": "8e1a4112404b7e3be898854c2a75c761d5d8f66dd0d12795c6647b0da9ed62e8",
    "dist": "libs/contracts/dist/device-identity-commands.js",
    "distSha256": "1c5964a04db20c59dfb55b5453f0f18dda0ec21c9529ebecea4a3625997efb95"
  },
  {
    "source": "libs/contracts/src/direct-feed-ticket.ts",
    "sourceSha256": "6ce53fccfbdeb90d7d8a00d8c2bef9da750fe60bf8d3e6c8513d91d338219148",
    "dist": "libs/contracts/dist/direct-feed-ticket.js",
    "distSha256": "a2ad16ea7ecb5bb8bb4c7c0898054b74b8d18204af525d58f0c3faf4d0c9f586"
  },
  {
    "source": "libs/contracts/src/generated/internal-command-catalog.ts",
    "sourceSha256": "c4742fad73f6e3e0fb264c5988ef47afd1c68f089104a4517d556709739924bb",
    "dist": "libs/contracts/dist/generated/internal-command-catalog.js",
    "distSha256": "23dabf403dbff3720c9d0f618ce16f52454194be82c7091fc90d367b8fbec369"
  },
  {
    "source": "libs/contracts/src/health/health-contract.ts",
    "sourceSha256": "86bb8f649b6a0461bea3769aabe31454ce1177992bd8fc05f04e640bac80f3c9",
    "dist": "libs/contracts/dist/health/health-contract.js",
    "distSha256": "15de4fa2cf1b295dc4328bee34431993e478299f48cd089b62cb6325eda187e3"
  },
  {
    "source": "libs/contracts/src/health/index.ts",
    "sourceSha256": "31affa2eeced7423499eed53cb710ad4745cc6a3fd1677232448cc01d510fd85",
    "dist": "libs/contracts/dist/health/index.js",
    "distSha256": "4791dae8612747860845c8936f743353ae4daf37bc7f5663ed2136f284ccf38a"
  },
  {
    "source": "libs/contracts/src/iam-commands.ts",
    "sourceSha256": "6f98fb4b45ce6fd2df44f3e2fbc072d4dac0d2646a261563a456600507a5abf7",
    "dist": "libs/contracts/dist/iam-commands.js",
    "distSha256": "12591758888b0b062136cdb86896a6377b9b0f593fef6c582b179114246a2a6b"
  },
  {
    "source": "libs/contracts/src/index.ts",
    "sourceSha256": "a13d120a30d59b09b4d0edd39a38d9d8a979e2994ac30f1a74fc316813c195d3",
    "dist": "libs/contracts/dist/index.js",
    "distSha256": "8c858b5ced9d129efb64d18ae6c0bff9d08a20e2a6aba977367ca0b79329a4fb"
  },
  {
    "source": "libs/contracts/src/live-readiness.ts",
    "sourceSha256": "9f17747038e5e1a2733a4c62ecb4fce989e965830585ad80cde61cae1a88a4a5",
    "dist": "libs/contracts/dist/live-readiness.js",
    "distSha256": "65d877342c5883d428eb02761b836016809b50565983b54fd944d45ef760c490"
  },
  {
    "source": "libs/contracts/src/measurement-v2-commands.ts",
    "sourceSha256": "1595a4bdd7bffb26ad80eb3e96ce00f7b71693b5970cbbdd94a356624a907c54",
    "dist": "libs/contracts/dist/measurement-v2-commands.js",
    "distSha256": "153d8a907709135fa8bb5e9beaff10418959cf41256789b264814704cdfaf7aa"
  },
  {
    "source": "libs/contracts/src/media-endpoints-v3.ts",
    "sourceSha256": "ae4a8c864818ef54fcf6449d2533eb1ea914c3cb00ad633356f6d27df48e47ce",
    "dist": "libs/contracts/dist/media-endpoints-v3.js",
    "distSha256": "64d20c6469b59c0b47a0147b8cc39f0ff03436f125af2cc186cc2ffc228018a5"
  },
  {
    "source": "libs/contracts/src/mobile-v1-p0.ts",
    "sourceSha256": "c04e5b44ce3fe48250ea3279581128fc096e8efdce70f08ddaaf86a9507fe897",
    "dist": "libs/contracts/dist/mobile-v1-p0.js",
    "distSha256": "0b1412afcd612c2dea2ed8e0d0477e80cfcbf534ba71683d2109bdcbc8c9f6da"
  },
  {
    "source": "libs/contracts/src/mobile-v1.ts",
    "sourceSha256": "239c2a8ffe8103a06c638b13460835a85a39d0eb892956db235383fc8d86c172",
    "dist": "libs/contracts/dist/mobile-v1.js",
    "distSha256": "5dd4372b473ffcb25d17cd2ce08196f53a5fbf632afd3aaf8a9f47c741724e11"
  },
  {
    "source": "libs/contracts/src/observability-boundary.ts",
    "sourceSha256": "7f64e9710b950f02b414c75871d2f02cc9ee94bf52d7c253311fb23cfc16e08b",
    "dist": "libs/contracts/dist/observability-boundary.js",
    "distSha256": "49d7f87882d3a4da90d01f9791c216cb75190af840a3286dc0886ec83a3293d8"
  },
  {
    "source": "libs/contracts/src/operations-ledger-commands.ts",
    "sourceSha256": "543e360dc5d658d3af82850d7c29d96fd83db3290b1f6b1bf31ed37db908bbf6",
    "dist": "libs/contracts/dist/operations-ledger-commands.js",
    "distSha256": "6e09881de3ffbba5344f543a1a17a8fbf36faa1ac3fa41fef2769e38b4f2e9a9"
  },
  {
    "source": "libs/contracts/src/operator-facts.ts",
    "sourceSha256": "f90d42642b856d0fbe056b3b19bb3774c560301a447641d474b30d7b086787cd",
    "dist": "libs/contracts/dist/operator-facts.js",
    "distSha256": "7013b45c38f36adda86b64be333f64151629ba829b1849b3beac8d719529b80d"
  },
  {
    "source": "libs/contracts/src/private-media.ts",
    "sourceSha256": "3e60d1240e15c46b3c589d511ce26a8d6aff89f059e5ed6e4cb8709fdda740ca",
    "dist": "libs/contracts/dist/private-media.js",
    "distSha256": "4df0d8b56223bc54ad5f081aee49f69ebea0f50712fbb731c72516aa2c2fd672"
  },
  {
    "source": "libs/contracts/src/report-artifact-access.ts",
    "sourceSha256": "90a2deed3daea7b9391de26b6cdebcdaa3af71363105b2eeb6074a647b443472",
    "dist": "libs/contracts/dist/report-artifact-access.js",
    "distSha256": "595d5ceff8fa2520d70d737d58f773cc08c926fbb19fe4dac42b60e88a7e0e89"
  },
  {
    "source": "libs/contracts/src/report-owner-summary.ts",
    "sourceSha256": "401539494d18bfcf41eb7be5ce3eec1298841b959709faee05cf099bb9e5aee2",
    "dist": "libs/contracts/dist/report-owner-summary.js",
    "distSha256": "5c70c9e20dbdb0e076e756fded3ff1837c58d02dfd66331b4b8a5340f8db378f"
  },
  {
    "source": "libs/contracts/src/rpc-envelope.ts",
    "sourceSha256": "dbba8e204dda4464b4d975e4bf5fc6d692d28609490e459de8e070165390bb7c",
    "dist": "libs/contracts/dist/rpc-envelope.js",
    "distSha256": "76420339926c0b65ccb1eba8864478c0f0b4ee1fc7fa93bcb6970bdd40ec9ffe"
  },
  {
    "source": "libs/contracts/src/tenancy-commands.ts",
    "sourceSha256": "380935c4ed0e0f5db3be1b23a0aa5c07a14fab25c503bdc61718d4a90ff604c7",
    "dist": "libs/contracts/dist/tenancy-commands.js",
    "distSha256": "7d4d554ba4f745a03c3230f869572630e052a366a52e7447fd006fb87d225568"
  },
  {
    "source": "libs/contracts/src/tenant-context.ts",
    "sourceSha256": "ba41f89da2e726880929727d0bf1dd728163b1e2a9718aca315e66427fa1aa4f",
    "dist": "libs/contracts/dist/tenant-context.js",
    "distSha256": "2b12f07dd0debed9718cc218e7df4f16cb3668e60b361908ef78a1a79f78645c"
  }
];
const priorBaselineReceipt='recipient-site-authority-before-2026-10-02T13-29-57.280Z-ccc993be-c0f3-4d60-9ad6-5ad8989e05dd.json';
const uri='mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const mode=process.argv.find(v=>v.startsWith('--mode='))?.slice(7)??'before';
assert.ok(['before','after'].includes(mode),'Unknown mode');
const selectedCase=process.argv.find(v=>v.startsWith('--case='))?.slice(7)??'all';
const afterCaseNames=['no-recipient','generation-independence','assigned-positive','wrong-site','missing-assignment','queued-withdrawal','provider-retry-withdrawal','provider-retry-authorized','queued-replacement','payload-tenant-mismatch','payload-recipient-mismatch','payload-site-forgery','payload-scope-ignored','payload-pdf-mismatch','unknown-run','all-site-run','legacy-missing-run','legacy-payload-tenant','settings-reader-recovery','settings-reader-withdrawal','emails-only-compatibility','assignment-denials'];
assert.ok(selectedCase==='all'||afterCaseNames.includes(selectedCase),'Unknown case');
const runNamespace=randomUUID(),dbName=`workflow_reports_site_${runNamespace.replaceAll('-','')}`;
const proof={status:'running',mode,runNamespace,dbName,fixturesRetained:true,cases:[],stages:[],sourceHashes:{},limitations:[
 'Prior compiled Reports baseline; all Reports JS bytes match captured fingerprints and nine core pairs match the passed R04 receipt. Changed source is contextual, not current-proof.',
 'Actual native Topology TCP and empty Alerts journal TCP determine known report site/camera scope; Analytics/LPR/Watchlist/Recordings are genuinely unreachable, summaryInput null.',
 'Synthetic topology inputs/internal owner token; no human IAM, Device Identity, PostgreSQL, Redis, mTLS or browser proof.',
 'Native PDFKit original immutable artifact and native delivery outbox are real; local Mongo object SDK leaf and capped fixture.invalid SMTP are controlled boundaries, not GCS or external delivery.',
 'Baseline native settings service persists explicit assignment after old domain email configuration because old domain drops recipientSites; actual Topology and cold assignment are independently checked. Repaired mode will use actual domain validation.'
]};
if(mode==='after') {
 proof.limitations[0]='Current repaired Reports and runtime libraries require exact reviewed source/dist hashes and fresh compiled output; prior binary fingerprints remain immutable comparison evidence only.';
 proof.limitations[4]='Actual repaired ReportsDomainService validates explicit recipientSites against actual tenant Topology before saving; no direct settings-service assignment bypass in after mode.';
}
const apps=[];let topologyConnection,topologyModels,alertRuntime;
const r=require('../lpr-effects/runtime.cjs'),{freePort}=require('../ai-sync/runtime.cjs');
const topology=file=>require(path.join(root,'services/topology/dist',file));
function tree(directory){const rows=[];const walk=d=>{for(const e of fs.readdirSync(path.join(root,d),{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(e.name.endsWith('.js'))rows.push([path.relative(directory,p).split(path.sep).join('/'),sha(fs.readFileSync(path.join(root,p)))]);}};walk(directory);rows.sort((a,b)=>a[0].localeCompare(b[0]));return{count:rows.length,sha256:sha(JSON.stringify(rows))};}
function preflight(){
 assert.ok(dbName.length<=63);
 if(mode==='after'){
  for(const row of [...currentOwnerPins,...nativeOwnerPins]){assert.equal(sha(fs.readFileSync(path.join(root,row.source))),row.sourceSha256,'Current source changed:'+row.source);assert.equal(sha(fs.readFileSync(path.join(root,row.dist))),row.distSha256,'Current dist changed:'+row.dist);assert.ok(fs.statSync(path.join(root,row.dist)).mtimeMs>=fs.statSync(path.join(root,row.source)).mtimeMs,'Current dist stale:'+row.dist);}
  proof.currentOwnerPins=currentOwnerPins;proof.nativeOwnerPins=nativeOwnerPins;proof.harnessSha256=sha(fs.readFileSync(__filename));
  proof.helpers=Object.fromEntries(['../lpr-effects/runtime.cjs','../ai-sync/runtime.cjs'].map(p=>[p,sha(fs.readFileSync(path.join(__dirname,p)))]));
  proof.priorBaselineReceipt={file:priorBaselineReceipt,sha256:sha(fs.readFileSync(path.join(__dirname,priorBaselineReceipt)))};return;
 }
 const previous=JSON.parse(fs.readFileSync(path.join(__dirname,priorReceipt),'utf8'));assert.equal(previous.status,'passed');
 for(const row of previous.sources.filter(r=>r.dist.startsWith('services/reports/')))assert.equal(priorCompiledPins[row.dist],row.distSha256,`Prior R04 report pair absent:${row.dist}`);
 for(const[file,pin]of Object.entries(priorCompiledPins))assert.equal(sha(fs.readFileSync(path.join(root,file))),pin,`Prior binary changed:${file}; baseline no longer executable`);
 for(const[d,pin]of Object.entries(priorLibraryTrees))assert.deepEqual(tree(d),pin,`Prior runtime library changed:${d}`);
 for(const row of nativeOwnerPins){assert.equal(sha(fs.readFileSync(path.join(root,row.source))),row.sourceSha256,`Native owner source changed:${row.source}`);assert.equal(sha(fs.readFileSync(path.join(root,row.dist))),row.distSha256,`Native owner dist changed:${row.dist}`);assert.ok(fs.statSync(path.join(root,row.dist)).mtimeMs>=fs.statSync(path.join(root,row.source)).mtimeMs);}
 proof.priorCompiledPins=priorCompiledPins;proof.priorLibraryTrees=priorLibraryTrees;proof.nativeOwnerPins=nativeOwnerPins;
 proof.priorReceipt={file:priorReceipt,sha256:sha(fs.readFileSync(path.join(__dirname,priorReceipt)))};
 proof.harnessSha256=sha(fs.readFileSync(__filename));
 proof.helpers=Object.fromEntries(['../lpr-effects/runtime.cjs','../ai-sync/runtime.cjs'].map(p=>[p,sha(fs.readFileSync(path.join(__dirname,p)))]));
}
function unchanged(){if(mode==='after'){for(const row of [...currentOwnerPins,...nativeOwnerPins]){assert.equal(sha(fs.readFileSync(path.join(root,row.source))),row.sourceSha256);assert.equal(sha(fs.readFileSync(path.join(root,row.dist))),row.distSha256);}for(const[p,h]of Object.entries(proof.helpers))assert.equal(sha(fs.readFileSync(path.join(__dirname,p))),h);return;}for(const[f,h]of Object.entries(priorCompiledPins))assert.equal(sha(fs.readFileSync(path.join(root,f))),h);for(const[d,h]of Object.entries(priorLibraryTrees))assert.deepEqual(tree(d),h);for(const r of nativeOwnerPins){assert.equal(sha(fs.readFileSync(path.join(root,r.source))),r.sourceSha256);assert.equal(sha(fs.readFileSync(path.join(root,r.dist))),r.distSha256);}for(const[p,h]of Object.entries(proof.helpers))assert.equal(sha(fs.readFileSync(path.join(__dirname,p))),h);}
async function assertUnserved(port){await new Promise((resolve,reject)=>{const socket=net.connect({host:'127.0.0.1',port});socket.setTimeout(2000,()=>{socket.destroy();reject(Error('Unavailable endpoint probe timed out'));});socket.once('connect',()=>{socket.destroy();reject(Error('Unavailable port unexpectedly listening'));});socket.once('error',e=>{socket.destroy();e.code==='ECONNREFUSED'?resolve():reject(e);});});}
const connections = [], owners = [];
const actualNow = Date.now.bind(Date);
function mark(stage) { proof.stages.push({ stage, at: new Date().toISOString() }); console.log(`[recipient-authority] ${stage}`); }
async function bounded(stage, action, ms = 30000) {
  let timer; mark(stage);
  try { return await Promise.race([Promise.resolve().then(action), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${stage} deadline ${ms}ms`)), ms); })]); }
  finally { clearTimeout(timer); }
}
async function atClock(now, action) { Date.now = () => now; try { return await action(); } finally { Date.now = actualNow; } }
async function connect(database = dbName, options = {}) {
  const connection = await mongoose.createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000, ...options }).asPromise();
  connections.push(connection); return connection;
}
function models(connection) {
  const actual = (name, file, exported) => connection.model(name, report(file)[exported]);
  const input = collection => connection.model(collection, new mongoose.Schema({ id: String }, { strict: false, id: false, versionKey: false }), collection);
  const alertModel = connection.model('Alerts', alert('models/alert.model').AlertSchema);
  const types = connection.model('AlertTypes', alert('models/alert-type.model').AlertTypeSchema);
  const journal = connection.model('Journal', alert('models/alerts-incident-journal.model').AlertsIncidentJournalSchema);
  const cursor = connection.model('JournalCursor', alert('models/alerts-incident-journal.model').AlertsIncidentJournalCursorSchema);
  const objectSchema = new mongoose.Schema({ key: { type: String, unique: true }, artifact: Object, bytes: Buffer }, { versionKey: false });
  const effectSchema = new mongoose.Schema({ key: { type: String, unique: true }, tenantId: String, sourceId: String, pdfSha256: String, providerMessageId: String, destination: String, mimeSha256: String }, { versionKey: false, timestamps: true });
  return { alertModel, types, journal, cursor, input,
    settings: actual('Settings', 'models/report-settings.model', 'ReportSettingsSchema'),
    runs: actual('Runs', 'models/report-run.model', 'ReportRunSchema'),
    ticks: actual('Ticks', 'models/scheduled-report-tick.model', 'ScheduledReportTickSchema'),
    jobs: actual('Jobs', 'models/delivery-job.model', 'DeliveryJobSchema'),
    attempts: actual('Attempts', 'models/delivery-attempt.model', 'DeliveryAttemptSchema'),
    events: actual('Events', 'models/report-delivery-event.model', 'ReportDeliveryEventSchema'),
    objects: connection.model('LocalObjects', objectSchema, 'fixture_local_objects'),
    effects: connection.model('LocalEffects', effectSchema, 'fixture_local_effects') };
}
function localStorage(m) {
  async function inspect(bucket, objectKey, binding, expected) {
    const row = await m.objects.findOne({ key: `${bucket}/${objectKey}` }).lean().exec();
    if (!row) return null;
    const artifact = reportArtifactSchema.parse(row.artifact);
    const bytes = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes.buffer ?? row.bytes);
    assert.equal(sha(bytes), artifact.sha256); assert.equal(bytes.length, artifact.sizeBytes);
    assert.equal(binding(artifact.rendererVersion), artifact.reportBinding);
    if (expected) assert.deepEqual(artifact, reportArtifactSchema.parse(expected));
    return { artifact, buffer: bytes };
  }
  return { isEnabled: () => true, inspectReportArtifact: inspect,
    createReportArtifact: async ({ bucket, objectKey, buffer, filename, rendererVersion, binding }) => {
      assert.equal(buffer.subarray(0, 5).toString(), '%PDF-');
      const artifact = reportArtifactSchema.parse({ bucket, objectKey, filename, rendererVersion,
        generation: randomUUID(), sha256: sha(buffer), sizeBytes: buffer.length, contentType: 'application/pdf',
        createdAt: new Date().toISOString(), reportBinding: binding(rendererVersion) });
      try { await m.objects.updateOne({ key: `${bucket}/${objectKey}` }, { $setOnInsert: { artifact, bytes: buffer } }, { upsert: true }).exec(); }
      catch (error) { if (error.code !== 11000) throw error; }
      return inspect(bucket, objectKey, binding);
    },
    // Deliberately unserved loopback label, not a claim of accessible media or a signed GCS URL.
    signReportArtifact: async artifact => `http://127.0.0.1:1/fixture-only/${artifact.sha256}` };
}

async function owner(tenantId){
 const connection=await connect(),m=models(connection);
 await Promise.all([m.settings,m.ticks,m.runs,m.jobs,m.attempts,m.events,m.objects,m.effects].map(x=>x.createIndexes()));
 const settingsConnection=await connect(dbName,{bufferCommands:false}),settingsModel=settingsConnection.model('AuthoritySettings',report('models/report-settings.model').ReportSettingsSchema);
 const settings=new ReportSettingsService(settingsModel),snapshots=new ReportSnapshotsService(m.runs),outbox=new DeliveryOutboxService(m.jobs,m.attempts,m.events);
 // Dispatch timing seam only; all persisted enqueue/claim/adapter/attempt/receipt logic is native.
 outbox.requestDrain=()=>{};
 const reports=new ReportsService(m.input('occupancy_counts'),m.alertModel,m.input('camera_live_states'),m.input('recordings'),m.input('report_agents'),m.input('report_cameras'),m.input('perimeters'),m.input('perimeter_events'),m.ticks,localStorage(m),settings,new ReportSummaryLlmService(),snapshots,undefined,outbox);
 const domain=new ReportsDomainService(settings,reports,outbox);
 const instance={connection,settingsConnection,m,settings,snapshots,outbox,reports,domain};owners.push(instance);return instance;
}
async function closeOwner(o){o.outbox.onModuleDestroy();o.reports.onModuleDestroy();if(o.settingsConnection?.readyState)await o.settingsConnection.close();if(o.connection.readyState)await o.connection.close();}
async function startOwners(){
 topologyConnection=await connect();const c=topologyConnection;
 const sites=c.model('NativeSite',topology('models/site.model').SiteSchema),cameras=c.model('NativeCamera',topology('models/camera.model').CameraSchema);
 const {TopologyDomainController}=topology('domains/topology/topology.controller'),{TopologyDomainService}=topology('domains/topology/topology.service'),{SitesService}=topology('services/sites.service'),{CamerasService}=topology('services/cameras.service');
 topologyModels={sites,cameras};await Promise.all([sites,cameras].map(x=>x.createIndexes()));
 const topo=await r.serve(TopologyDomainController,TopologyDomainService,new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites)));apps.push(topo.app);process.env.TOPOLOGY_SERVICE_PORT=String(topo.port);
 const m=models(await connect()),types=new AlertTypesService(m.types);
 await Promise.all([m.alertModel,m.journal,m.cursor].map(x=>x.createIndexes()));
 const noEffects=async()=>{throw Error('Alert effects outside recipient-site proof');};
 alertRuntime=new AppService(m.alertModel,m.input('alert_camera_copies'),m.input('zones'),m.input('agents'),types,{isEnabled:()=>false},{notify:noEffects},{},{ensureEnqueued:noEffects},undefined,new AlertsIncidentJournalService(m.journal,m.cursor));
 const {AlertsDomainController}=alert('domains/alerts/alerts.controller');
 const a=await r.serve(AlertsDomainController,AlertsDomainService,new AlertsDomainService(alertRuntime,types,{},{},{},undefined,undefined,m.alertModel,m.types));apps.push(a.app);process.env.ALERTS_SERVICE_PORT=String(a.port);
}
async function configure(o,tenantId,email,siteIds){
 const input={emails:[email],locale:'en',timezone:'UTC',schedule:{enabled:false},delivery:{email:{enabled:true,recipients:[email],useConfiguredRecipients:true,recipientSites:[{email,siteIds}]}}};
 await o.domain.reportSettingsSet({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,...input});
 // Old compiled domain omits assignment forwarding; use the genuine existing settings API, never a raw settings row.
 if(mode==='before')await o.settings.setSettings(tenantId,input);
 const saved=await o.settings.getSettings(tenantId);assert.deepEqual(saved.delivery.email.recipientSites,[{email,siteIds}]);
 return saved;
}
async function siteCase(name,assignedSite){
 const tenantId=`site-recipient-${randomUUID()}`,recipient=`${name}-${runNamespace}@fixture.invalid`,entry={name,tenantId,recipient,status:'running',expected:'Report siteA may send only to a recipient currently assigned siteA'};proof.cases.push(entry);
 await topologyModels.sites.create([{tenantId,id:'siteA',name:'Synthetic A'},{tenantId,id:'siteB',name:'Synthetic B'}]);
 await topologyModels.cameras.create([{tenantId,id:'cameraA',cameraId:'localA',siteId:'siteA',agentId:'fixture',name:'Synthetic A camera',rtspUrl:'rtsp://example.invalid/unused'},{tenantId,id:'cameraB',cameraId:'localB',siteId:'siteB',agentId:'fixture',name:'Synthetic B camera',rtspUrl:'rtsp://example.invalid/unused'}]);
 const {ClientProxyFactory,Transport}=require('@nestjs/microservices'),{firstValueFrom,timeout}=require('rxjs');
 const siteClient=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port:Number(process.env.TOPOLOGY_SERVICE_PORT)}});
 try {const siteRows=await firstValueFrom(siteClient.send({cmd:'sites.list'},{tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN}).pipe(timeout(5000)));
   assert.deepEqual(siteRows.data.map(row=>row.id).sort(),['siteA','siteB']);assert.ok(siteRows.data.every(row=>row.tenantId===tenantId));entry.nativeSites=siteRows.data;} finally {siteClient.close();}
 const o=await owner(tenantId);entry.settings=await configure(o,tenantId,recipient,[assignedSite]);
 const settingsCold=await connect();
 try {const m=models(settingsCold);entry.coldSettings=await new ReportSettingsService(m.settings).getSettings(tenantId);
   assert.deepEqual(entry.coldSettings.delivery.email.recipientSites,[{email:recipient,siteIds:[assignedSite]}]);} finally {await settingsCold.close();}
 process.env.REPORT_TENANT_CATALOG_JSON=JSON.stringify({[tenantId]:{siteName:'Synthetic report A',siteScope:'siteA',preparedFor:'Local native scope proof'}});
 const payload={tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,site:'siteA',windowMs:3600000,locale:'en',timezone:'UTC',email:false,idempotencyKey:`report-${name}-${runNamespace}`};
 const generated=await o.domain.run(payload);entry.reportId=generated.reportId;
 const original=await coldFacts(tenantId),row=await o.snapshots.readRun(tenantId,generated.reportId);
 assert.equal(original.counts.runs,1);assert.equal(original.counts.artifacts,1);assert.equal(original.counts.objects,1);assert.equal(original.counts.jobs,0);
 assert.deepEqual(row.snapshot.accessScope,{basis:'topology_owner_v1',tenantId,siteId:'siteA',cameraIds:['cameraA']});
 assert.equal(row.snapshot.template.sourceAvailability.scope,'available');assert.equal(row.snapshot.template.operatorFacts.status,'unavailable');assert.equal(row.snapshot.template.summaryInput??null,null);
 assert.ok(row.artifact);entry.original=original;entry.authoritativeScope=row.snapshot.accessScope;
 const checkpoint=smtp.metrics.messages;let response,refusal;
 try{response=await o.domain.run({...payload,email:true,recipients:[recipient]});}catch(error){refusal=errorReceipt(error);}
 await o.outbox.processDueJobs();entry.deliveryResponse=response?{reportId:response.reportId,delivery:response.delivery}:undefined;entry.refusal=refusal;
 const observed=await coldFacts(tenantId);entry.observed=observed;entry.smtpSubmissions=smtp.metrics.submissions.filter(x=>x.tenantId===tenantId);
 assert.equal(smtp.metrics.failures.length,0);assert.deepEqual(observed.runs,original.runs,'Delivery cannot rewrite frozen report/artifact');
 if(assignedSite==='siteA') {assert.equal(observed.counts.effects,1);assert.equal(entry.smtpSubmissions.length,1);assert.equal(entry.smtpSubmissions[0].pdfSha256,row.artifact.sha256);entry.status='passed';}
 else {entry.status=observed.counts.effects||smtp.metrics.messages>checkpoint?'reproduced_gap':'passed';if(entry.status==='passed')assert.ok(refusal||(response?.delivery?.email?.status==='failed'&&response?.delivery?.email?.providerAcceptanceState==='rejected')||observed.jobs.some(x=>x.providerAcceptanceState==='rejected'&&/recipient|scope|site|authoriz/i.test(x.failureReason??'')),'No SMTP alone does not prove authority refusal');}
 await closeOwner(o);return entry;
}
async function generationIndependence(){
 const name='generation-independence',tenantId='site-generation-'+randomUUID(),recipient=name+'-'+runNamespace+'@fixture.invalid';
 const entry={name,tenantId,recipient,status:'running',expected:'Native generation succeeds with committed original PDF while wrong-site delivery is independently refused with zero SMTP'};proof.cases.push(entry);
 await topologyModels.sites.create([{tenantId,id:'siteA',name:'Synthetic A'},{tenantId,id:'siteB',name:'Synthetic B'}]);
 await topologyModels.cameras.create([{tenantId,id:'cameraA',cameraId:'localA',siteId:'siteA',agentId:'fixture',name:'Synthetic A camera',rtspUrl:'rtsp://example.invalid/unused'}]);
 const o=await owner(tenantId);entry.settings=await configure(o,tenantId,recipient,['siteB']);
 process.env.REPORT_TENANT_CATALOG_JSON=JSON.stringify({[tenantId]:{siteName:'Synthetic independent generation A',siteScope:'siteA'}});
 const before={messages:smtp.metrics.messages,connections:smtp.metrics.connections};
 try {entry.generationResponse=await o.domain.run({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,site:'siteA',windowMs:3600000,locale:'en',timezone:'UTC',email:true,recipients:[recipient],idempotencyKey:name+'-'+runNamespace});}
 catch(error){entry.generationError=errorReceipt(error);}
 entry.cold=await coldFacts(tenantId);
 assert.deepEqual([entry.cold.counts.runs,entry.cold.counts.artifacts,entry.cold.counts.objects],[1,1,1]);
 const row=await o.snapshots.readRun(tenantId,entry.cold.runs[0].reportRunId);entry.authoritativeScope=row.snapshot.accessScope;
 assert.deepEqual(entry.authoritativeScope,{basis:'topology_owner_v1',tenantId,siteId:'siteA',cameraIds:['cameraA']});
 assert.equal(smtp.metrics.messages,before.messages);assert.equal(smtp.metrics.connections,before.connections);assert.equal(entry.cold.counts.effects,0);
 assert.ok(entry.generationResponse,'Committed PDF exists but native report generation request failed because delivery was refused; generation and delivery are not independent');
 assert.equal(entry.generationResponse.reportId,row.reportRunId);
 assert.notEqual(entry.generationResponse.delivery.email.status,'provider_accepted');
 assert.equal(entry.generationResponse.delivery.email.providerAcceptanceState,'rejected','Generation response must explicitly retain independent delivery refusal');
 entry.status='passed';await closeOwner(o);return entry;
}
function smtpCheckpoint(){return {messages:smtp.metrics.messages,connections:smtp.metrics.connections};}
function noSmtp(checkpoint){assert.deepEqual(smtpCheckpoint(),checkpoint,'Authority must refuse before SMTP connection or submission');assert.equal(smtp.metrics.failures.length,0);}
function nativeRequest(f,overrides={}){return {tenantId:f.tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,site:'siteA',windowMs:3600000,locale:'en',timezone:'UTC',email:false,idempotencyKey:f.entry.name+'-'+runNamespace,...overrides};}
async function settingsWrite(f,emails,assignments){
 return f.o.domain.reportSettingsSet({tenantId:f.tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,emails,locale:'en',timezone:'UTC',schedule:{enabled:false},
   delivery:{email:{enabled:emails.length>0,recipients:emails,useConfiguredRecipients:true,...(assignments===undefined?{}:{recipientSites:assignments})}}});
}
async function fixture(name,siteIds=['siteA']){
 const tenantId='site-case-'+randomUUID(),recipient=name+'-'+runNamespace+'@fixture.invalid',entry={name,tenantId,recipient,status:'running'};proof.cases.push(entry);
 await topologyModels.sites.create([{tenantId,id:'siteA',name:'Synthetic A'},{tenantId,id:'siteB',name:'Synthetic B'}]);
 await topologyModels.cameras.create([{tenantId,id:'cameraA',cameraId:'localA',siteId:'siteA',agentId:'fixture',name:'Synthetic A camera',rtspUrl:'rtsp://example.invalid/unused'},
   {tenantId,id:'cameraB',cameraId:'localB',siteId:'siteB',agentId:'fixture',name:'Synthetic B camera',rtspUrl:'rtsp://example.invalid/unused'}]);
 const f={entry,tenantId,recipient,o:await owner(tenantId)};
 entry.settings=await settingsWrite(f,[recipient],[{email:recipient,siteIds}]);
 process.env.REPORT_TENANT_CATALOG_JSON=JSON.stringify({[tenantId]:{siteName:'Synthetic native site A',siteScope:'siteA'}});
 return f;
}
async function generateOnly(f,site='siteA'){
 f.generated=await f.o.domain.run(nativeRequest(f,{site}));f.row=await f.o.snapshots.readRun(f.tenantId,f.generated.reportId);f.original=await coldFacts(f.tenantId);
 assert.deepEqual([f.original.counts.runs,f.original.counts.artifacts,f.original.counts.objects,f.original.counts.jobs,f.original.counts.effects],[1,1,1,0,0]);
 assert.ok(f.row.artifact);assert.equal(f.generated.delivery.email.status,'not_requested');
 if(site==='siteA')assert.deepEqual(f.row.snapshot.accessScope,{basis:'topology_owner_v1',tenantId:f.tenantId,siteId:'siteA',cameraIds:['cameraA']});
 f.entry.original=f.original;f.entry.authoritativeScope=f.row.snapshot.accessScope;
 return f;
}
function frozenUnchanged(f,facts){assert.deepEqual(facts.runs,f.original.runs,'Delivery must preserve original frozen facts/scope/PDF receipt');assert.equal(facts.counts.objects,1);}
function queuedAuditUnchanged(before,after){
 assert.equal(after.jobs.length,1);assert.equal(after.jobs[0].id,before.jobs[0].id);
 for(const field of ['sourceId','provider','channel','recipientHash','recipientResolvedAt','maxAttempts'])assert.deepEqual(after.jobs[0][field],before.jobs[0][field],'Stored routing audit changed:'+field);
}
function terminalRefusal(f,facts,checkpoint){
 frozenUnchanged(f,facts);assert.equal(facts.counts.effects,0);assert.equal(facts.jobs.length,1);assert.equal(facts.jobs[0].status,'retry_dead');
 assert.equal(facts.jobs[0].providerAcceptanceState,'rejected');assert.match(facts.jobs[0].failureReason,/recipient|scope|site|authoriz|original|PDF|frozen/i);noSmtp(checkpoint);
}
async function actualQueued(name,mutate){
 const f=await generateOnly(await fixture(name)),native=f.o.outbox.enqueueAndSend.bind(f.o.outbox);
 f.o.outbox.enqueueAndSend=async(input,adapter,...rest)=>{
   const next=structuredClone(input);if(mutate)await mutate(next,f);
   f.entry.enqueueInput={actualApi:'DeliveryOutboxService.enqueueAndSend',storedTenantId:next.tenantId,storedSourceId:next.sourceId,storedRecipient:next.recipient,
     originalPayloadSha256:sha(JSON.stringify(input.payload)),submittedPayloadSha256:sha(JSON.stringify(next.payload)),inputFaultOnly:Boolean(mutate)};
   return native(next,adapter,...rest);
 };
 f.queuedResponse=await f.o.domain.run(nativeRequest(f,{email:true,recipients:[f.recipient]}));f.o.outbox.enqueueAndSend=native;
 f.queued=await coldFacts(f.tenantId);f.entry.queued=f.queued;f.entry.generationResponse={reportId:f.queuedResponse.reportId,delivery:f.queuedResponse.delivery};
 assert.deepEqual([f.queued.counts.jobs,f.queued.counts.attempts,f.queued.counts.effects],[1,0,0]);assert.equal(f.queued.jobs[0].status,'queued');
 assert.equal(f.queued.jobs[0].sourceId,f.generated.reportId);frozenUnchanged(f,f.queued);return f;
}
async function replayTerminal(f,facts,now=new Date(Date.now()+3600000)){
 assert.equal((await f.o.outbox.processDueJobs(now)).processed,0);const replay=await coldFacts(f.tenantId);assert.deepEqual(replay.counts,facts.counts);frozenUnchanged(f,replay);f.entry.replay=replay;
}
async function missingAssignment(){
 const f=await generateOnly(await fixture('missing-assignment',[])),checkpoint=smtpCheckpoint();
 f.entry.response=await f.o.domain.run(nativeRequest(f,{email:true,recipients:[f.recipient]}));const facts=await coldFacts(f.tenantId);f.entry.final=facts;
 assert.equal(f.entry.response.reportId,f.generated.reportId);assert.equal(f.entry.response.delivery.email.status,'failed');assert.equal(f.entry.response.delivery.email.providerAcceptanceState,'rejected');
 frozenUnchanged(f,facts);assert.equal(facts.counts.jobs,0);assert.equal(facts.counts.effects,0);noSmtp(checkpoint);f.entry.status='passed';
}
async function noRecipient(){
 const f=await fixture('no-recipient');
 await settingsWrite(f,[],[]);
 const initial=await coldFacts(f.tenantId),checkpoint=smtpCheckpoint();
 assert.deepEqual([initial.counts.runs,initial.counts.objects,initial.counts.jobs,initial.counts.effects],[0,0,0,0]);
 const refuse=async(payload)=>{
  let refusal;try{await f.o.domain.run(payload);}catch(error){refusal=errorReceipt(error);}
  assert.equal(refusal?.status,400,'No-recipient email request must fail validation before generating or sending');
  assert.match(refusal.message,/configured recipient/i);return refusal;
 };
 f.entry.initialRefusal=await refuse(nativeRequest(f,{email:true}));
 assert.deepEqual(await coldFacts(f.tenantId),initial);noSmtp(checkpoint);
 await generateOnly(f);
 await closeOwner(f.o);f.o=await owner(f.tenantId);
 f.entry.coldSettings=await f.o.settings.getSettings(f.tenantId);
 assert.deepEqual(f.entry.coldSettings.emails,[]);
 f.entry.existingArtifactRefusal=await refuse(nativeRequest(f,{email:true}));
 f.entry.explicitEmptyRefusal=await refuse(nativeRequest(f,{email:true,recipients:[],delivery:{email:{enabled:true,useConfiguredRecipients:false}}}));
 const final=await coldFacts(f.tenantId);f.entry.final=final;
 frozenUnchanged(f,final);assert.deepEqual(final,f.original);noSmtp(checkpoint);f.entry.status='passed';
}
async function withdrawalCase(name,replacement=false){
 const f=await actualQueued(name),next='replacement-'+randomUUID()+'@fixture.invalid',checkpoint=smtpCheckpoint();
 f.entry.changedSettings=await settingsWrite(f,replacement?[next]:[f.recipient],replacement?[{email:next,siteIds:['siteA']}]:[]);
 await closeOwner(f.o);f.o=await owner(f.tenantId);
 const drained=await f.o.outbox.processDueJobs(),facts=await coldFacts(f.tenantId);f.entry.drain=drained;f.entry.final=facts;
 assert.equal(drained.processed,1);queuedAuditUnchanged(f.queued,facts);terminalRefusal(f,facts,checkpoint);
 assert.ok(!facts.effects.some(row=>row.destination===next),'Original job cannot redirect to replacement');await replayTerminal(f,facts);f.entry.status='passed';
}
async function providerRetryCase(name,withdrawn){
 const f=await actualQueued(name);smtp.rejectOnce.add(f.recipient);
 const first=await f.o.outbox.processDueJobs(),failed=await coldFacts(f.tenantId);f.entry.firstProviderDrain={first,failed};
 assert.equal(first.processed,1);assert.equal(failed.jobs[0].status,'retry_scheduled');assert.equal(failed.jobs[0].providerAcceptanceState,'rejected');assert.equal(failed.counts.effects,0);assert.equal(failed.counts.attempts,1);frozenUnchanged(f,failed);
 const due=new Date(new Date(failed.jobs[0].retryAfter).getTime()+1);assert.ok(Number.isFinite(due.getTime()));const checkpoint=smtpCheckpoint();
 if(withdrawn)f.entry.withdrawal=await settingsWrite(f,[f.recipient],[]);
 await closeOwner(f.o);f.o=await owner(f.tenantId);
 assert.equal((await f.o.outbox.processDueJobs(new Date(due.getTime()-2))).processed,0);noSmtp(checkpoint);
 const resumed=await f.o.outbox.processDueJobs(due),facts=await coldFacts(f.tenantId);f.entry.resumed={resumed,facts};assert.equal(resumed.processed,1);queuedAuditUnchanged(f.queued,facts);frozenUnchanged(f,facts);assert.equal(facts.counts.attempts,2);
 if(withdrawn)terminalRefusal(f,facts,checkpoint);
 else {assert.equal(facts.jobs[0].status,'sent');assert.equal(facts.jobs[0].providerAcceptanceState,'accepted');assert.equal(facts.counts.effects,1);assert.equal(facts.effects[0].pdfSha256,f.row.artifact.sha256);assert.equal(facts.effects[0].destination,f.recipient);assert.equal(smtp.metrics.messages,checkpoint.messages+1);}
 await replayTerminal(f,facts,new Date(due.getTime()+3600000));f.entry.status='passed';
}
async function payloadCase(name){
 const f=await actualQueued(name,async(input,f)=>{
   if(name==='payload-tenant-mismatch')input.payload.tenantId='foreign-'+randomUUID();
   if(name==='legacy-payload-tenant')delete input.payload.tenantId;
   if(name==='payload-recipient-mismatch'){
     const other='other-'+randomUUID()+'@fixture.invalid';await settingsWrite(f,[f.recipient,other],[{email:f.recipient,siteIds:['siteA']},{email:other,siteIds:['siteA']}]);input.payload.to=other;
   }
   if(name==='payload-site-forgery'){
     await settingsWrite(f,[f.recipient],[{email:f.recipient,siteIds:['siteB']}]);input.payload.site='siteB';input.payload.cameraIds=['cameraB'];input.payload.reportRunId='caller-siteB-assertion';
   }
   if(name==='payload-scope-ignored'){input.payload.site='siteB';input.payload.cameraIds=['cameraB'];input.payload.reportRunId='caller-unknown-report';input.payload.sourceId='caller-unknown-source';}
   if(name==='payload-pdf-mismatch'){const bytes=Buffer.from(input.payload.attachments[0].contentBase64,'base64');bytes[bytes.length-8]^=1;input.payload.attachments[0].contentBase64=bytes.toString('base64');}
 });
 await closeOwner(f.o);f.o=await owner(f.tenantId);const checkpoint=smtpCheckpoint();const drained=await f.o.outbox.processDueJobs(),facts=await coldFacts(f.tenantId);f.entry.drain=drained;f.entry.final=facts;
 assert.equal(drained.processed,1);queuedAuditUnchanged(f.queued,facts);frozenUnchanged(f,facts);
 if(['payload-scope-ignored','legacy-payload-tenant'].includes(name)){
   assert.equal(facts.jobs[0].status,'sent');assert.equal(facts.jobs[0].providerAcceptanceState,'accepted');assert.equal(facts.counts.effects,1);assert.equal(facts.effects[0].sourceId,f.generated.reportId);assert.equal(facts.effects[0].destination,f.recipient);assert.equal(facts.effects[0].pdfSha256,f.row.artifact.sha256);assert.equal(smtp.metrics.messages,checkpoint.messages+1);
 }else terminalRefusal(f,facts,checkpoint);
 await replayTerminal(f,facts);f.entry.status='passed';
}
async function originalPayload(f){
 const object=await f.o.m.objects.findOne({key:f.row.artifact.bucket+'/'+f.row.artifact.objectKey}).lean();assert.ok(object);
 const bytes=Buffer.isBuffer(object.bytes)?object.bytes:Buffer.from(object.bytes.buffer??object.bytes);assert.equal(sha(bytes),f.row.artifact.sha256);
 return {tenantId:f.tenantId,from:'sender@fixture.invalid',to:f.recipient,subject:'Native original report fixture',text:'Native committed PDF input seam',
   attachments:[{filename:f.row.artifact.filename,contentType:'application/pdf',contentBase64:bytes.toString('base64')}],reportArtifact:{filename:f.row.artifact.filename,contentType:'application/pdf'}};
}
async function unknownScopeCase(name){
 const f=await generateOnly(await fixture(name),name==='all-site-run'?'all':'siteA');
 if(name==='all-site-run')assert.equal(f.row.snapshot.accessScope,undefined);
 const payload=await originalPayload(f),sourceId=name==='all-site-run'?f.generated.reportId:name==='legacy-missing-run'?'legacy-attachment.pdf':'missing-'+randomUUID();
 if(name==='legacy-missing-run')delete payload.tenantId;
 const checkpoint=smtpCheckpoint();const adapter=f.o.reports.createReportEmailAdapter({host:process.env.SMTP_HOST,user:process.env.SMTP_USER,pass:process.env.SMTP_PASS,from:process.env.SMTP_FROM});
 const job=await f.o.outbox.enqueueAndSend({tenantId:f.tenantId,sourceDomain:'reports',sourceId,recipient:f.recipient,channel:'email',provider:'smtp',idempotencyKey:name+'-'+runNamespace,payload},adapter);
 f.entry.producerFault={actualApi:'DeliveryOutboxService.enqueueAndSend',sourceId,originalAttachmentSha256:f.row.artifact.sha256,historicalRowsSeeded:false};
 const queued=await coldFacts(f.tenantId);assert.equal(queued.jobs.length,1);assert.equal(String(job._id),queued.jobs[0].id);
 await closeOwner(f.o);f.o=await owner(f.tenantId);const drained=await f.o.outbox.processDueJobs(),facts=await coldFacts(f.tenantId);f.entry.drain=drained;f.entry.final=facts;
 assert.equal(drained.processed,1);terminalRefusal(f,facts,checkpoint);queuedAuditUnchanged(queued,facts);await replayTerminal(f,facts);f.entry.status='passed';
}
async function settingsRecovery(name,withdrawn){
 const f=await actualQueued(name),checkpoint=smtpCheckpoint();assert.notEqual(f.o.settingsConnection,f.o.connection);assert.equal(f.o.settingsConnection.config.bufferCommands,false);
 await f.o.settingsConnection.close();assert.equal(f.o.settingsConnection.readyState,0);assert.equal(f.o.connection.readyState,1);
 const first=await f.o.outbox.processDueJobs(),failed=await coldFacts(f.tenantId);f.entry.lookupFailure={first,failed,closed:'separate settings reader only',outboxConnectionStillOpen:true};
 assert.equal(first.processed,1);assert.equal(failed.jobs[0].status,'retry_scheduled');assert.equal(failed.jobs[0].failureReason,'Report recipient authorization lookup unavailable');assert.equal(failed.counts.effects,0);assert.equal(failed.counts.attempts,1);assert.ok(failed.jobs[0].attemptCount<failed.jobs[0].maxAttempts);noSmtp(checkpoint);frozenUnchanged(f,failed);
 const due=new Date(new Date(failed.jobs[0].retryAfter).getTime()+1);assert.ok(Number.isFinite(due.getTime()));assert.equal((await f.o.outbox.processDueJobs(new Date(due.getTime()-2))).processed,0);noSmtp(checkpoint);
 await closeOwner(f.o);f.o=await owner(f.tenantId);if(withdrawn)f.entry.withdrawal=await settingsWrite(f,[f.recipient],[]);
 const resumed=await f.o.outbox.processDueJobs(due),facts=await coldFacts(f.tenantId);f.entry.restored={resumed,facts};assert.equal(resumed.processed,1);assert.equal(facts.counts.attempts,2);queuedAuditUnchanged(f.queued,facts);frozenUnchanged(f,facts);
 if(withdrawn)terminalRefusal(f,facts,checkpoint);else {assert.equal(facts.jobs[0].status,'sent');assert.equal(facts.jobs[0].providerAcceptanceState,'accepted');assert.equal(facts.counts.effects,1);assert.equal(facts.effects[0].destination,f.recipient);assert.equal(facts.effects[0].pdfSha256,f.row.artifact.sha256);assert.equal(smtp.metrics.messages,checkpoint.messages+1);}
 await replayTerminal(f,facts,new Date(due.getTime()+3600000));f.entry.status='passed';
}
async function emailsCompatibility(){
 const f=await fixture('emails-only-compatibility'),newEmail='new-'+randomUUID()+'@fixture.invalid',checkpoint=smtpCheckpoint();
 const kept=await f.o.domain.reportSettingsSet({tenantId:f.tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,emails:[f.recipient]});
 assert.deepEqual(kept.delivery.email.recipientSites,[{email:f.recipient,siteIds:['siteA']}]);
 const added=await f.o.domain.reportSettingsSet({tenantId:f.tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,emails:[f.recipient,newEmail]});
 assert.deepEqual(added.delivery.email.recipientSites,[{email:f.recipient,siteIds:['siteA']}]);assert.ok(!added.delivery.email.recipientSites.some(row=>row.email===newEmail));
 const removed=await f.o.domain.reportSettingsSet({tenantId:f.tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,emails:[newEmail]});assert.deepEqual(removed.delivery.email.recipientSites,[]);
 await closeOwner(f.o);f.o=await owner(f.tenantId);const cold=await f.o.settings.getSettings(f.tenantId);assert.deepEqual(cold.delivery.email.recipientSites,[]);assert.deepEqual(cold.emails,[newEmail]);
 const facts=await coldFacts(f.tenantId);assert.equal(facts.counts.runs,0);assert.equal(facts.counts.jobs,0);assert.equal(facts.counts.effects,0);noSmtp(checkpoint);f.entry.transitions={kept,added,removed,cold};f.entry.status='passed';
}
async function assignmentDenials(){
 const f=await fixture('assignment-denials'),foreignTenant='foreign-sites-'+randomUUID(),foreignSite='foreign-site-'+randomUUID();
 await topologyModels.sites.create({tenantId:foreignTenant,id:foreignSite,name:'Unrelated tenant-only site'});
 const baseline=await f.o.settings.getSettings(f.tenantId),facts=await coldFacts(f.tenantId),checkpoint=smtpCheckpoint();f.entry.denials=[];
 for(const [name,siteIds,token,email] of [['all-site',['all'],process.env.INTERNAL_SERVICE_TOKEN,f.recipient],['unknown-site',['not-a-site'],process.env.INTERNAL_SERVICE_TOKEN,f.recipient],['foreign-site',[foreignSite],process.env.INTERNAL_SERVICE_TOKEN,f.recipient],['unconfigured-email',['siteA'],process.env.INTERNAL_SERVICE_TOKEN,'unconfigured@fixture.invalid'],['wrong-internal-token',['siteA'],'wrong-token',f.recipient]]){
   let refusal;try{await f.o.domain.reportSettingsSet({tenantId:f.tenantId,internalToken:token,emails:[f.recipient],delivery:{email:{enabled:true,recipients:[f.recipient],recipientSites:[{email,siteIds}]}}});}catch(error){refusal=errorReceipt(error);}
   assert.ok(refusal,'Actual assignment validator must refuse '+name);f.entry.denials.push({name,refusal});assert.deepEqual(await f.o.settings.getSettings(f.tenantId),baseline);assert.deepEqual(await coldFacts(f.tenantId),facts);noSmtp(checkpoint);
 }
 const foreignRead=new ReportSettingsService(f.o.m.settings);assert.deepEqual((await foreignRead.getSettings(foreignTenant)).emails,[]);f.entry.status='passed';
}
async function main(){
 preflight();
 process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TOKEN=randomUUID();process.env.INTERNAL_SERVICE_TLS_ENABLED='false';
 process.env.REPORTS_INCIDENT_SOURCE_MODE='legacy';process.env.REPORT_SUMMARY_LLM_ENABLED='false';process.env.REPORT_RENDERER='pdfkit';process.env.GCS_REPORTS_BUCKET=`fixture-site-${runNamespace}`;
 for(const k of ['INTERNAL_SERVICE_TOKEN_FILE','REDIS_URL','REDIS_URL_FILE','REPORT_TENANT_CATALOG_SOURCE','REPORTS_GATEWAY_BASE_URL','SMTP_USER_FILE','SMTP_PASS_FILE'])delete process.env[k];
 for(const x of ['TOPOLOGY','ALERTS','ANALYTICS','LPR','WATCHLIST','RECORDINGS']){process.env[`${x}_SERVICE_HOST`]='127.0.0.1';process.env[`${x}_SERVICE_TLS_ENABLED`]='false';}
 const unavailable=await freePort();for(const x of ['ANALYTICS','LPR','WATCHLIST','RECORDINGS'])process.env[`${x}_SERVICE_PORT`]=String(unavailable);
 smtp=await bounded('loopback SMTP',startSmtp);process.env.SMTP_HOST='127.0.0.1';process.env.SMTP_PORT=String(smtp.port);process.env.SMTP_SECURE='false';process.env.SMTP_USER=`fixture-${randomUUID()}`;process.env.SMTP_PASS=randomUUID();process.env.SMTP_FROM='sender@fixture.invalid';
 await bounded('native Topology and empty Alerts',startOwners);await assertUnserved(unavailable);
 if(mode==='before')for(const args of [['wrong-site','siteB'],['assigned-positive','siteA']].filter(args=>selectedCase==='all'||selectedCase===args[0]))await bounded(args[0],()=>siteCase(...args),60000);
 else for(const name of afterCaseNames.filter(name=>selectedCase==='all'||selectedCase===name)){
   const action=()=>name==='no-recipient'?noRecipient():name==='generation-independence'?generationIndependence():name==='assigned-positive'?siteCase(name,'siteA'):name==='wrong-site'?siteCase(name,'siteB'):
     name==='missing-assignment'?missingAssignment():name==='queued-withdrawal'||name==='queued-replacement'?withdrawalCase(name,name==='queued-replacement'):
     name==='provider-retry-withdrawal'||name==='provider-retry-authorized'?providerRetryCase(name,name==='provider-retry-withdrawal'):
     name.startsWith('payload-')||name==='legacy-payload-tenant'?payloadCase(name):['unknown-run','all-site-run','legacy-missing-run'].includes(name)?unknownScopeCase(name):
     name.startsWith('settings-reader-')?settingsRecovery(name,name==='settings-reader-withdrawal'):name==='emails-only-compatibility'?emailsCompatibility():assignmentDenials();
   try{await bounded(name,action,90000);}
   catch(error){const entry=proof.cases.at(-1);entry.status='failed_oracle';entry.failure={...errorReceipt(error),stage:proof.stages.at(-1)?.stage,stack:String(error.stack).split('\n').slice(0,6)};
     try{entry.coldFailure=await coldFacts(entry.tenantId);}catch(readError){entry.coldFailureError=errorReceipt(readError);}break;}
   finally {for(const o of owners)if(o.connection.readyState)await closeOwner(o);}
 }
 if(mode==='after'&&selectedCase==='all'&&proof.cases.every(x=>x.status==='passed')){
   assert.equal(proof.cases.length,afterCaseNames.length);assert.equal(smtp.metrics.messages,7);assert.equal(smtp.metrics.accepted,5);assert.equal(smtp.metrics.rejected,2);
 }
 unchanged();proof.status=proof.cases.every(x=>x.status==='passed')?'passed':'reproduced_gap';
}

async function coldFacts(tenantId) {
  const connection = await connect(), m = models(connection);
    const [runs, ticks, jobs, attempts, effects, events] = await Promise.all([
    m.runs.find({ tenantId }).sort({ reportRunId: 1 }).lean(), m.ticks.find({ tenantId }).lean(), m.jobs.find({ tenantId }).lean(),
    m.attempts.find({ tenantId }).lean(), m.effects.find({ tenantId }).lean(), m.events.find({ tenantId }).lean() ]);
  const objects = await m.objects.find({ 'artifact.objectKey': { $in: runs.map(row => row.artifact?.objectKey).filter(Boolean) } }).lean();
  await connection.close();
  return { counts: { runs: runs.length, artifacts: runs.filter(row => row.artifact).length, objects: objects.length,
    ticks: ticks.length, jobs: jobs.length, attempts: attempts.length, effects: effects.length, lifecycleEvents: events.length },
    runs: runs.map(row => ({ reportRunId: row.reportRunId, scope: JSON.parse(row.scope), snapshotSha256: sha(JSON.stringify(row.snapshot)),
      frozenWindow: { from: row.snapshot.template.meta.runContext.from, to: row.snapshot.template.meta.runContext.to },
      sourceAudit: row.snapshot.template?.incidentFacts?.sourceAudit, sourceAvailability: row.snapshot.template?.sourceAvailability,
      artifact: row.artifact, summarySaved: typeof row.summary === 'string' })),
    ticks: ticks.map(row => ({ tickKey: row.tickKey, completedAt: row.completedAt, claimExpiresAt: row.claimExpiresAt, claimToken: row.claimToken })),
    jobs: jobs.map(row => ({ id: String(row._id), sourceId: row.sourceId, status: row.status, attemptCount: row.attemptCount,
      provider: row.provider, channel: row.channel, recipientHash: row.recipientHash, recipientResolvedAt: row.recipientResolvedAt,
      queuedDestination: row.payload?.to, payloadSha256: row.payload ? sha(JSON.stringify(row.payload)) : undefined,
      retryAfter: row.retryAfter, failureReason: row.failureReason,maxAttempts:row.maxAttempts,
      providerAcceptanceState: row.providerAcceptanceState, providerMessageId: row.providerMessageId, claimExpiresAt: row.claimExpiresAt })),
    effects: effects.map(row => ({ sourceId: row.sourceId, pdfSha256: row.pdfSha256, providerMessageId: row.providerMessageId,
      destination: row.destination, mimeSha256: row.mimeSha256 })) };
}

let smtp;
async function startSmtp() {
  const connection = await connect(), m = models(connection), sockets = new Set(), rejectOnce = new Set();
  await m.effects.createIndexes();
  const metrics = { connections: 0, messages: 0, accepted: 0, rejected: 0, cap: mode==='after'?12:4, submissions: [], failures: [] };
  const server = net.createServer(socket => {
    if (++metrics.connections > 24 || sockets.size >= 4) return socket.end('421 fixture connection cap\r\n');
    sockets.add(socket); socket.once('close', () => sockets.delete(socket)); socket.on('error', () => {});
    socket.setTimeout(15000, () => socket.destroy()); socket.write('220 localhost recipient fixture\r\n');
    let buffer = '', data = false, busy = false, recipients = [];
    async function accept(message) {
      assert.equal(recipients.length, 1); const destination = recipients[0];
      assert.match(destination, /@fixture\.invalid$/);
      assert.ok(++metrics.messages <= metrics.cap, 'SMTP message cap exceeded');
      const part = message.split(/\r\n--[^\r\n]+\r\n/).find(value => /Content-Type:\s*application\/pdf/i.test(value));
      assert.ok(part, 'Real SMTP MIME must contain the actual report PDF attachment');
      const encoded = part.slice(part.indexOf('\r\n\r\n') + 4).split(/\r\n--/)[0].replace(/\s/g, '');
      const bytes = Buffer.from(encoded, 'base64'), pdfSha256 = sha(bytes);
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      const rows = await m.runs.find({ 'artifact.sha256': pdfSha256 }).lean().exec();
      assert.equal(rows.length, 1, 'SMTP receives the committed actual owner PDF, not a fabricated attachment');
      metrics.submissions.push({ destination, tenantId: rows[0].tenantId, sourceId: rows[0].reportRunId, pdfSha256 });
      if (rejectOnce.delete(destination)) { metrics.rejected++; socket.write('451 fixture temporary outage before acceptance\r\n'); return; }
      const providerMessageId = /^Message-ID:\s*([^\r\n]+)/im.exec(message)?.[1]; assert.ok(providerMessageId);
      await m.effects.create({ key: randomUUID(), tenantId: rows[0].tenantId, sourceId: rows[0].reportRunId,
        pdfSha256, providerMessageId, destination, mimeSha256: sha(message) });
      metrics.accepted++; socket.write('250 accepted-loopback-fixture\r\n');
    }
    function pump() {
      if (busy) return;
      if (Buffer.byteLength(buffer) > 512 * 1024) { metrics.failures.push('SMTP input byte cap exceeded'); return socket.destroy(); }
      if (data) {
        const end = buffer.indexOf('\r\n.\r\n'); if (end < 0) return;
        const message = buffer.slice(0, end).replace(/\r\n\.\./g, '\r\n.'); buffer = buffer.slice(end + 5); data = false; busy = true;
        accept(message).catch(error => { metrics.failures.push(String(error.message).slice(0, 300)); socket.end('550 fixture validation failed\r\n'); })
          .finally(() => { recipients = []; busy = false; pump(); }); return;
      }
      while (buffer.includes('\r\n')) {
        const end = buffer.indexOf('\r\n'), line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        if (/^EHLO/i.test(line)) socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH PLAIN/i.test(line)) socket.write('235 authenticated-local-fixture\r\n'); // Never log AUTH data.
        else if (/^MAIL FROM:/i.test(line)) { recipients = []; socket.write('250 ok\r\n'); }
        else if (/^RCPT TO:/i.test(line)) {
          const destination = /^RCPT TO:<([^>]+)>/i.exec(line)?.[1]?.toLowerCase();
          if (!destination || !/@fixture\.invalid$/.test(destination) || recipients.length) socket.write('550 fixture destination refused\r\n');
          else { recipients.push(destination); socket.write('250 ok\r\n'); }
        } else if (/^DATA$/i.test(line)) { data = true; socket.write('354 end with dot\r\n'); pump(); return; }
        else if (/^QUIT$/i.test(line)) { socket.end('221 goodbye\r\n'); return; }
        else if (/^RSET$/i.test(line)) { recipients = []; socket.write('250 ok\r\n'); }
        else socket.write('250 ok\r\n');
      }
    }
    socket.on('data', chunk => { buffer += chunk.toString(); pump(); });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { metrics, rejectOnce, port: server.address().port,
    close: async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); await connection.close(); } };
}
function errorReceipt(error) {
  return { name: error.name, status: typeof error.getStatus === 'function' ? error.getStatus() : undefined,
    message: String(error.message).slice(0, 500),retryable:typeof error.retryable==='boolean'?error.retryable:undefined };
}

const watchdog=setTimeout(()=>{proof.status='deadline_failed';fs.writeFileSync(path.join(__dirname,`recipient-site-authority-${mode}-${runNamespace}.json`),JSON.stringify(proof,null,2));process.exit(1);},mode==='after'?600000:180000);watchdog.unref();
main().catch(error=>{proof.status='failed_setup_or_oracle';proof.failure={...errorReceipt(error),stage:proof.stages.at(-1)?.stage,stack:String(error.stack).split('\n').slice(0,6)};}).finally(async()=>{
 Date.now=actualNow;
 for(const o of owners)if(o.connection.readyState)try{await closeOwner(o);}catch(e){(proof.cleanupErrors??=[]).push(e.message);}
 alertRuntime?.topologyClient?.close();for(const app of apps.reverse())try{await app.close();}catch(e){(proof.cleanupErrors??=[]).push(e.message);}
 if(smtp){proof.smtp=smtp.metrics;await smtp.close();}for(const c of connections)if(c.readyState)await c.close();clearTimeout(watchdog);
 proof.finishedAt=new Date().toISOString();const filename=`recipient-site-authority-${mode}-${proof.finishedAt.replaceAll(':','-')}-${runNamespace}.json`;fs.writeFileSync(path.join(__dirname,filename),JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify({status:proof.status,receipt:filename,cases:proof.cases.map(({name,status})=>({name,status}))}));if(proof.status!=='passed')process.exitCode=1;
});
