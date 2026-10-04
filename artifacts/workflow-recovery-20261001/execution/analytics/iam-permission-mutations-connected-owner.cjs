'use strict';
// Native signed cache hits, real binding withdrawals/Redis stream and disconnected subscriber fail closed.
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const mongoose = require('mongoose');
const { NestFactory } = require('@nestjs/core');
const { Module } = require('@nestjs/common');
const { Reflector } = require('@nestjs/core');
const { I18nModule, I18nJsonLoader } = require('nestjs-i18n');
const { Transport, ClientProxyFactory } = require('@nestjs/microservices');
const { firstValueFrom, timeout, tap } = require('rxjs');

const root = path.resolve(__dirname, '../../../..');
const fixturePath = path.join(__dirname, '..', 'reports', 'r3-r4-real-owner.json');
const sourcePins = [
  ['topology', 'models/site.model'], ['topology', 'models/camera.model'],
  ['topology', 'models/agent.model'], ['topology', 'models/zone.model'],
  ['topology', 'models/camera-calibration.model'], ['topology', 'models/camera-calibration-frame.model'],
  ['topology', 'models/ai-rule-criteria.model'], ['topology', 'models/topology-sync-event.model'],
  ['topology', 'models/sync-counter.model'], ['topology', 'models/camera-calibration-readiness.model'],
  ['topology', 'models/site-operator-fact-configuration.model'],
  ['topology', 'services/topology-sync-outbox.service'], ['topology', 'services/sites.service'],
  ['topology', 'services/cameras.service'], ['topology', 'services/camera-calibration-frames.service'],
  ['topology', 'services/ai-rule-criteria.service'], ['topology', 'services/camera-calibrations.service'],
  ['topology', 'services/camera-calibration-readiness.service'],
  ['topology', 'services/derived-measurement-configuration.service'],
  ['topology', 'services/site-operator-fact-configuration.service'],
  ['topology', 'domains/topology/topology.service'], ['topology', 'domains/topology/topology.controller'],
  ['topology', 'domains/topology/site-operator-fact-configuration.controller'],
  ['analytics', 'config/analytics-database'], ['analytics', 'models/perimeter.model'],
  ['analytics', 'models/perimeter-event.model'], ['analytics', 'services/analytics.service'],
  ['analytics', 'domains/analytics/analytics.service'],
  ['analytics', 'domains/analytics-core/analytics-core.controller'],
  ['analytics', 'operator-facts/operator-fact.controller'],
  ['analytics', 'operator-facts/topology-operator-fact-runtime'],
  ['analytics', 'operator-facts/topology-operator-fact-configuration.owner'],
  ['analytics', 'operator-facts/operator-fact-site-reader'],
  ['analytics', 'operator-facts/operator-fact-mongo-owner'],
  ['analytics', 'operator-facts/fact-query-core'],
  ['analytics', 'operator-facts/occupancy-correction.store'],
  ['analytics', 'operator-facts/crossing-progress.store'],
  ['analytics', 'operator-facts/crossing-coverage.owner'],
  ['analytics', 'operator-facts/site-estimate-history-reader'],
  ['analytics', 'operator-first/exact-crossing-bridge-adapter'],
  ['analytics', 'operator-first/exact-crossing-ledger'],
];
sourcePins.push(['topology', 'http-rpc-exception.filter'],['analytics', 'http-rpc-exception.filter'],['api-gateway', 'api/analytics/analytics.controller'],['api-gateway', 'api/analytics/analytics.service'],['api-gateway', 'api/lpr/lpr-authority-routing.service'],['api-gateway', 'auth/device-mtls-identity'],['api-gateway', 'auth/device-mtls.guard'],['api-gateway', 'auth/iam-authorization-cache'],['api-gateway', 'auth/iam-authorization-revocation-subscriber.service'],['api-gateway', 'auth/iam-authorization.metrics'],['api-gateway', 'auth/internal-or-service-client-media-ingest.guard'],['api-gateway', 'auth/internal-service.guard'],['api-gateway', 'auth/legal-acceptance.guard'],['api-gateway', 'auth/live-transcoder-internal.guard'],['api-gateway', 'auth/mtls-certificate-status.service'],['api-gateway', 'auth/oidc.guard'],['api-gateway', 'auth/permission-aliases'],['api-gateway', 'auth/permissions-resolver.service'],['api-gateway', 'auth/permissions.decorator'],['api-gateway', 'auth/permissions.guard'],['api-gateway', 'auth/revocations-resolver.service'],['api-gateway', 'auth/roles.decorator'],['api-gateway', 'auth/roles.guard'],['api-gateway', 'auth/service-client-mtls-identity'],['api-gateway', 'auth/service-client-principal.guard'],['api-gateway', 'auth/tenant-state-ws-gate'],['api-gateway', 'auth/tenant-state'],['api-gateway', 'auth/tenant.decorator'],['api-gateway', 'auth/types'],['api-gateway', 'common/audit-redaction'],['api-gateway', 'common/delivery-proof-sanitization'],['api-gateway', 'common/internal-fetch'],['api-gateway', 'common/internal-payload'],['api-gateway', 'common/internal-rpc-client'],['api-gateway', 'common/internal-service-jwt'],['api-gateway', 'common/internal-tcp-client'],['api-gateway', 'common/log-sanitization'],['api-gateway', 'common/metrics-endpoint'],['api-gateway', 'common/metrics'],['api-gateway', 'common/mqtt-bridge-target-policy'],['api-gateway', 'common/outbound-target-policy'],['api-gateway', 'common/owner-internal-token'],['api-gateway', 'common/problem.filter'],['api-gateway', 'common/production-observability'],['api-gateway', 'common/provider-callback-transport'],['api-gateway', 'common/rate-limit.middleware'],['api-gateway', 'common/rate-limit.service'],['api-gateway', 'common/request-audit'],['api-gateway', 'common/request-principal'],['api-gateway', 'common/request-tracing.interceptor'],['api-gateway', 'common/rpc-http-error'],['api-gateway', 'common/runtime-config-stream-policy'],['api-gateway', 'common/sdp-body-parser'],['api-gateway', 'common/security-audit.interceptor'],['api-gateway', 'common/turn-credentials'],['api-gateway', 'common/zod.pipe'],['api-gateway', 'i18n/app-i18n.service'],['api-gateway', 'i18n/request-language.resolver']);
const sourcePath = (owner, module) => path.join(root, 'services', owner, 'src', `${module}.ts`);
const distPath = (owner, module) => path.join(root, 'services', owner, 'dist', `${module}.js`);
const hashFile = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const safeError = error => ({
  name: error?.name ?? 'Error',
  message: String(error?.message ?? error)
    .replace(/mongodb:\/\/\S+/g, '[local-mongo]')
    .replace(/https?:\/\/\S+/g, '[url]')
    .slice(0, 240),
});
const bounded = async (work, label, ms = 15_000) => {
  let timer;
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`deadline:${label}`)), ms); }),
    ]);
  } finally { clearTimeout(timer); }
};
const freePort = async () => {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
};
const load = (owner, module) => require(distPath(owner, module));

const reviewedPins = [["topology","models/site.model","743d959181086850c6cf0a0486cbb4ca17bd80b4d04794dc648b3ae8ea609ead","887477d206c2cc0b3c533e1b14fe86a55f6167752bbd31704600d7c9b42e3e91"],["topology","models/camera.model","dfd91c79da314039845fd2bb3a54764d510e3ace6ff79079eeb4ea3fefa526d4","abf95b45c0c239be126a9c0340af7fe09b9b11dc95437f1c6ca5813bdb627543"],["topology","models/agent.model","08aa4470d592c75934f65c7d8cb27797ed8709c09c8799b0a2b139983f54c9c1","6c21f6be4d2abb0e1c0b3a0caad3c1579f13762f7f0c761d8aaa889d7024d250"],["topology","models/zone.model","8473d2fc5fd09af15b702a330437af971da24c84f14b6d2c968b497f0fdf543b","30afa0280e9d33f788d0141275ff1464e3080014855a16fc986ed7b8b42c6feb"],["topology","models/camera-calibration.model","4f70ff586d95612c924d0c0444f856a5502eb0d9e9035c9b8073008b181161ac","7056bb2e5ffeec671b2ac52f26f1a85f8c85a4b5a6b0d727883f2f34829aa6e4"],["topology","models/camera-calibration-frame.model","065242ce664cc86231e0e2c674246ad196aabcd3891e39bed39ac11beac61050","2ae4fc39e1cb9cd4802c980e59a22c6b8c95354097c1c9bb070417309590b92d"],["topology","models/ai-rule-criteria.model","1781d418105295db6caa9b01db846b7345a39c0b1f833087eb729856668976ab","94d875b39b09c65645a2ece0784864552d81b2c2da8348411aa8a9cec0b39047"],["topology","models/topology-sync-event.model","74c6aecd1901bda3c7ec1950264799f5e9236faab714bf17f9bebbdd440518bf","8f0267b3da3594321b209fe7384b136dd15a13da94fcf27407725a149b8c3907"],["topology","models/sync-counter.model","041b8ca4d0a5950d6f938cd941d4dba5c453ab7798c39d9ddeb7fb69d3257e15","59a7253c013b63b00c80c79b5b5e8e44d2e140605bf22fd11e9ad7d9dd7cf2be"],["topology","models/camera-calibration-readiness.model","d42d6f14c7bf762964b50df860da0e71ae547d3ec256333dadc8859f5ccaf910","536c2749a783207a0862d80269c15dc030b186a66bc5a0d7775f1856826e03fb"],["topology","models/site-operator-fact-configuration.model","ebb52054f62a255132e967c2c5ea7367e0e27bf3eb07d29b3da7fd26de57b2ab","6b35ac560eb4055dd86b8424d7585f4f072c637dde5682552c39c24dd0cf6634"],["topology","services/topology-sync-outbox.service","0e1a8bac0a965a99de2b16c64c5dc4217c4995ec1bf20a4e480f66e38bf3dc09","2b67d6cf7f7e8f2eedb2860ecd5f539cc0bc6926a2e6adf90f14618684fe620a"],["topology","services/sites.service","c7b7fc592cf0ccecb68c2042802465cf97e6974f14c26303a459162ce5cc56c2","66ef6a87015b659401670af3cbfe6926cc38e3903faed6b11a622a3b7fcdbedd"],["topology","services/cameras.service","c37ed71b9598d4c8316d59a9c22d8abaf293b936f25ec9ed988099f81319e8a3","91cce13a10b9150df67f283ea36ee3202b147ffdd09ba23782573e6c84723191"],["topology","services/camera-calibration-frames.service","368965fb51edc6e3afffcdaaacf0abcf97f68e3d20cbe3cac953a65a8f904be5","38e9243918c08fd536c5b40ac21a3178ab445e43346606ad02334b71ae7af607"],["topology","services/ai-rule-criteria.service","17a2594cfc3dfd35f93d02d0d4586ebafd5471f6a698ffea5f313b56f8065ca2","2a3eb8e4ed1a54e4f6f373d87b4a599c67df7cca743dbdbb8a999dd097db0633"],["topology","services/camera-calibrations.service","669cdd2519fd4982cd80de65a48a79f429fa7cf964ecb9e040c9b26100620a22","fdc82c21a7a75acba3b2d1bb696051008089ddbd69f0c3ebff67dbb00d5314fe"],["topology","services/camera-calibration-readiness.service","b22a2fd9e80c377cb48dd14cf9c9422997798d0bb18e97eb66c1ffe7473991ba","fb9adaa0fd463d7595a2ec0c7f767b2ed5277bc47135d36fd5867f1971b7ae91"],["topology","services/derived-measurement-configuration.service","f8f71f88fd10fb6e890648d363d0d2775ed4203b4c635eb76ea5b2f9e2753fa2","3582932d6724a95c495048da4786cc33a8f8a43869ffccfcf46d61b46efde353"],["topology","services/site-operator-fact-configuration.service","4eb1612031bee921fb74e2cfd560a619f86c215a132e1022547e9e36e050c4c9","12f0b33e650c65e7c7a47ba474c358004484977d6eca1681cbebf98f39381597"],["topology","domains/topology/topology.service","b6a770e9e5cf4ddeb87edf4446c74234baa6d182044a6b8e42ba26b5c4b4ce58","408d0ed9328a99f49e77ddb4ab0a911fb461a415334e622574f3c4fc7541d9ae"],["topology","domains/topology/topology.controller","5697ee900a601add8130bcd64546136587f44e29da057259b47bdf1b496856b4","931cea6651da4c10dbac8ec961ccaf57ed3e46358b5f0cb01c9177b12c3259a5"],["topology","domains/topology/site-operator-fact-configuration.controller","6827cb536ea0544800abbbf2185b2ba0a2b2a31a9ceef49f74529db58a3f53aa","089367c091bea4e6465e58bd56722ef10172ae7e7018ba24179a2d61a9df6c56"],["analytics","config/analytics-database","64102f972414d7a2ecbd5c70c66d503158d0a4b3fd6b0f04e92583f758ab4981","a763a8356fcbfea2556ab4bb26fa91630164612c7641600d12097b0990f72821"],["analytics","models/perimeter.model","dc2de542d49959ae58d48f9eb06a4f14999b7edc01e3a5999fa0e950af6c0aeb","f68a799cdd1d7e49d03bf6b561ef22f127ca84e9371cc381fe6cb52972f9fb5c"],["analytics","models/perimeter-event.model","95be08eea50cf7cf4d2802015f1f50c4f599644295303a5ab6f623927cbe1ff5","d2f81139f3c924584ea2e0b2fd4f2731ae0b6924120ac5aa732e033378478090"],["analytics","services/analytics.service","e7d4e73f6fe92b1275011406e257941d9286da25d1cac30570d41d6dd538702c","b80e03c49f34dc9383b0aadb50a4a01eb145322ccede74cbfb3af415a094f9c7"],["analytics","domains/analytics/analytics.service","c17b468781acedd8ff3865648f33b5b076e03c967eb03c15dbe3a11258be3e60","62d0e765ee902eded4b2d97fb23eeeded4ff20163a56c8ee190f741720011ab0"],["analytics","domains/analytics-core/analytics-core.controller","265990efaf5ee6d486062e8fe4ac972d20179c203c9f4d04fac42047be7646f8","2a775020e2b155f89801d9638ab91ce1b62e2a20db45336fd202505417ea6f88"],["analytics","operator-facts/operator-fact.controller","3511305e17b3cb797f7f76f8ad9015855780d723ec2bdb8d5d9cf352a6258023","83dcb4385470120182112b0f796235b2f20b2a4cf833a26ca01c8d97d169af23"],["analytics","operator-facts/topology-operator-fact-runtime","3d9f5ce1e212199b4b2a68930f34159e4e35b957578036c510a3ffb8e5eeca68","1b24275e750574fd9d2bb4c4c3f93261320dd46b9870b9b374336cbe7494c06e"],["analytics","operator-facts/topology-operator-fact-configuration.owner","f9739822bf5f47baff8053dc7c71f0ecb59c6dfdd60f142ec992daf314cce688","c4f4a382deebe8161d408ada143ed6c7194fc1b98a3ea46a8bee4a82a565fd1e"],["analytics","operator-facts/operator-fact-site-reader","88a89e72c311742b8f93d7c5b660b0503f46c699cf3f0277edb49a5a18bba12f","c2d6802781160e59f0de5b65a6444b5372c8877061e9b02185769831175b036d"],["analytics","operator-facts/operator-fact-mongo-owner","382aa39d0913e0bc1bcf936ef7c0bd55470be74d5f63a31855139db825811e90","63a461a58d21b40afbc4a9598a9c22ea5bcd7ed1003a4bafa38b7e5eaa5b5b9c"],["analytics","operator-facts/fact-query-core","6af59054a194e233130de21949c782563b811ea30a87bd88bdf04236e90ec2be","b0955d552d69e1ff8e9be3c86dd15e50c7ff7f2797d2e38d64f63c616aaeb880"],["analytics","operator-facts/occupancy-correction.store","487d9b9b94ec67b5474240a28fb327e43e2c3c28afdfa1700dc50476cda42983","f28c574816b61b10cadf02b0816228a69c2602ec71a45b0cf1610bf3e9455e7a"],["analytics","operator-facts/crossing-progress.store","fc9a3e7d14d3c98413e07abedb125dd23dde5f1ab784401943943a2b27bde20c","3f211c714317d4a89d13ca3672f0d61f4b1e42046aabefe527829c50fbe58d88"],["analytics","operator-facts/crossing-coverage.owner","7e305002054299172313360ea5cd1b5b747cd83a367995337349ab7645d9c6fb","54808cced9697ff72cdc24b747d7c370bf31372698aeaf32f0f03a4ee435b999"],["analytics","operator-facts/site-estimate-history-reader","a90a3f90856818203f4860ae191f87c3f6f1faebba2c87f0e989c516441829a1","3849e2faed5253ad50fb4081ed8fde634c8eac3acb9f6638fd6c37e67c590119"],["analytics","operator-first/exact-crossing-bridge-adapter","fc14c552c1b9b0483015b2d0ee4cc25f4051a0f9e7a9f34a6331dbfe81fcb8f5","05d89cfe02048406c9fc128c6438031ead47a68c16cb53c3251beff9ad0f2526"],["analytics","operator-first/exact-crossing-ledger","c43e07f37b78a2f115edffeddbeb2348c16dc334a4db886ef14e8d603bebf8b3","45c591812560eaade4443738ce01a54a21b19d0c7af66f5b1a11b5b23ba81f5f"],["topology","http-rpc-exception.filter","f49f40c32daf19e6e59517eac3252f1c2687f545a1a3d9b585582e841abe3763","9a7e10bbb4f06fac95936ef0c62f036e343211ae00fd967efc8a757961f45dec"],["analytics","http-rpc-exception.filter","f49f40c32daf19e6e59517eac3252f1c2687f545a1a3d9b585582e841abe3763","9a7e10bbb4f06fac95936ef0c62f036e343211ae00fd967efc8a757961f45dec"],["api-gateway","api/analytics/analytics.controller","5fd656c02766ad4d4c0b01387402d5f4b7cd76453fff4570eae2e610c6261879","3195e8e0560042052927d01f64882f5f0ad2e69107dee7b2762b352e5353866a"],["api-gateway","api/analytics/analytics.service","373e82fe158e7b8a739e14ed055c09111eeac5f814410aaf668cd394a84de702","963f7700823f37f746d19a5a57fc9851e3866136676294d0b3215ce539377673"],["api-gateway","api/lpr/lpr-authority-routing.service","822876f822825b91a947f388c017de258c978170365ad8c1d543fee9a5f5f5a6","d97fd02a9ca7efcdbe7e881bc0e56bd117ece9c06f42fbbb20361d9ddcfd0920"],["api-gateway","auth/device-mtls-identity","07e6b0ead1e4e55351a038a8fb7ad37ddf7fd21490c04607c35bb23c7b7d3fa5","f250d6969b73c271bbb2d98a0393f694c4159da3f9ff1c4317d53d93ad328522"],["api-gateway","auth/device-mtls.guard","454e890af977dd6690cf241113f082f82b599293f545d5177fc148bbf76d438b","ab969eb6e09ebbd4c0a44a44f79e3670072b0556d97580463f1f05412cb35414"],["api-gateway","auth/iam-authorization-cache","bb3b928a40a85811aa1c6be1a1de41aedda21bb679c1332c06b47b227e4d74b7","bf486c2654b288963a32d3e98ffbe0c59db8dae3f4fa16fe55a1de19f30c241a"],["api-gateway","auth/iam-authorization-revocation-subscriber.service","3f5fdfba99bf854f63c3406641e8d3c065e0ccd159704b3b9bf05b3b60243647","3523d74959b87cb876ebe303b29a3a3662b21f6a7bd8edca2ed8c70734ed4223"],["api-gateway","auth/iam-authorization.metrics","8724989c56322fedb320f3d3ed724d77e30165163810d2d817c2285f7e71fcee","3676cade0abffcc04fbb79470cb4662112d4f21206764462c5734e370a41ee36"],["api-gateway","auth/internal-or-service-client-media-ingest.guard","9a325412634c44c61793f72ff14181d542d986d76e1c038c47b5650e4444d027","da9489fd3abca5854b484d9a851a4e5a0a76e5b6e69ea0241cca30f6c10b0a82"],["api-gateway","auth/internal-service.guard","2d1100d104cf491fab8987d230b6ae17057f161718e3581f54bdf6fd112c7136","be0b5c71507209b1547e01191b7d72a9e0a6462c6e993c935f55aaee7ae0368c"],["api-gateway","auth/legal-acceptance.guard","ee785d1a4b44c8a02081f5a16b6f565518da9c75bc7446a18ff71165f5fd35d8","79427660b6477e5678c3659d2e4578e67ec2d18f85a8f9884176aef5857f86a6"],["api-gateway","auth/live-transcoder-internal.guard","7d8c56c9190f9c144fc0570b5fa03cd0118e2582b2ef9d10fb67d06d7383a143","f922cb7124671141528a076ea26fbb9f78c5bb6f3e1fb59aa580ca2ab1734cd3"],["api-gateway","auth/mtls-certificate-status.service","523f8481c56f65533a0faf46dc31439e12c7bf4a494e053fa4266e1c925b6ea4","b45fe09987c19824a6ca1edb843f4d4fdee65dbd4660746bc17a1bb814982d0b"],["api-gateway","auth/oidc.guard","484249643608291099283356f8cbe76ae1f88804016de62722c04df0bcd14f41","e8d3cd00528f97fbf350068c1198d6be3d2916c384cbb0ee4279da142bf54828"],["api-gateway","auth/permission-aliases","ed77a29365b8c17db60348ee609df5ab2802866b29faf686bda5c668fb2f38ed","0db8bb4bb6625cc1a96e4e8a2b210e131d5edb17277bc2ec17d32dbf7d397f66"],["api-gateway","auth/permissions-resolver.service","c824f882a49a6744eb19c729bc0d7805b004a62aa049fb1c07541c9881049f83","31536ca1d932272e2352490952b49dd0af3386ef92b63353260612f14f684df7"],["api-gateway","auth/permissions.decorator","3bbfff85ddf712a468f8f84c37ef9c91a0e930b2adf2b3c6e699d16cf311f0ff","a7a15b5850690e529733e568f68082898f085d9b853e3d69323cb85183ca1a07"],["api-gateway","auth/permissions.guard","b83d7541d0d222196b2ce551a09a49e71f066b22a3410bae8c06949cad8ff41c","6cd2ae8caf9fc0b0fd2ad18d3ae184372e32c7df776b293554f548f332696ec4"],["api-gateway","auth/revocations-resolver.service","4df43a0fe2021f4e2c5fe0de4130a419b6cf4ef95c5b1b8fc0f70406b0f2ec8f","90f9afe03c70a2f8a56dcd84c1ca38b9dd3112a8962703595c4fe4d1ca68bfaf"],["api-gateway","auth/roles.decorator","82ff16ce8fb2bed6968d205e407e129b81de1c0cb25560f601523a97b41115e0","e7b1cfa77a10d4eaa7f4f190cfb66f43e5a3e25ae570ec50b179ace3847ad450"],["api-gateway","auth/roles.guard","f8379f5a4a250bedc92e05f5d598e6e74252a3955f766c62d0fdc3a8bba48741","25c8ddba96c66529340470c745d3e6e15e3178df61ef81cc8fd371856741a51d"],["api-gateway","auth/service-client-mtls-identity","c6853e0c236a81c50f9bffface2c3576fef1179d34143e31ff5e7699c76c0fad","bdeec76909a7413f5c331f53421ab6489d539ac9ab898ffe261e473967a92b1b"],["api-gateway","auth/service-client-principal.guard","f50b67936fc60ff7c61c0004bd0ec82b91ad3a452ed327b04f54261bd4179af8","494033987e96c34f2b811f9c26f16c14210dba46adb4bfd9492dd3941a760212"],["api-gateway","auth/tenant-state-ws-gate","2311b08e3f3268636c6c4a079269f02041e2e39d3180f2c96f28791afb01da80","70bb83fdba31476f7335a226fec660aa71cd546f86443dd2a963f490fb2152cb"],["api-gateway","auth/tenant-state","486773d12782cb314f960002d5ca278d7c1f33d2b23953705e2b504f40cf3441","ce3010c409be04f8674c3fb77790247f33cb99cb63903e9c2f4c29ea4b5ea543"],["api-gateway","auth/tenant.decorator","9296ece7af685c446dc2bef403c3917275b494ab8b77d7dbd92c0a0bdfa4ae87","0cd6c1c5cc10c4da535c814fea3343d7d26b22119b21fd96a0d274be436f9653"],["api-gateway","auth/types","7854b83934173bae7db482c36fc5120886e8f68499436a9510969f3b389383c2","d43aa81f5bc89faa359e0f97c814ba25155591ff078fbb9bfd40f8c7c9683230"],["api-gateway","common/audit-redaction","20848de4fcbcfd2432f88081ab32ec67d327fb36832ada4ef80c8bc44f717a0d","2e38ab3cd833f61c08ba5f355bdfa5ce29b8ae275d986c11de4d8aa9558d2a79"],["api-gateway","common/delivery-proof-sanitization","e889ab9cb44900072dc5b6f9cc114fad238ef46063020b4a7681c6f66f466960","0bfcc1fda7636cbea73d8581933af6bffdeb2a597cc9155543cc316cafd3815a"],["api-gateway","common/internal-fetch","4c1499aa0d8d343a7078232103e3a49f8a2d2d84f12d8d6e92f6f3c4582b9089","efa69e0ffa5a5397e94193b076718074dc0bea767d3e43ddd8062822c778876d"],["api-gateway","common/internal-payload","a5d31e7e2ff7fe31dab6c8e1fb6ed14b27ed82c780867e1d58fe2df2a9a113a3","6fa00341b90b8e070a4836600a6b2758b92cc97c60e2ee64ce6a8a628230e9cc"],["api-gateway","common/internal-rpc-client","65273a5a6d2a8aaba55befef40a10aa6aeed5169712c71dd066f9b59ae03b36a","1e67e4fb6d41e537e1032c76d2b7189a9595350a8a6b340777542c60d9459942"],["api-gateway","common/internal-service-jwt","ae0d7b3f7b951630ecb4760594624453a00d011cee8965eb3c01f16ff87c396f","e1471b197928815d7c436b8b75c4fd4eb78d625c54774d97dccf986d130a71a4"],["api-gateway","common/internal-tcp-client","3674c6ad88278002da912025990a7e6bd41eb649af322cb887ef98df5ab184ed","394f311aa81d84964a7f302e15a2cbdd34a3d0a2aacfe854e82d2e1f5fda1075"],["api-gateway","common/log-sanitization","7fe322384029791644a5b7f49937ef199399057ef76ef42c155666bce4a66c61","301068a069f31ee5dcf344bd63a27c35d09fcfcee25d2126c7243df3f9038e53"],["api-gateway","common/metrics-endpoint","e601ec12b73b29a251ead254ed8b87861d8c64c05ef5510bbacd9c8397296625","14745a195c5dfa07da29fd7eb87c6c25b2973d7b9aeb4059796dd04c4be3c949"],["api-gateway","common/metrics","3ce4887a87e839aadf87f2537f2ae84678f172c67b9e180bad40dea37745368b","351201b3cbc66fd654cb1f244d4e998e75b657efa656c1728d611ae29c495843"],["api-gateway","common/mqtt-bridge-target-policy","352f604907d539adfd03df77db516f8463e65c6652228d73e206eb8093c9ccfd","88e04f45f40308223f8875e7108e211479ce01b68313b3d1ea1d79fa6c5889a2"],["api-gateway","common/outbound-target-policy","f406d07b04c19e098a6442f3b495ecb02367680eab1af42f4d28809641ac3aa4","261b9ccc3f2bb0f76621605434517982fee14b621f96fd89817fe58285f6c5cc"],["api-gateway","common/owner-internal-token","5be564af5ba1263561e18c35038daf879dcb36a9bc7bc3145401a1ff5a5ee27d","e1a4619b10b58bc3003056eccfddef311ebccfccfa26f9a813291c652bd78e3a"],["api-gateway","common/problem.filter","32c33d7e3a85b4ee4bb093efffb2381eab2c12aff21bc3248dddfe6b36cb87e3","1c54a884bdf1a1f7e36b9da74e9fe08d315e829d21ba35fd2601a0fcb88285f9"],["api-gateway","common/production-observability","d128eb29f5388e86c8c54a74b57f0c79715b75f2ede67deed4ce275ee1a5dcc2","2675807e36f7305d23b1b2c7fa7ec413f348c2ddc5ec1f1bf1a5d157706770a4"],["api-gateway","common/provider-callback-transport","3e242bce98fe61a3b1100e13a49678f200d5a506f3a530b45b5855bae4d1df42","f30ae7411c92a65a621c8a0a88bcba06ae6e47185430f2f666798193ac893c0f"],["api-gateway","common/rate-limit.middleware","aa1eb38ac1dea9dad33405ab1aae649fd5c3f4aff8c091a69f2a352388dee014","0af03342a651c00fb6cc601d02e4123ab746e9c34ee5ea2f41429ec7538c0d6b"],["api-gateway","common/rate-limit.service","a52efdbe72c009a32bed9ba85f0bfe339c33815292e7a1644e172c923fc76bc8","dbddd6ae8f59f42274e9d1196d2e527af6282f362a805a44e28d9e01845a338b"],["api-gateway","common/request-audit","cef89e169292e10b5bd4c14274d30155a21308692c6da0be0aea4334001d9f1b","397636fd71c441966c6636f806daa75e24a3c33b6e2a1f68b308ce0f5af2531e"],["api-gateway","common/request-principal","d48fd9232a22ea49070be731fba591ef18103d1b72c1f522ecf812069e64a837","021856cefef5bc0cd4361567ab5fa5b0da2c2435f845e8b38edb6ae373aeab34"],["api-gateway","common/request-tracing.interceptor","96d08bb8286513e7f441e18979dd0c2e803f31a8f1c3ec3e6147f0bbed120321","cce4903ae7776ca65822fa57bbdc6b000d3f05be1815e33b9bf5a830aec76938"],["api-gateway","common/rpc-http-error","b45e8c886e108326153bbb7297795b9d2dbc9bf51c76d6b6a37a8674738c98fc","8d92c0d296e081f6ba5db947a19e6ff2887b31d069a7a933ad4b21d7ddae8a9d"],["api-gateway","common/runtime-config-stream-policy","0705592533c8568d9a4aee33c457d1dc3b1c493770d653226ed3560e7dea8e84","f69a4e97cce5d3a6d987a8a6a7d1572abc532aaf2c80917941a5a64e48858e78"],["api-gateway","common/sdp-body-parser","f0d34aa0266827afe1ca0eab36984014ecd336704ee745db1af366c7cd09825d","d4e92d63b4edfa2b7b0304f1f00994261d179700ac45e39736c2bd88482896dc"],["api-gateway","common/security-audit.interceptor","37094cde4b9bf6d6eb344ce1975b4c107c337e15be401fa11f049b312d83a08a","7a7a2eda8620214300b308b8e6e11070ce169549fe23edad922bd41387816d4d"],["api-gateway","common/turn-credentials","82e06d456325540117cd7ea79e51a9b4989ee960ff1e83b104bbbc91f314d5c5","ec8ba9ed10665a37e043ddd611093f15026a6d5996191aa096c3d2add09d1b8f"],["api-gateway","common/zod.pipe","d831afa32fa7fd065cc55a60e76d99d63d78e6dd38db4dcaab9bd2730ef65e2b","f465822c8e36f9daf167489db68f09da5258faef7ee3af1266e76f850db4d816"],["api-gateway","i18n/app-i18n.service","b426b60e535c869b71666eff37af313a9233c2e736ef3d5ec9c805d4fcc47329","9ccf76d701f4c3cd294899a17648d6f6a99c21df0bb9bc947a4aacf3a12ef755"],["api-gateway","i18n/request-language.resolver","1d017a76cd7853558b8abe771fcb46720e772e03fd13d70f3a1f4b0f1d878fdf","2420dedb43cb1c5ebf7710e6c07a6e15b0a9c6528af3f4f200471913179c8c2d"]];
const supportPins = [["libs/shared/src/config/dashboard.ts","libs/shared/dist/config/dashboard.js","08809ab2769cf7471a8fa09fb36e7be5a1847d458dcbb456beebf9ad82994ce7","3c775f2cedf09c3a7d7dbb273bfadf219d26f0bf37b52d1336fccfd1dfb17892"],["libs/shared/src/config/secret-env.ts","libs/shared/dist/config/secret-env.js","dc9ef60b777c1c0d552880d974bb7408f76def01f172641f13824d50fe8e6783","5f8ae5ed40e01922338d498720e1fa1bed79367f7660d92ba56933d42d7cf412"],["libs/shared/src/config/service-mongo.ts","libs/shared/dist/config/service-mongo.js","0b9eae514ddf2a68fa3a35b236e859e8c6f2fd923203f2937a5cde168bd76d3a","093af5f73bc2241702257b03235958fff89f692928a0cba7e9160a8899adf0a2"],["libs/shared/src/config/timeline.ts","libs/shared/dist/config/timeline.js","29224c335f562310a37074e16ad0b12961897e07977f4fffd186e9702e514642","e26e0b56d9f91c5067a297571c5b06878caaae3aa7b9b54d035358254c9ae559"],["libs/shared/src/domain/adaptive-poller.ts","libs/shared/dist/domain/adaptive-poller.js","21af935ae147d01d2ae853bb6b70510c12c405dba68ad44021bb178d3b775c65","d5649ff43149e24be740f12651e6386c9b9783797b519a6d6b9ee1526200d006"],["libs/shared/src/domain/agent.ts","libs/shared/dist/domain/agent.js","66724085d0ca3db4cce8507eed6e7d73a51c21d2ea0a13d29182ad9dfb480ac3","bec2723c5157aa9f4edd155acc5ad9223bdc0baf9bc902f51dc8892213d636bd"],["libs/shared/src/domain/ai-rule-criteria.ts","libs/shared/dist/domain/ai-rule-criteria.js","d872a09d4f5c71ffe1cf8dd957b5a32e0d53071b9af5fc7b574ddab8e9a8939e","abc3e3db1cc292ee0637d8e961c5e65f57a531b7efc9e509c42edc0216200754"],["libs/shared/src/domain/ai-rule-measurements.ts","libs/shared/dist/domain/ai-rule-measurements.js","542f1ccdc6f8649325d2bca4785901fb57c7c0d91d624360ce3048082c81b946","ccfefbaa017dc3ab00694881fd3cc54a17c3f9cd67601c7a6c282e87fce1bb4c"],["libs/shared/src/domain/alert-type-scope.ts","libs/shared/dist/domain/alert-type-scope.js","3b85121d118d9dd60d2197e63fe76a336b3a4845ada18286b9c62070e3192f11","549c8d4aed799923606406fd0122525855ee18312e1e072627c31b21d3735825"],["libs/shared/src/domain/alert-type.ts","libs/shared/dist/domain/alert-type.js","1265781bf61d8eb0b7082211b2d225ece8d951ac1a9b8fa76bc2e74eef1be1f6","964bc5cb141990df2212b6570331714f0a190e33a78d62a7b4c93e901fe6d4c6"],["libs/shared/src/domain/alert.ts","libs/shared/dist/domain/alert.js","9a976bb838be5cb7c2d56bfe0e4b4189ffebc219db565c4e4b89a998a350dec6","3f226c6891608ff9f5da8da30d945fddb62bb0b20c906eafdf0c4fc0c434c2b1"],["libs/shared/src/domain/camera-calibration.ts","libs/shared/dist/domain/camera-calibration.js","c32c316486bfb1c608d318e0195c3729771694d7022045dc908610572dd9c7ba","becf0474ec91a8d1be97d3fcf04df4c097fffd0723963cf7c303071f15ee3442"],["libs/shared/src/domain/camera.ts","libs/shared/dist/domain/camera.js","94f39287bf56db30d62ed6997f35ef29a79a248183dacb220168b6aa5606863d","c6c7f61e0db06848703dfacc4819b04a4c8e593c7178e4485c515425b9d1c75f"],["libs/shared/src/domain/capability-pack-catalog.ts","libs/shared/dist/domain/capability-pack-catalog.js","e9ce28af3603bcb603109ddac6271e8e898d419ad4809fc418a9b2f054709fc5","cdf5ea00e56649a5059bc679b81029cd51fc9a69bdbc0342ea2ebdebb4519eed"],["libs/shared/src/domain/dashboard.ts","libs/shared/dist/domain/dashboard.js","cd13170127f62f3ee72fc17513ed329fa8d8604bd4c5168b5304523d7276da48","5704dee41d066994c5e146c4675a7af6619eff11e0b9367428e42d2b86090a70"],["libs/shared/src/domain/delivery-outbox-hash.ts","libs/shared/dist/domain/delivery-outbox-hash.js","09377d8332a243002339c466294ab1eba65bdf7f8da1c6a5a71f93409b75742b","3220dbfeebbb1b858d536625a81ebb8354cf5f1a7b5446cdb17808047ee56c2c"],["libs/shared/src/domain/delivery-outbox.ts","libs/shared/dist/domain/delivery-outbox.js","ea02339449df9bc78574577a3567f749e87cc9af6fe6cf65dda57fbfe0f4f4fd","6769514bc359baf875c494a50ee54a9e1501885d60d3a55a772f63805d597f84"],["libs/shared/src/domain/enums.ts","libs/shared/dist/domain/enums.js","95be14c4593058e96a1dca5a73679d32ffd808254ff837de6864c3e4e983ea72","b9ffb1d11297dd6a7ec67ac50eeb267c7fcbea5cea54fcac7ac3f15407d6f099"],["libs/shared/src/domain/heartbeat.ts","libs/shared/dist/domain/heartbeat.js","5ca97effc67af83788e7accda3564ace0af4881dfe3b5e4b9358900b43da38d5","ebcd970ff30642e4b072461c6d2d79b5fedd7b579f2026a3f35882a7add89571"],["libs/shared/src/domain/history.ts","libs/shared/dist/domain/history.js","cb7dee89317b0ca0159804fa12d887ac923e91c55452afde2acd9b2163903e83","d43aa81f5bc89faa359e0f97c814ba25155591ff078fbb9bfd40f8c7c9683230"],["libs/shared/src/domain/ids.ts","libs/shared/dist/domain/ids.js","2730578cbdbc398fd9dd6ac307db348662e6e415ee8b9854e9b626580340c172","692d69a2d8e0ff578ede8d26d9dde9de0d0135458933f694fe73d4fb80bed9f8"],["libs/shared/src/domain/integration-providers.ts","libs/shared/dist/domain/integration-providers.js","1254fb93dc1dc55e5f8aaf5dea3e470e88f65df8b2126d4ba44cc43b619ad8f6","1fdbee6ad3556014cef12a36049d68992299fba1e72ee36fae0463fdcfeee4a8"],["libs/shared/src/domain/livestate.ts","libs/shared/dist/domain/livestate.js","c8971e071c2a87f5243d7372c615448db13ed8e01ea9748bb687e7e42d433c5a","01d05753d39b55f9baa6e79e8ab2605fc3a2c7c766b6c8560492c773bab2908e"],["libs/shared/src/domain/measurement-v2-flags.ts","libs/shared/dist/domain/measurement-v2-flags.js","81d1b72dd4e4864c332931ed3494e3e8f35196c816f6f3bd9577c9ae3149c66b","a7fbb29b76a7f8b2b250ea00f6f25cf29420c8f36f315145da8ebeb3fda8f875"],["libs/shared/src/domain/measurement-v2.ts","libs/shared/dist/domain/measurement-v2.js","4d5ffb525c7a4942bfa3c901a25b41bf5bf28cd32f05e030278f931781fe30d4","7ce7f5cc4233f55ded652f4dc777cfd69864d98585e0bff22a5112269af19e7b"],["libs/shared/src/domain/menu-projection.ts","libs/shared/dist/domain/menu-projection.js","2313834ba5248e9fed80332ba10b60a1e37b0c48520e31bc96e9d8f2bf895d6a","f019fadae93420c5cbbff2bfc217945efc736d01a75ff537e007334276608d65"],["libs/shared/src/domain/notification-recipient.ts","libs/shared/dist/domain/notification-recipient.js","6ffae9962da0f7d934eb8f019543cbd90717e059f6f8a2c2ca2f3027f224ba26","09132dd5dd95b6651b1809b3de40ef01d5b75dd697a770513c1a780d08094c0f"],["libs/shared/src/domain/operations-ledger.ts","libs/shared/dist/domain/operations-ledger.js","b65035e3f3e8bf356ac5927f5c880eab71588313938d4cd06eccd28f9085efe0","770c94f50043c1ef3e863624727dd3acca1a89f49f64bebeaf98e2faa3c1cd1e"],["libs/shared/src/domain/pagination.ts","libs/shared/dist/domain/pagination.js","86c12717e22e2d96197cec5113d32ba50b523f9e90a071f5266e265c7cd8be05","a0a696c9b209f7cae0f5a7cf4a81bda9a81ba352917bbfef55c702aa576cb5ba"],["libs/shared/src/domain/permission-catalog.ts","libs/shared/dist/domain/permission-catalog.js","a770114b296efb1455d602536502dd35423245eeb3241b1082ed7e77c93ad288","37d40ca6f72460f475f6a4827e4f4f0cf94b0882a83ee486555e9b7f5f96fd73"],["libs/shared/src/domain/plate-text.ts","libs/shared/dist/domain/plate-text.js","25015689f8bda41298a618ce9018a9e9ad8b2488126d4f126f426cccd9bb99be","d0c6009ca3ac8bc536e44607a3c2b0249c76b653fc4280de231644a292c99a16"],["libs/shared/src/domain/recording.ts","libs/shared/dist/domain/recording.js","e2cbe5089b9266c3d332bd6126110b1279fd8726c018e2958afaaaf52ef45870","84515c8f3dd5a326832e36ab67d4b60d98defba0ac0dbce55f602e1cac020c2c"],["libs/shared/src/domain/redis-publisher.ts","libs/shared/dist/domain/redis-publisher.js","209c0c92263ef1a615a6027e499ba9180bc9bb75ff007b5bd5f757e46687a268","d16cc428e13ead8e5b8c2dd6529bf29ae7f3334ae8616b4d3165a0299db8d82d"],["libs/shared/src/domain/report-contract.ts","libs/shared/dist/domain/report-contract.js","a727608553f759a98041a4c9d8325c67f52110a368103f7d24eae07df846a809","c1552a57ede83f8785a3a04b883c2bd77e15c0f5de9897f6b86b49f8ebb32318"],["libs/shared/src/domain/report-owner-scope.ts","libs/shared/dist/domain/report-owner-scope.js","ace8adf4689ea3f41df1a900e50229f1a8a12e1ea454407216bdf8c735920289","a07ce9549ee8e28ec92d033714d9a4b278e566e624f201e03f147beea47b9a08"],["libs/shared/src/domain/report-run-context.ts","libs/shared/dist/domain/report-run-context.js","5ea3780c9115864afce69e57348a58cfccd0ff8248733872675d5c708a107a24","4f4c745a2b8a33e8865382b63944b1145c4eec4a51ed85bd67b20f32857f81d3"],["libs/shared/src/domain/service-pack-catalog.ts","libs/shared/dist/domain/service-pack-catalog.js","16281dbee8a1be5ea68065ca9ebb0a764647bf44f525251b43f00f9e283afc8e","c9a9507542ac7410d5c432f9fb518fdb9d812a7ae3991d2f8bf68a4d1edc142d"],["libs/shared/src/domain/site.ts","libs/shared/dist/domain/site.js","dc96fbcb2307064266bcb78f070241fc429e8c3d3ead2ff33f215195fbb0a8a4","696591751bb3f12e6a05ffc0f7f5b37bddb87eca2552836b33eb93196a61890c"],["libs/shared/src/domain/tenant-catalog-projection.ts","libs/shared/dist/domain/tenant-catalog-projection.js","2656886577ce266f312305cf9cfc545d613d292cbf9b81711fa750de6e9fdbdb","38d1cce3c9e142963b4e65c3d9094452176d4c5dad1e5ae5cd92344d2431661d"],["libs/shared/src/domain/tenant-deployment-profile.ts","libs/shared/dist/domain/tenant-deployment-profile.js","ad6149aa4f2c240575145cb5551ae46a63c17d5e7b96819dd6cb9fda07465b3f","cfad5dcbdc87d8594eba572bf3890ae456d3b8007803f182c6e49c84e5f6741b"],["libs/shared/src/domain/tenant-deployment-rendering.ts","libs/shared/dist/domain/tenant-deployment-rendering.js","07fd3d745760b185ba72cbc8c02ea6cf7d5179a6357ed54bbe25873fc764805d","785d64e7bd3f67b7aa6aa9e67af202ba0de571a8a07eaa84b945f398263655c5"],["libs/shared/src/domain/tenant-workspace-catalog.ts","libs/shared/dist/domain/tenant-workspace-catalog.js","7feaf1a0b944dd036012641725d70e8f8583b9fe4cc49a978bbdbbd9bfeff942","48abb540fd1e5ffd4b83f9a0a0878443204ea054f62c8692e081efa9ca860130"],["libs/shared/src/domain/timezone.ts","libs/shared/dist/domain/timezone.js","e5fd8275494ccf6403383f7da93b832c91568308c58e7c5dc109f3032cc8cc8c","b9d1b4b3a795b9eed89e15358525359c06917aa4e45dc794d21a10657a95533c"],["libs/shared/src/domain/zone.ts","libs/shared/dist/domain/zone.js","879e84cbc5d435ffde61d649df61b627d4427cc93638c97f5b8ef5969dbdcfba","6338134a978d0722e3e46fb3d27cf866aba22655dee50d28e5560ef4c30ec0d6"],["libs/shared/src/i18n.ts","libs/shared/dist/i18n.js","5c89b891f3f91b244bfc63b9d73ec0b0e5160a3535e171d39807f9605de8a427","064d3c1fd23d238e86a82ed9c079cdd91c840916be5870435c406186cc70f93d"],["libs/shared/src/index.ts","libs/shared/dist/index.js","d51acf16ef465f1a267a83932d3a16f99b0aba29c3fbd27e021be3cb7c208548","1c5075a10e2ee006900b99e6cecdfe476f3e3299ff3a5c6d402faf47e7fc8c73"],["libs/shared/src/media/connection-mode.ts","libs/shared/dist/media/connection-mode.js","10cf33d52b5b01b6504f9a44dc7b40315d20cabf2c389f66dd6c07db75f3a180","73ec47b952c3e668e7c8540deca57ee61d44d6450e79fd33c0b7925a20ea1213"],["libs/shared/src/media/recent-routes.ts","libs/shared/dist/media/recent-routes.js","11550b8e699fb7686ecef87605280cb85d02ce26bc347ad585819119b067e243","7e338f288da2786fbc1ec607027c0e3db8b8063f8756f8e82faf5d6357d2d07c"],["libs/shared/src/schemas/alert.ts","libs/shared/dist/schemas/alert.js","cf54a842d8b98c4b09dee4b979e262b01077a5704230d7db83e8daa12b8bf986","e2b04fdbb4e3bef281fb911588beb6b22317527c017961f65171a21cc203f04f"],["libs/shared/src/types.ts","libs/shared/dist/types.js","7962a2d1a91bf8f51dafa79dc73e0b6d9282cebaac4ea2e5d1e8dd13695269b3","d43aa81f5bc89faa359e0f97c814ba25155591ff078fbb9bfd40f8c7c9683230"],["libs/shared/src/wire-payloads-are-unknown.ts","libs/shared/dist/wire-payloads-are-unknown.js","5fb89ebbfbf0f00d30cb117239896002b42ba1566389d6b8f41d4d1a7ed90482","b9678aaa0251358d96683cfc6e76d7cbab4e0cb492fe52d8a7231bfb76a49e1a"],["libs/shared/src/ws/socket-expiry.ts","libs/shared/dist/ws/socket-expiry.js","9bae736f940c6786c3856b764f49e4d6dfcf4bbdca46bed92498220540843b49","ab8eafc4df48398707acecc28f162af535b83d772e5ba075b31c829b1577cef2"],["libs/contracts/src/ai-assignment-resolution-v1.ts","libs/contracts/dist/ai-assignment-resolution-v1.js","212ca1ec3c3b48fb60e24fd2a44063046cbffd2fe87131e016d4af25a0d9d20b","883f2fb3420d0ffa745a89a79e85f657ee4d064ff1dff09f5c657924f76f93b0"],["libs/contracts/src/ai-scope-v1.ts","libs/contracts/dist/ai-scope-v1.js","88d88808f5d2036134296195cb5a9d9885a60b74a48d824926a36d13c02c5434","4603c36c2e7ec97c6bac9b45b942f979743cbbee49dd3e3d182a4950ce6e41d0"],["libs/contracts/src/ai-wakeup-v1.ts","libs/contracts/dist/ai-wakeup-v1.js","22e05cd5c04059ba888f987e577ea571233c52f7fd437339da973eba711e3a86","b8a1c8b39d3a1df2a5baeccd450b262dce251f3528c4de9be841b558f8de676c"],["libs/contracts/src/api-gateway-commands.ts","libs/contracts/dist/api-gateway-commands.js","5b14c30ee6157aa28e7488a6537044bd2aaf9511069b144deb2dda6e363382c9","0781bd678006db2dc90cfae4cad8958c23ea2adf613c568e8d416e49699e1e2a"],["libs/contracts/src/billing-commands.ts","libs/contracts/dist/billing-commands.js","866615d15fa0caecf01b466f5fdb89343cf7f86b6a1feb04d1bc3dffe70a82e0","5d3560cb5550c979d28147ceca19e4f89804a5062cac1c2c3a30e32c5224b4e3"],["libs/contracts/src/billing-entitlements.ts","libs/contracts/dist/billing-entitlements.js","58b99cb44e5172bcdc54d4a24b969789a0794e0252771f457abafd90386a57d2","e7dff8712ca09dadcefdf3972ea16f09a46629095238c134dc62e1902d86a84c"],["libs/contracts/src/contract-error.ts","libs/contracts/dist/contract-error.js","265012a43cf69a3acdc65414bd7302a47ab91c8653c273d7047dd12c93176f5f","f970379045499fdedbc90cd0ebfe0e88a1809926cae4a2aa38c0f1fab5bc5520"],["libs/contracts/src/customer-stabilization-v1-3.ts","libs/contracts/dist/customer-stabilization-v1-3.js","d2db26e7eeb9f1c521d59966eae13a264e15b474728b2f15de76c5ed74489d33","5025bba99910a509241fac8cc137c8415851f993b418184ed8a04b6f75b3abb6"],["libs/contracts/src/device-identity-commands.ts","libs/contracts/dist/device-identity-commands.js","8e1a4112404b7e3be898854c2a75c761d5d8f66dd0d12795c6647b0da9ed62e8","1c5964a04db20c59dfb55b5453f0f18dda0ec21c9529ebecea4a3625997efb95"],["libs/contracts/src/direct-feed-ticket.ts","libs/contracts/dist/direct-feed-ticket.js","6ce53fccfbdeb90d7d8a00d8c2bef9da750fe60bf8d3e6c8513d91d338219148","a2ad16ea7ecb5bb8bb4c7c0898054b74b8d18204af525d58f0c3faf4d0c9f586"],["libs/contracts/src/generated/internal-command-catalog.ts","libs/contracts/dist/generated/internal-command-catalog.js","c4742fad73f6e3e0fb264c5988ef47afd1c68f089104a4517d556709739924bb","23dabf403dbff3720c9d0f618ce16f52454194be82c7091fc90d367b8fbec369"],["libs/contracts/src/health/health-contract.ts","libs/contracts/dist/health/health-contract.js","86bb8f649b6a0461bea3769aabe31454ce1177992bd8fc05f04e640bac80f3c9","15de4fa2cf1b295dc4328bee34431993e478299f48cd089b62cb6325eda187e3"],["libs/contracts/src/health/index.ts","libs/contracts/dist/health/index.js","31affa2eeced7423499eed53cb710ad4745cc6a3fd1677232448cc01d510fd85","4791dae8612747860845c8936f743353ae4daf37bc7f5663ed2136f284ccf38a"],["libs/contracts/src/iam-commands.ts","libs/contracts/dist/iam-commands.js","6f98fb4b45ce6fd2df44f3e2fbc072d4dac0d2646a261563a456600507a5abf7","12591758888b0b062136cdb86896a6377b9b0f593fef6c582b179114246a2a6b"],["libs/contracts/src/index.ts","libs/contracts/dist/index.js","a13d120a30d59b09b4d0edd39a38d9d8a979e2994ac30f1a74fc316813c195d3","8c858b5ced9d129efb64d18ae6c0bff9d08a20e2a6aba977367ca0b79329a4fb"],["libs/contracts/src/live-readiness.ts","libs/contracts/dist/live-readiness.js","9f17747038e5e1a2733a4c62ecb4fce989e965830585ad80cde61cae1a88a4a5","65d877342c5883d428eb02761b836016809b50565983b54fd944d45ef760c490"],["libs/contracts/src/measurement-v2-commands.ts","libs/contracts/dist/measurement-v2-commands.js","1595a4bdd7bffb26ad80eb3e96ce00f7b71693b5970cbbdd94a356624a907c54","153d8a907709135fa8bb5e9beaff10418959cf41256789b264814704cdfaf7aa"],["libs/contracts/src/media-endpoints-v3.ts","libs/contracts/dist/media-endpoints-v3.js","ae4a8c864818ef54fcf6449d2533eb1ea914c3cb00ad633356f6d27df48e47ce","64d20c6469b59c0b47a0147b8cc39f0ff03436f125af2cc186cc2ffc228018a5"],["libs/contracts/src/mobile-v1-p0.ts","libs/contracts/dist/mobile-v1-p0.js","c04e5b44ce3fe48250ea3279581128fc096e8efdce70f08ddaaf86a9507fe897","0b1412afcd612c2dea2ed8e0d0477e80cfcbf534ba71683d2109bdcbc8c9f6da"],["libs/contracts/src/mobile-v1.ts","libs/contracts/dist/mobile-v1.js","239c2a8ffe8103a06c638b13460835a85a39d0eb892956db235383fc8d86c172","5dd4372b473ffcb25d17cd2ce08196f53a5fbf632afd3aaf8a9f47c741724e11"],["libs/contracts/src/observability-boundary.ts","libs/contracts/dist/observability-boundary.js","7f64e9710b950f02b414c75871d2f02cc9ee94bf52d7c253311fb23cfc16e08b","49d7f87882d3a4da90d01f9791c216cb75190af840a3286dc0886ec83a3293d8"],["libs/contracts/src/operations-ledger-commands.ts","libs/contracts/dist/operations-ledger-commands.js","543e360dc5d658d3af82850d7c29d96fd83db3290b1f6b1bf31ed37db908bbf6","6e09881de3ffbba5344f543a1a17a8fbf36faa1ac3fa41fef2769e38b4f2e9a9"],["libs/contracts/src/operator-facts.ts","libs/contracts/dist/operator-facts.js","f90d42642b856d0fbe056b3b19bb3774c560301a447641d474b30d7b086787cd","7013b45c38f36adda86b64be333f64151629ba829b1849b3beac8d719529b80d"],["libs/contracts/src/private-media.ts","libs/contracts/dist/private-media.js","3e60d1240e15c46b3c589d511ce26a8d6aff89f059e5ed6e4cb8709fdda740ca","4df0d8b56223bc54ad5f081aee49f69ebea0f50712fbb731c72516aa2c2fd672"],["libs/contracts/src/report-artifact-access.ts","libs/contracts/dist/report-artifact-access.js","90a2deed3daea7b9391de26b6cdebcdaa3af71363105b2eeb6074a647b443472","595d5ceff8fa2520d70d737d58f773cc08c926fbb19fe4dac42b60e88a7e0e89"],["libs/contracts/src/report-owner-summary.ts","libs/contracts/dist/report-owner-summary.js","401539494d18bfcf41eb7be5ce3eec1298841b959709faee05cf099bb9e5aee2","5c70c9e20dbdb0e076e756fded3ff1837c58d02dfd66331b4b8a5340f8db378f"],["libs/contracts/src/rpc-envelope.ts","libs/contracts/dist/rpc-envelope.js","dbba8e204dda4464b4d975e4bf5fc6d692d28609490e459de8e070165390bb7c","76420339926c0b65ccb1eba8864478c0f0b4ee1fc7fa93bcb6970bdd40ec9ffe"],["libs/contracts/src/tenancy-commands.ts","libs/contracts/dist/tenancy-commands.js","380935c4ed0e0f5db3be1b23a0aa5c07a14fab25c503bdc61718d4a90ff604c7","7d4d554ba4f745a03c3230f869572630e052a366a52e7447fd006fb87d225568"],["libs/contracts/src/tenant-context.ts","libs/contracts/dist/tenant-context.js","ba41f89da2e726880929727d0bf1dd728163b1e2a9718aca315e66427fa1aa4f","2b12f07dd0debed9718cc218e7df4f16cb3668e60b361908ef78a1a79f78645c"],["services/topology/src/domains/internal-auth.ts","services/topology/dist/domains/internal-auth.js","2b1a7335402909daabc74a888490e5042b0a7333b918e829001a74f41f1ef3b2","c1f7d5293234d9d30b759d933f69b78c25c1cf4c87804c9f3bad276e28b5d942"],["services/analytics/src/domains/internal-auth.ts","services/analytics/dist/domains/internal-auth.js","5c5558362a662b0a12f65c9d63c77fc6e3ebca1a25193d64d5f73cec5ddca04b","5bcd84a6cf18000f4a17e3881b1a293b38ad3542c81f111fcccc748f98680f0d"],["services/analytics/src/common/internal-tcp-client.ts","services/analytics/dist/common/internal-tcp-client.js","87feebedce3f44822a110c6217591a4b3fc22a81a21fbfbe944bb1d550183776","ed93791396e3e0a39692269ec1b6c41940878d92b6b202a5d1e15a8f057e4412"],["services/api-gateway/src/i18n/ar/common.json",null,"db07159f909bb3f717a2fe4e34fbba531b544e2f34763d5e64e445a901f07822",null],["services/api-gateway/src/i18n/en/common.json",null,"793d5112d63c9dc1e55303889e7a9c856c03526ff605340516ebfa714d3185e4",null]];

const iamPins = [["services/iam/src/clients/internal-token.ts","services/iam/dist/clients/internal-token.js","93ad015e3244737abc835ee90bd081f644b9af644018fab57d64dc8efd73f6f7","7833d03c02adc9ef973ce30459def6f2ffec5ef610ca71562395c0cf2ac7ba3c"],["services/iam/src/clients/topology-camera-references.client.ts","services/iam/dist/clients/topology-camera-references.client.js","3b38261c8de5db1210fd0331e03be6490ea8efa06a48c694aa2e761d65825a67","bd900b821ba8a80b3f74578d444c5e2e0c7428b342902d13bce5391674943e2d"],["services/iam/src/domain/authorization-snapshot-signer.ts","services/iam/dist/domain/authorization-snapshot-signer.js","2394659a832ef1693308c6fa4e603b5182790c945d0a202aca73d8608c17689a","c368a8b85c36152d9a4c05a49d06eb4eb7b74fe4d2be67cd3b64747d84b162b5"],["services/iam/src/domain/iam.service.ts","services/iam/dist/domain/iam.service.js","62d241ba288bf2b2bef4d7016ab8c3ddec5afda44684d4650b7e31182375e5db","021df803385d6bd45895a448159ee99d04ca9674e6aaeba16c1ada98a6090c6a"],["services/iam/src/http-rpc-exception.filter.ts","services/iam/dist/http-rpc-exception.filter.js","f49f40c32daf19e6e59517eac3252f1c2687f545a1a3d9b585582e841abe3763","9a7e10bbb4f06fac95936ef0c62f036e343211ae00fd967efc8a757961f45dec"],["services/iam/src/iam.controller.ts","services/iam/dist/iam.controller.js","4bd47f824212e13fe6d4045f3766371165fad5ac80d92cb7d8f06fe812c43fd8","668c6bbbef63ac973e70d44afa48659ba334983b5d0d9438ee764c94d394f3e1"],["services/iam/src/internal-auth.ts","services/iam/dist/internal-auth.js","a532322cadb5849c55fd657984081ded19cbf7bff7e5c0ba6bbf5a727c30a529","d426c2094cdd9bcc81bef044aa8065df2aa0343f3285ccefe600a73ddf715583"],["services/iam/src/models/iam-destroyed-principal.model.ts","services/iam/dist/models/iam-destroyed-principal.model.js","1b397322d9dd775f929c1e105dac3c73561f24f457f2ac79ae6d74f03efa1bac","73bee7ade1952c5e3b0880e6b13da36379fb884e027b1fba702a7f0351b9e52a"],["services/iam/src/models/iam-permission.model.ts","services/iam/dist/models/iam-permission.model.js","54bad4c077d7dec1138dfc11edc18f478770fc84482a71e6139d689dbf414b79","c6e3915211d3b9196dbaa1551a7cf77a483161d77dd0cae37c785a5d0b10fce8"],["services/iam/src/models/iam-principal-binding.model.ts","services/iam/dist/models/iam-principal-binding.model.js","8e84dc0228ff97d35eee1336c3a9beb17e31cdf0200efd816cf449ee3026a816","6a04d7d6eacd03ce7d9e7ece1b89a72e16880f17dc9fe68088e561fefa543ea2"],["services/iam/src/models/iam-role-permission.model.ts","services/iam/dist/models/iam-role-permission.model.js","c48926a328817d08f0f2f02189a5b9cf4d2706f339e2df280eaff258dc62f4bf","08b54c71a68156ca02df3a05d3ac0f3172bc67daa6217c53443232f79bd3db91"],["services/iam/src/models/iam-role.model.ts","services/iam/dist/models/iam-role.model.js","3984eec519c9b67ba53579064379dfbc61826fa3554192d1528a5991f4f98a2e","cf984d3d7fd5636ba8267339372a23a89556f6d35d6f912a9743b56c874692ed"],["artifacts/workflow-recovery-20261001/execution/analytics/iam-scope-real-owner.cjs",null,"872f5fc2536e81597d6967a818516f86fc75db5b7e657b6e2ec96f627f3e6692",null],["artifacts/workflow-recovery-20261001/execution/ai-sync/runtime.cjs",null,"b163bfea009e7cf3ab4b2a2dba75ce7bb4b857efb71cb3e4c3ec490d619a2b53",null]];

iamPins.push(...[["services/iam/src/models/live-reader-security-outbox.model.ts", "services/iam/dist/models/live-reader-security-outbox.model.js", "7d9168d1133971cb774280f3827599398f904cea17452228bd61ccdfc36cf347", "de188440bbfd0a885cd67554085ac383a529ef5436d6a5b2fe0d5cfc15e91b97"], ["services/iam/src/domain/live-reader-security-event.ts", "services/iam/dist/domain/live-reader-security-event.js", "02bcac2f2733923042ca1cc9ba529c7fd8169bfae69b0f96e64369ccc2841081", "69598841bd410f348b781db7fd501dd3c561fd90a6c6774112414e25b9c95f2c"], ["services/iam/src/domain/live-reader-security-outbox.service.ts", "services/iam/dist/domain/live-reader-security-outbox.service.js", "5432aa27ea599a13f18da7eccc33a1f72eacfcc57ce4e8c57fe8f9ba38fb9f61", "5751a4848c75d79db4a9a54d13c5d111241fcd7e6ed4448c1370858b3eb8a004"], ["services/iam/src/domain/live-reader-security-outbox.dispatcher.ts", "services/iam/dist/domain/live-reader-security-outbox.dispatcher.js", "042c081befb80a84a7518f888eec2dbf68c8a5aa2950e298f347d943ba97e1ce", "9911c944df7becc2d66428547ab6f88f495a1f8310e06f1001bac6f47be80904"], ["services/iam/src/clients/configured-live-reader-security-event.transport.ts", "services/iam/dist/clients/configured-live-reader-security-event.transport.js", "3ca8fced24dadaeb7279d85dbe973ffa985866b67a8f83e139d7338d1244911b", "ed53626c2f1c76c570d6300a0dcfa7f5ca3ee0b0242a79955018db353a66da6f"], ["services/iam/src/clients/live-reader-security-event.transport.ts", "services/iam/dist/clients/live-reader-security-event.transport.js", "0d4080944035cd9e718f93d42ac87cedf1c9f39c583eb3afe8592c3d9af8067b", "2fc381f4d76a5faf58680a8b92b910540b3601194d5406960fb17d41263f6b8f"]]);

async function main() {
  const runId = randomUUID();
  const tenantId = `workflow-signed-auth-${runId}`;
  const checks = [], operations = [], observations = [], scopeCalls = [], policyDecisions = [];
  const tenants = { A: `signed-A-${runId}`, B: `signed-B-${runId}` };
  const fixtures = [];
  let gateway, gatewayProxy, nativeIam, nativeGrants, revocationSubscriber,redisObserver;
  const verificationCalls=[],cacheLookups=[],revocationObservations=[];const waitUntil=async(fn,label,ms=4000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await new Promise(ok=>setTimeout(ok,25));}throw Error(`deadline:${label}`);};
  const iamRpcOutputs = [], iamAuthority = [];
  const mongoUri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
  const clock = Date;
  const t0 = Date.now();
    let stage = 'preflight', failure, fixture, dbName;
  let topologyConnection, analyticsConnection, coldConnection, prerequisiteConnection, iamConnection, coldIamConnection;
  const iamDbName = `workflow_iam_mutations_${runId.replaceAll("-", "")}`;
  let topologyApp, topologyRpc, topologyClient, topologyModels = {}, analyticsOwner;
  let watchdog;

  const withClock = async (at, work) => {
    global.Date = class Date extends clock {
      constructor(...args) { super(...(args.length ? args : [at])); }
      static now() { return at; }
    };
    try { return await work(); } finally { global.Date = clock; }
  };
  const connect = name => bounded(
    mongoose.createConnection(mongoUri, {
      dbName: name, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000,
    }).asPromise(),
    'mongo_connect',
  );
  const ownerModel = (owner, module, entity, connection, schemaName = entity.replace(/Entity$/, 'Schema')) => {
    const exports = load(owner, module);
    return connection.model(`${owner}_${entity}`, exports[schemaName]);
  };
  const generic = (connection, name) => connection.models[name] ?? connection.model(
    name, new mongoose.Schema({}, { strict: false, id: false, versionKey: false }), name,
  );
  const capturePins = () => {
    assert.equal(hashFile(path.join(__dirname,'signed-cache-revocation-connected-owner.cjs')),'50ed7b7ab6cf7b9461f8e018b897d845d3197dee20f4e66bcdef523d2ae96637','Exact signed cache baseline runner changed');
    assert.equal(hashFile(path.join(__dirname,'signed-cache-revocation-2026-10-02T17-24-21.328Z-5fdae93c-f979-4f2f-bcef-ca73029a0f5e.json')),'8d6c198b8f98032c10cf6a0710afe89916e8bb59e9657e8e4814c55b0cefc0f0','Exact native signed cache baseline receipt changed');
    const baselineCopy=path.join(__dirname,'operator-fact-scope-before-scope-repair.cjs');
    assert.equal(hashFile(baselineCopy),'51af12283e08fec5a43dd24a2e002228a8e77c1e5987465929332e6fdc0f8408','Exact baseline copy changed');
    assert.equal(hashFile(path.join(__dirname,'operator-fact-scope-before-native-iam.cjs')),'ac81d699f0a7d91d2913c8e1f77d73de5d6dd4b044047d138d3c67f889f99776','Exact pre-IAM runner changed');
    const hashes = { baselineHarness:hashFile(baselineCopy), harness: hashFile(__filename), retainedPrerequisite: hashFile(fixturePath), a07Harness: hashFile(path.join(__dirname,'direct-fact-reconnect-real-owner.cjs')), gatewayBootstrap: hashFile(path.join(__dirname,'../reports/recipient-site-connected-browser.cjs')) };
    for (const [owner,module,sourceHash,distHash] of reviewedPins) {
      assert.equal(hashFile(sourcePath(owner,module)),sourceHash,`changed source:${owner}/${module}`);
      assert.equal(hashFile(distPath(owner,module)),distHash,`changed dist:${owner}/${module}`);
    }
    for(const [sourceRel,distRel,sourceHash,distHash] of [...supportPins,...iamPins]){
      const source=path.join(root,sourceRel);assert.equal(hashFile(source),sourceHash,`changed support source:${sourceRel}`);
      hashes[`source:${sourceRel}`]=sourceHash;
      if(distRel){const dist=path.join(root,distRel);assert.equal(hashFile(dist),distHash,`changed support dist:${distRel}`);
        assert(fs.statSync(dist).mtimeMs>=fs.statSync(source).mtimeMs,`stale support:${sourceRel}`);hashes[`dist:${distRel}`]=distHash;}
    }
    for (const [owner, module] of sourcePins) {
      const source = sourcePath(owner, module), dist = distPath(owner, module);
      const sourceStat = fs.statSync(source), distStat = fs.statSync(dist);
      if (distStat.mtimeMs < sourceStat.mtimeMs)
        throw new Error(`compiled output is older than source:${owner}/${module}`);
      hashes[`source:${owner}/${module}`] = hashFile(source);
      hashes[`dist:${owner}/${module}`] = hashFile(dist);
    }
    return hashes;
  };
  const writeReceipt = extra => {
    let hashes;
    try { hashes = capturePins(); } catch (error) { hashes = { error: safeError(error) }; }
    const receipt = {
      schemaVersion: 'veyviz.analytics.signedCacheRevocationAfter.v1',
      capturedAt: new clock().toISOString(), runId, tenantId, stage,
      fixedInstants: { observationAndHttpRead: new clock(t0).toISOString(), clockBasis:'process-only per operation; native host clock unchanged' },
      defaultAnalyticsDatabaseUsed: true,
      iamDatabase: iamDbName,
      nativeRevocationStream: 'iam:security-events:v1 (fixed native contract; UUID tenant/event scope)',
      topologyTenantScopes: Object.values(tenants),
      hashes, checks, operations, observations, scopeCalls, policyDecisions, iamRpcOutputs, iamAuthority, verificationCalls, cacheLookups, revocationObservations, fixtures: fixtures.map(({rtspUrl, ...audit})=>audit), tenants, fixturesRetained: true,
      limitations: [
        'Native IAM signs actual guard permission responses; native Gateway verifies signatures/bindings. Supported native role/binding/catalog mutations, real Mongo security transaction/outbox, Configured signed publisher, healthy Redis and exact native subscriber consumption are exercised. Signaling drain is genuinely unserved, never ACK fabricated. The earlier separate21 proof covers subscriber disconnect/IAM outage; this runner does not repeat that proof. Synthetic identity/initial native bindings/catalog controls/local audit leaf are explicit. No OIDC, mTLS, Signaling drain, external effects or policy-audit persistence proof.',
        'Native count_zone publication/readiness/Analytics persistence and cold source rows are authoritative; camera/frame/worker inputs are synthetic. Camera-scope resolver does not supply cache identity, so no cached-camera-grant proof. No full-family acceptance, sensor/inference accuracy or live session proof.',
        'Native Analytics direct reader requires its existing default database; two unique UUID tenants isolate all writes there. No database cleanup or other-tenant mutation. Logical tenant namespace is recorded, not mislabeled as a separate database.',
        'Unused LPR authority routing throws if invoked. No product response fulfillment or manufactured completed rows. Request instance reflects caller selectors and is removed only from privacy scanning, while its original body remains retained.',
      ],
      ...extra,
    };
    const file = `iam-permission-mutations-connected-${new clock().toISOString().replaceAll(':', '-')}-${runId}.json`;
    fs.writeFileSync(path.join(__dirname, file), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ artifact: file, completed: receipt.completed, stage, checks, error: receipt.error }, null, 2));
  };
  const rpcAt = port => {
    const client = ClientProxyFactory.create({
      transport: Transport.TCP, options: { host: '127.0.0.1', port },
    });
    const send = (cmd, input) => firstValueFrom(client.send(
      { cmd }, { ...input, internalToken: process.env.INTERNAL_SERVICE_TOKEN },
    ).pipe(timeout(5000)));
    return { client, send };
  };
  const serve = async (controllers, providers, label) => {
    const port = await freePort();
    class OwnerModule {}
    Module({ controllers, providers })(OwnerModule);
    const app = await NestFactory.createMicroservice(OwnerModule, {
      transport: Transport.TCP, options: { host: '127.0.0.1', port }, logger: false, abortOnError: false,
    });
    const { HttpRpcExceptionFilter } = load(label, 'http-rpc-exception.filter');
    app.useGlobalFilters(new HttpRpcExceptionFilter());
    await bounded(app.listen(), `${label}_listen`);
    return { app, port };
  };

  const startAnalytics = async connection => {
    const perimeters = ownerModel('analytics', 'models/perimeter.model', 'PerimeterEntity', connection);
    const events = ownerModel('analytics', 'models/perimeter-event.model', 'PerimeterEventEntity', connection);
    await Promise.all([perimeters.init(), events.init()]);
    const { AnalyticsService } = load('analytics', 'services/analytics.service');
    const { AnalyticsDomainService } = load('analytics', 'domains/analytics/analytics.service');
    const { AnalyticsCoreController } = load('analytics', 'domains/analytics-core/analytics-core.controller');
    const { OperatorFactController, OPERATOR_FACT_SITE_READER } = load('analytics', 'operator-facts/operator-fact.controller');
    const { TopologyOperatorFactConfigurationOwner } = load('analytics', 'operator-facts/topology-operator-fact-configuration.owner');
    const { buildTopologyBackedOperatorFactReader } = load('analytics', 'operator-facts/topology-operator-fact-runtime');
    const { ANALYTICS_DEFAULT_DATABASE } = load('analytics', 'config/analytics-database');
    assert.equal(connection.db.databaseName, ANALYTICS_DEFAULT_DATABASE);
    const service = new AnalyticsService(
      perimeters, events, topologyModels.cameras, topologyModels.agents, topologyModels.zones,
      generic(connection, 'lnpr_events'), generic(connection, 'lpr_visit_sessions'),
      generic(connection, 'lpr_vehicle_policies'), { broadcast: () => {} }, undefined,
      generic(connection, 'alerts'), connection,
    );
    const configOwner = new TopologyOperatorFactConfigurationOwner();
    const reader = buildTopologyBackedOperatorFactReader(configOwner, connection);
    const served = await serve(
      [AnalyticsCoreController, OperatorFactController],
      [{ provide: AnalyticsDomainService, useValue: new AnalyticsDomainService(undefined, service) },
       { provide: OPERATOR_FACT_SITE_READER, useValue: reader }],
      'analytics',
    );
    const rpc = rpcAt(served.port);
    return {
      connection, events, perimeters, service, configOwner, reader,
      app: served.app, port: served.port, client: rpc.client, send: rpc.send,
    };
  };
  const stopAnalytics = async owner => {
    if (!owner) return;
    try { owner.client?.close(); } catch {}
    await owner.app?.close().catch(() => {});
    await owner.service?.onModuleDestroy().catch(() => {});
    await owner.configOwner?.onModuleDestroy().catch(() => {});
    await owner.connection?.close().catch(() => {});
  };
  const ingest = (owner, fixture, value, at, label) => owner.send(
    'analytics.ai_rule_measurements.ingest',
    {
      tenantId: fixture.tenantId,
      body: {
        tenantId: fixture.tenantId, siteId: fixture.siteId, agentId: fixture.agentId,
        registryId: fixture.id, cameraId: fixture.cameraId,
        calibrationVersion: fixture.calibrationVersion, topologyCursor: fixture.topologyCursor,
        geometryId: fixture.geometryId, ruleId: fixture.ruleId,
        criteriaRevisionId: `direct-criteria-${runId}`, criteriaHash: `sha256:${'a'.repeat(64)}`,
        eventId: `direct-count-${runId}-${label}`, occurredAt: new clock(at).toISOString(),
        sourceStreamName: 'synthetic:direct-fact', sourceMessageId: `direct-message-${runId}-${label}`,
        kind: 'count_data', intent: 'count_zone', objectClass: 'person',
        occupancy: value, subjectCount: value,
      },
      criteria: { intent: 'count_zone', severity: 'low', contributesToAnalytics: true },
    },
  );

  const startSignedIamOwner=async({connection,topologyPort,tenantId,siteA,permissionId='analytics.global_kpis.read'})=>{
    assert.equal(process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED,'true');
    assert(Buffer.byteLength(process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET)>=32);
    const definitions=[['permission','iam-permission','IamPermissionEntity','IamPermissionSchema'],
      ['role','iam-role','IamRoleEntity','IamRoleSchema'],['rolePermission','iam-role-permission','IamRolePermissionEntity','IamRolePermissionSchema'],
      ['binding','iam-principal-binding','IamPrincipalBindingEntity','IamPrincipalBindingSchema'],
      ['destroyedPrincipal','iam-destroyed-principal','IamDestroyedPrincipalEntity','IamDestroyedPrincipalSchema']];
    const models=Object.fromEntries(definitions.map(([key,file,entity,schema])=>[key,ownerModel('iam',`models/${file}.model`,entity,connection,schema)]));
    const principals={siteUser:randomUUID(),client:randomUUID(),denied:randomUUID()};const roleId=randomUUID();
    await models.permission.updateOne({key:permissionId},{$setOnInsert:{key:permissionId,service:'analytics',resource:'global_kpis',action:'read'}},{upsert:true});
    await models.role.create({tenantId,id:roleId,name:`Owned signed scope ${roleId}`,builtIn:false});
    await models.rolePermission.create({tenantId,roleId,permissionId});
    await models.binding.create([{id:randomUUID(),tenantId,principalType:'user',principalId:principals.siteUser,scope:'site',scopeId:siteA,roleId},
      {id:randomUUID(),tenantId,principalType:'client',principalId:principals.client,scope:'site',scopeId:siteA,roleId}]);
    const unused=name=>new Proxy({},{get(_target,key){if(key==='then'||typeof key==='symbol'||['onModuleInit','onModuleDestroy','onApplicationBootstrap','beforeApplicationShutdown','onApplicationShutdown'].includes(key))return undefined;
      return()=>{throw new Error(`unused native IAM dependency:${name}:${String(key)}`);};}});
    const {IamService}=load('iam','domain/iam.service');const {IamController}=load('iam','iam.controller');
    const {TopologyCameraReferencesClient}=load('iam','clients/topology-camera-references.client');
    const {AuthorizationSnapshotSigner}=load('iam','domain/authorization-snapshot-signer');
    const referenceClient=new TopologyCameraReferencesClient();
    models.securityOutbox=ownerModel('iam','models/live-reader-security-outbox.model','LiveReaderSecurityOutboxEntity',connection);await models.securityOutbox.init();const {LiveReaderSecurityOutboxService}=load('iam','domain/live-reader-security-outbox.service');const securityOutbox=new LiveReaderSecurityOutboxService(models.securityOutbox);await securityOutbox.verifyTransactionPathOnce();const iam=new IamService(models.permission,models.role,models.rolePermission,models.binding,models.destroyedPrincipal,{record:async entry=>operations.push({name:'controlled-IAM-audit-leaf',...entry})},securityOutbox);const {ConfiguredLiveReaderSecurityEventTransport}=load('iam','clients/configured-live-reader-security-event.transport');const transport=new ConfiguredLiveReaderSecurityEventTransport();const {LiveReaderSecurityOutboxDispatcher}=load('iam','domain/live-reader-security-outbox.dispatcher');const dispatcher=new LiveReaderSecurityOutboxDispatcher(models.securityOutbox,transport,securityOutbox);
    const types=Reflect.getMetadata('design:paramtypes',IamController);assert.equal(types.length,10);
    const providers=types.map((provide,index)=>({provide,useValue:index===0?iam:index===2?referenceClient:index===5?new AuthorizationSnapshotSigner():unused(provide.name)}));
    const served=await serve([IamController],providers,'iam');
    const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port:served.port}});
    const rpc=(cmd,body,scopeTenant=tenantId)=>firstValueFrom(client.send({cmd},{tenantId:scopeTenant,body,internalToken:process.env.IAM_INTERNAL_SERVICE_TOKEN}).pipe(timeout(5000)));
    let closed=false;
    return {port:served.port,models,principals,roleId,permissionId,dispatcher,mutation:(cmd,body={},id,scopeTenant=tenantId)=>firstValueFrom(client.send({cmd},{tenantId:scopeTenant,body,id,actorId:`synthetic-admin-${runId}`,internalToken:process.env.IAM_INTERNAL_SERVICE_TOKEN}).pipe(timeout(5000))),deleteBinding:id=>firstValueFrom(client.send({cmd:'iam.bindings.delete'},{tenantId,internalToken:process.env.IAM_INTERNAL_SERVICE_TOKEN,id,actorId:`synthetic-admin-${runId}`}).pipe(timeout(5000))),
      resolveAllowed:({principalIds,tenantId:scopeTenant=tenantId})=>rpc('iam.allowed_cameras.resolve',{principalType:'user',principalIds,permissionId},scopeTenant),
      resolvePermissions:({principalId,tenantId:scopeTenant=tenantId})=>rpc('iam.permissions.resolve_allowed_in_any_scope',{principalId,principalType:'user',requiredPermissions:[permissionId]},scopeTenant),
      close:async()=>{if(closed)return;closed=true;client.close();dispatcher.onModuleDestroy();await transport.close();await served.app.close();},
    };
  };
  const overall = setTimeout(() => {
    stage = 'watchdog';
    try { writeReceipt({ completed: false, error: { name: 'Error', message: '180-second watchdog expired' } }); } finally { process.exit(1); }
  }, 180_000);
  overall.unref();
  try {
    process.env.NODE_ENV = 'test';
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    process.env.INTERNAL_SERVICE_TOKEN = randomUUID();
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.IAM_INTERNAL_SERVICE_TOKEN = randomUUID();
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
    process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED = 'true';
    process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET = randomBytes(48).toString('hex');
    delete process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET_FILE;
    delete process.env.IAM_LIVE_READER_SECURITY_SIGNING_SECRET_FILE;
    process.env.IAM_ADMIN_PERMISSION_BYPASS = 'false';
    process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = 'false';
    process.env.IAM_TRACE_VERBOSE = 'false';
    process.env.IAM_CATALOG_MUTATION_ENABLED='true';process.env.IAM_CATALOG_GOVERNANCE_TENANT='platform';
    process.env.IAM_AUTHORIZATION_REVOCATION_REDIS_URL = 'redis://127.0.0.1:51471';process.env.REDIS_URL=process.env.IAM_AUTHORIZATION_REVOCATION_REDIS_URL;process.env.IAM_LIVE_READER_SECURITY_SIGNING_SECRET=process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET;process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN=randomUUID();delete process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE;const unservedSignaling=`http://127.0.0.1:${await freePort()}`;process.env.SIGNALING_INTERNAL_BASE_URL=unservedSignaling;process.env.SIGNALING_INTERNAL_ALLOWED_BASE_URLS=unservedSignaling;
    delete process.env.IAM_AUTHORIZATION_REVOCATION_REDIS_URL_FILE;
    delete process.env.REDIS_URL_FILE;
    process.env.IAM_SERVICE_TLS_ENABLED = 'false';
    process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK = 'false';
    process.env.TOPOLOGY_SYNC_MQTT_ENABLED = 'false';
    process.env.ANALYTICS_EXACT_CROSSING_ENABLED = 'false';
    for (const owner of ['TOPOLOGY', 'ANALYTICS', 'ALERTS', 'LPR', 'WATCHLIST', 'RECORDINGS']) {
      process.env[`${owner}_SERVICE_HOST`] = '127.0.0.1';
      process.env[`${owner}_SERVICE_TLS_ENABLED`] = 'false';
    }
    stage='actual_redis_healthy_preflight';
    const redisProbe=await bounded(new Promise(resolve=>{const socket=net.createConnection({host:'127.0.0.1',port:51471});
      socket.once('connect',()=>{socket.destroy();resolve({connected:true});});
      socket.once('error',error=>{socket.destroy();resolve({connected:false,code:error.code});});
      socket.setTimeout(1500,()=>{socket.destroy();resolve({connected:false,code:'TIMEOUT'});});
    }),'redis_refusal_probe',2000);
    revocationObservations.push({name:'real-loopback-Redis-probe',...redisProbe});assert.equal(redisProbe.connected,true,'Requires actual restored Redis');const Redis=require('ioredis');redisObserver=new Redis('redis://127.0.0.1:51471',{lazyConnect:true,maxRetriesPerRequest:1});await bounded(redisObserver.connect(),'owned_redis_read_connection');assert.equal(await redisObserver.ping(),'PONG');
    const initialHashes = capturePins();
    const sourceFile = __filename;
    const notesFile = path.join(__dirname, 'IAM-PERMISSION-MUTATIONS-CONNECTED-PREPARED.md');
    assert.ok(fs.existsSync(sourceFile) && fs.existsSync(notesFile), 'prepared harness/notes missing');
    const initialHarnessHash = hashFile(sourceFile), initialNotesHash = hashFile(notesFile);
    const prior = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
    assert.match(prior.dbName, /^workflow_reports_forecast_[a-f0-9]{32}$/);
    const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
    const connectOwner = name => bounded(mongoose.createConnection(uri, {
      dbName: name, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000,
    }).asPromise(), 'mongo_connect');
    dbName = load('analytics', 'config/analytics-database').ANALYTICS_DEFAULT_DATABASE;
    topologyConnection = await connectOwner(dbName);
    prerequisiteConnection = await connectOwner(prior.dbName);
    const retained = await prerequisiteConnection.collection('cameras').findOne({ tenantId: 'tenant-a', id: 'resource-a', siteId: 'site-a' });
    assert.ok(retained, 'retained native owner camera prerequisite is missing');
    await prerequisiteConnection.close(); prerequisiteConnection = null;

    const schemaRows = [
      ['sites', 'site.model', 'SiteEntity'], ['cameras', 'camera.model', 'CameraEntity'],
      ['agents', 'agent.model', 'AgentEntity'], ['zones', 'zone.model', 'ZoneEntity'],
      ['calibrations', 'camera-calibration.model', 'CameraCalibrationEntity'],
      ['frames', 'camera-calibration-frame.model', 'CameraCalibrationFrameEntity'],
      ['criteria', 'ai-rule-criteria.model', 'AiRuleCriteriaEntity'],
      ['events', 'topology-sync-event.model', 'TopologySyncEventEntity'],
      ['counters', 'sync-counter.model', 'SyncCounterEntity'],
      ['readiness', 'camera-calibration-readiness.model', 'CameraCalibrationReadinessEntity'],
      ['configuration', 'site-operator-fact-configuration.model', 'SiteOperatorFactConfigurationEntity'],
    ];
    for (const [key, module, entity] of schemaRows)
      topologyModels[key] = ownerModel('topology', `models/${module}`, entity, topologyConnection);
    await Promise.all(Object.values(topologyModels).map(model => model.init()));
    const { TopologySyncOutboxService } = load('topology', 'services/topology-sync-outbox.service');
    const { SitesService } = load('topology', 'services/sites.service');
    const { CamerasService } = load('topology', 'services/cameras.service');
    const { CameraCalibrationFramesService } = load('topology', 'services/camera-calibration-frames.service');
    const { AiRuleCriteriaService } = load('topology', 'services/ai-rule-criteria.service');
    const { CameraCalibrationsService } = load('topology', 'services/camera-calibrations.service');
    const { CameraCalibrationReadinessService } = load('topology', 'services/camera-calibration-readiness.service');
    const { DerivedMeasurementConfigurationService } = load('topology', 'services/derived-measurement-configuration.service');
    const { SiteOperatorFactConfigurationService } = load('topology', 'services/site-operator-fact-configuration.service');
    const { TopologyDomainService } = load('topology', 'domains/topology/topology.service');
    const { TopologyDomainController } = load('topology', 'domains/topology/topology.controller');
    const { SiteOperatorFactConfigurationController } = load('topology', 'domains/topology/site-operator-fact-configuration.controller');
    const outbox = new TopologySyncOutboxService(topologyModels.events, topologyModels.counters, topologyModels.agents);
    const sites = new SitesService(topologyModels.sites, topologyModels.agents, topologyModels.cameras, topologyModels.zones, outbox);
    const frames = new CameraCalibrationFramesService(topologyModels.frames, topologyModels.cameras);
    const criteria = new AiRuleCriteriaService(topologyModels.criteria, topologyModels.cameras, topologyModels.calibrations, outbox);
    const publication = new CameraCalibrationsService(topologyModels.calibrations, topologyModels.cameras, frames, outbox, criteria, topologyModels.agents, topologyModels.zones);
    stage = 'native_three_topology_publications';
    const { _id, ...template } = retained;
    const rows = [
      { key:'A', tenantId:tenants.A, value:7, timezone:'UTC', dayStart:'01:07' },
      { key:'B', tenantId:tenants.A, value:29, timezone:'Asia/Kolkata', dayStart:'02:29' },
      { key:'C', tenantId:tenants.B, value:83, timezone:'America/New_York', dayStart:'03:43' },
    ];
    for (const row of rows) {
      const cameraFixture = {...template, tenantId:row.tenantId, id:`registry-${row.key}-${runId}`, cameraId:`camera-${row.key}-${runId}`,
        siteId:`site-${row.key}-${runId}`, agentId:`agent-${row.key}-${runId}`, rtspUrl:'rtsp://example.invalid/scope-fixture',enabledAiRuleIntents:['count_zone']};
      await topologyModels.cameras.create(cameraFixture);
      fixture = {...cameraFixture, key:row.key, value:row.value, timezone:row.timezone, dayStart:row.dayStart,
        siteLabel:`PRIVATE_SITE_${row.key}_${runId}`, areaLabel:`PRIVATE_AREA_${row.key}_${runId}`, geometryId:`geometry-${row.key}-${runId}`, ruleId:`rule-${row.key}-${runId}`};
    await withClock(t0 - 86_400_000, () => sites.upsert({
      id: cameraFixture.siteId, name: fixture.siteLabel,
      reportingTime: { ianaTimezone: row.timezone, businessDayStartsAt: row.dayStart, boundaryDisambiguation: 'earlier', expectedPolicyVersion: 0 },
    }, row.tenantId, { id: `synthetic-owner-${runId}`, tenantId: row.tenantId, principalType: 'user' }));
    const captured = await withClock(t0 - 50_000, () => frames.create(row.tenantId, cameraFixture.id, {
      streamVariant: 'hd_ai', width: 640, height: 360, rotationDegrees: 0, mirrored: false,
      capturedAt: new clock(t0 - 50_000).toISOString(), mimeType: 'image/png',
      imageBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString('base64'),
    }));
    const draft = await withClock(t0 - 40_000, () => publication.saveDraft(row.tenantId, cameraFixture.id, {
      expectedDraftUpdatedAt: null,
      frame: { sourceFrameId: captured.data.frameId, frameHash: captured.data.frameHash, streamVariant: 'hd_ai', width: 640, height: 360, rotationDegrees: 0, mirrored: false },
      entranceLines: [], ignoreRegions: [],
      perimeterPolygons: [{ id: fixture.geometryId, name: fixture.areaLabel, enabled: true, areaType: 'perimeter', points: [{ x: 0.1, y: 0.1 }, { x: 0.7, y: 0.1 }, { x: 0.7, y: 0.7 }], rule: { ruleId: fixture.ruleId, intent: 'count_zone', objectClass: 'person', countBehavior: 'count_latest' } }],
    }));
    const published = await withClock(t0 - 30_000, () => publication.publishDraft(row.tenantId, cameraFixture.id, {}, {}, {
      expectedDraftUpdatedAt: draft.data.audit.updatedAt, publishRequestId: `scope-publication-${row.key}-${runId}`,
    }));
    fixture.calibrationVersion = published.data.calibrationVersion;
    const lastEvent = await topologyModels.events.findOne({ tenantId: row.tenantId }).sort({ seq: -1 }).lean();
    assert.ok(lastEvent);
    fixture.topologyCursor=String(lastEvent.seq);
    fixtures.push(fixture);
    }
    const readiness = new CameraCalibrationReadinessService(topologyModels.readiness, topologyModels.cameras, topologyModels.calibrations, topologyModels.events, topologyModels.criteria);
    const derived = new DerivedMeasurementConfigurationService(topologyModels.cameras, topologyModels.calibrations, topologyModels.readiness, topologyModels.agents, topologyModels.zones);
    const configuration = new SiteOperatorFactConfigurationService(topologyModels.configuration, topologyModels.sites, topologyModels.cameras, derived);
    const topologyArgs = Array(17).fill(undefined);
    topologyArgs[1] = new CamerasService(topologyModels.cameras);
    topologyArgs[2] = sites;
    topologyArgs[5] = publication;
    topologyArgs[11] = readiness;
    topologyArgs[16] = configuration;
    const { app, port } = await serve(
      [TopologyDomainController, SiteOperatorFactConfigurationController],
      [{ provide: TopologyDomainService, useValue: new TopologyDomainService(...topologyArgs) }],
      'topology',
    );
    topologyApp = app;
    process.env.TOPOLOGY_SERVICE_PORT = String(port);
    const topologyWire = rpcAt(port); topologyRpc = topologyWire.send; topologyClient = topologyWire.client;
    for (const fixture of fixtures) {
    await withClock(t0 - 20_000, () => topologyRpc('camera-calibration-readiness.ingest', {
      tenantId: fixture.tenantId,
      body: {
        tenantId: fixture.tenantId, registryId: fixture.id, cameraId: fixture.cameraId,
        agentId: fixture.agentId, siteId: fixture.siteId, status: 'ready',
        calibrationVersion: fixture.calibrationVersion, topologyCursor: fixture.topologyCursor,
        streamVariant: 'hd_ai', checkedAt: new clock(t0 - 20_000).toISOString(),
        appliedAt: new clock(t0 - 25_000).toISOString(), processorGeneration: `synthetic-worker-${runId}`,
        ruleReadiness: [{ geometryId: fixture.geometryId, ruleId: fixture.ruleId, intent: 'count_zone', status: 'ready', supportedMetricKinds: ['count'] }],
      },
    }));
    const ownedConfiguration = await withClock(t0, () => topologyRpc(
      'topology.operator_facts.configuration', { tenantId: fixture.tenantId, siteId: fixture.siteId },
    ));
    assert.equal(ownedConfiguration.authority.areas.length, 1);

    checks.push({ name: 'actual Topology policy/publication/readiness/configuration creates one area', passed: true, calibrationVersion: fixture.calibrationVersion, areaId: ownedConfiguration.authority.areas[0].areaId });

    }
    stage = 'native_authorized_site_without_drawing';
    const D={...template,tenantId:tenants.A,key:'D',id:`registry-D-${runId}`,cameraId:`camera-D-${runId}`,
      siteId:`site-D-${runId}`,agentId:`agent-D-${runId}`,rtspUrl:'rtsp://example.invalid/scope-fixture',enabledAiRuleIntents:[],
      siteLabel:`PRIVATE_SITE_D_${runId}`,timezone:'Pacific/Auckland',dayStart:'04:17'};
    await topologyModels.cameras.create(D);
    await withClock(t0-86_400_000,()=>sites.upsert({id:D.siteId,name:D.siteLabel,
      reportingTime:{ianaTimezone:D.timezone,businessDayStartsAt:D.dayStart,boundaryDisambiguation:'earlier',expectedPolicyVersion:0}},
      D.tenantId,{id:`synthetic-owner-${runId}`,tenantId:D.tenantId,principalType:'user'}));
    fixtures.push(D);
    assert.equal(await topologyModels.calibrations.countDocuments({tenantId:D.tenantId,registryId:D.id}),0);
    assert.equal(await topologyModels.readiness.countDocuments({tenantId:D.tenantId,registryId:D.id}),0);
    stage = 'analytics_initial_owner';
    analyticsConnection = await connectOwner(dbName);
    analyticsOwner = await startAnalytics(analyticsConnection);
    process.env.ANALYTICS_SERVICE_PORT = String(analyticsOwner.port);

    stage = 'native_counts';
    for (const row of fixtures.filter(row=>row.key!=='D')) {
      const reply=await withClock(t0,()=>ingest(analyticsOwner,row,row.value,t0,row.key));
      operations.push({key:row.key,reply});
      assert.equal(reply.data.persisted,true);
      const fact=await withClock(t0,()=>analyticsOwner.send('analytics.operator_facts.current',{tenantId:row.tenantId,siteId:row.siteId}));
      assert.equal(fact.areas.length,1); assert.equal(fact.areas[0].value,row.value);
    }
    stage='native_iam_scope_bindings';
    const [A,B,C]=fixtures;
    const emptySiteId=`site-empty-${runId}`;
    await withClock(t0-86_400_000,()=>sites.upsert({id:emptySiteId,name:`Owned empty IAM site ${runId}`},
      tenants.A,{id:`synthetic-owner-${runId}`,tenantId:tenants.A,principalType:'user'}));
    iamConnection=await connectOwner(iamDbName);assert(iamDbName.length<=63);
    nativeIam=await bounded(startSignedIamOwner({connection:iamConnection,topologyPort:port,
      tenantId:tenants.A,siteA:A.siteId}),'native_iam_start');
    const principals={viewerA:nativeIam.principals.siteUser,emptyA:randomUUID(),viewerD:randomUUID(),
      viewerC:randomUUID(),wrongrole:randomUUID(),nopermission:nativeIam.principals.denied};
    const foreignRole= randomUUID();
    await nativeIam.models.role.create({tenantId:tenants.B,id:foreignRole,name:`Owned C ${runId}`,builtIn:false});
    await nativeIam.models.rolePermission.create({tenantId:tenants.B,roleId:foreignRole,permissionId:nativeIam.permissionId});
    await nativeIam.models.binding.create([
      {id:randomUUID(),tenantId:tenants.A,principalType:'user',principalId:principals.emptyA,scope:'site',scopeId:emptySiteId,roleId:nativeIam.roleId},
      {id:randomUUID(),tenantId:tenants.A,principalType:'user',principalId:principals.viewerD,scope:'site',scopeId:D.siteId,roleId:nativeIam.roleId},
      {id:randomUUID(),tenantId:tenants.B,principalType:'user',principalId:principals.viewerC,scope:'site',scopeId:C.siteId,roleId:foreignRole},
      {id:randomUUID(),tenantId:tenants.A,principalType:'user',principalId:principals.wrongrole,scope:'site',scopeId:A.siteId,roleId:nativeIam.roleId},
    ]);
    const livePrincipal=randomUUID(),liveRole=randomUUID();await nativeIam.models.permission.updateOne({key:'camera.streams.read'},{$setOnInsert:{key:'camera.streams.read',service:'camera',resource:'streams',action:'read'}},{upsert:true});await nativeIam.models.role.create({tenantId:tenants.A,id:liveRole,name:`Owned live cache ${runId}`,builtIn:false});await nativeIam.models.rolePermission.create([{tenantId:tenants.A,roleId:liveRole,permissionId:nativeIam.permissionId},{tenantId:tenants.A,roleId:liveRole,permissionId:'camera.streams.read'}]);await nativeIam.models.binding.create({id:randomUUID(),tenantId:tenants.A,principalType:'user',principalId:livePrincipal,scope:'site',scopeId:A.siteId,roleId:liveRole});
    const identities={viewerLive:{tenantId:tenants.A,roles:['viewer'],principal:livePrincipal,expected:[A.id,A.cameraId]},
      viewerA:{tenantId:tenants.A,roles:['viewer'],principal:principals.viewerA,expected:[A.id,A.cameraId]},
      emptyA:{tenantId:tenants.A,roles:['viewer'],principal:principals.emptyA,expected:[]},
      viewerD:{tenantId:tenants.A,roles:['viewer'],principal:principals.viewerD,expected:[D.id,D.cameraId]},
      viewerC:{tenantId:tenants.B,roles:['viewer'],principal:principals.viewerC,expected:[C.id,C.cameraId]},
      wrongrole:{tenantId:tenants.A,roles:['operator'],principal:principals.wrongrole,expected:[A.id,A.cameraId]},
      nopermission:{tenantId:tenants.A,roles:['viewer'],principal:principals.nopermission,expected:[]},
    };
    for(const [name,identity] of Object.entries(identities).filter(([name])=>name!=='wrongrole')){
      const reply=await nativeIam.resolveAllowed({tenantId:identity.tenantId,principalIds:[identity.principal]});
      const permissionReply=await nativeIam.resolvePermissions({tenantId:identity.tenantId,principalId:identity.principal});
      iamAuthority.push({name,tenantId:identity.tenantId,principalId:identity.principal,reply,permissionReply,
        expected:[...identity.expected].sort(),expectedPermissions:name==='nopermission'?[]:name==='viewerLive'?['camera.streams.read',nativeIam.permissionId]:[nativeIam.permissionId]});
    }
    operations.push({name:'signed-native-IAM-constructed',snapshotSigningEnabled:true,signingMaterial:'process-only; omitted',unsignedHelperInvoked:false});
    coldConnection=await connectOwner(dbName);coldIamConnection=await connectOwner(iamDbName);
    assert.equal(nativeIam.models.binding.db,iamConnection);
    assert.equal(nativeIam.models.securityOutbox.db,iamConnection);
    assert.equal(iamConnection.db.databaseName,iamDbName);
    assert.equal(coldIamConnection.db.databaseName,iamDbName);assert.notEqual(coldIamConnection,iamConnection);
    const coldSnapshot=async()=>{
      const names=[...new Set([...Object.values(topologyModels).map(model=>model.collection.name),
        ...Object.values(nativeIam.models).filter(model=>model!==nativeIam.models.permission).map(model=>model.collection.name),
        analyticsOwner.perimeters.collection.name, analyticsOwner.events.collection.name])].sort();
      const result={};
      const iamCollections=new Set(Object.values(nativeIam.models).map(model=>model.collection.name));
      for(const name of names) result[name]=await (iamCollections.has(name)?coldIamConnection:coldConnection).collection(name).find({tenantId:{$in:Object.values(tenants)}}).sort({_id:1}).toArray();
      result[nativeIam.models.permission.collection.name]=await coldIamConnection.collection(nativeIam.models.permission.collection.name).find({key:nativeIam.permissionId}).sort({_id:1}).toArray();
      return result;
    };
    const before=await coldSnapshot();
    assert.equal(before[analyticsOwner.events.collection.name].length,3);
    operations.push({name:'cold-native-IAM-authority-inputs',permissionRows:before[nativeIam.models.permission.collection.name],
      roles:before[nativeIam.models.role.collection.name],rolePermissions:before[nativeIam.models.rolePermission.collection.name],
      bindings:before[nativeIam.models.binding.collection.name]});
    stage='native_gateway_bootstrap';
    const {AnalyticsController}=load('api-gateway','api/analytics/analytics.controller');
    const {AnalyticsService:GatewayAnalyticsService}=load('api-gateway','api/analytics/analytics.service');
    const {LprAuthorityRoutingService}=load('api-gateway','api/lpr/lpr-authority-routing.service');
    const {PermissionsResolverService}=load('api-gateway','auth/permissions-resolver.service');
    const {RolesGuard}=load('api-gateway','auth/roles.guard');
    const {PermissionsGuard}=load('api-gateway','auth/permissions.guard');
    const {AppI18nService}=load('api-gateway','i18n/app-i18n.service');
    const {RequestLanguageResolver}=load('api-gateway','i18n/request-language.resolver');
    const {ProblemDetailsFilter}=load('api-gateway','common/problem.filter');
    process.env.IAM_SERVICE_HOST='127.0.0.1'; process.env.IAM_SERVICE_PORT=String(nativeIam.port);
    nativeGrants=new PermissionsResolverService();
    // Passive RPC evidence capture: leave native responses and resolver parsing unchanged.
    const bodyAudit=body=>{if(!body?.authorizationContext)return body;const {sessionId,...context}=body.authorizationContext;return {...body,authorizationContext:{...context,sessionIdOmitted:true}};};
    const responseAudit=reply=>{if(!reply?.authorizationSnapshot)return reply;const {authorizationSnapshot:snapshot,...data}=reply;
      return {...data,authorizationSnapshot:{snapshotPresent:true,signaturePresent:typeof snapshot.signature==='string',
        principalType:snapshot.principalType,sessionKind:snapshot.sessionKind,sessionVersion:snapshot.sessionVersion,
        scopes:snapshot.scopes,permissionCount:Array.isArray(snapshot.permissions)?snapshot.permissions.length:null,tokenMaterialOmitted:true}};};
    const nativeSend=nativeGrants.iamClient.send.bind(nativeGrants.iamClient);
    nativeGrants.iamClient.send=(pattern,payload)=>nativeSend(pattern,payload).pipe(tap({
      next:reply=>{assert(iamRpcOutputs.length<300);iamRpcOutputs.push({cmd:pattern.cmd,tenantId:payload.tenantId,body:bodyAudit(payload.body),reply:responseAudit(reply)});},
      error:error=>iamRpcOutputs.push({cmd:pattern.cmd,tenantId:payload.tenantId,body:bodyAudit(payload.body),error:safeError(error)}),
    }));
    const cache=nativeGrants.authorizationCache;
    const nativeVerify=cache.verifyAndStore.bind(cache),nativeLookup=cache.lookup.bind(cache);
    cache.verifyAndStore=(response,binding)=>{
      const audit={command:binding.command,tenantId:binding.tenantId,principalId:binding.principalId,scopes:binding.scopes,
        sessionKind:binding.sessionKind,sessionVersion:binding.sessionVersion,snapshotPresent:!!response.authorizationSnapshot,
        signaturePresent:typeof response.authorizationSnapshot?.signature==='string',streamHealthy:cache.isRevocationStreamHealthy(),entriesBefore:cache.entries.size};
      try{const permissions=nativeVerify(response,binding);verificationCalls.push({...audit,accepted:true,permissions,entriesAfter:cache.entries.size});return permissions;}
      catch(error){verificationCalls.push({...audit,accepted:false,error:safeError(error),entriesAfter:cache.entries.size});throw error;}
    };
    cache.lookup=(binding,allowStale)=>{const result=nativeLookup(binding,allowStale);
      cacheLookups.push({command:binding.command,tenantId:binding.tenantId,principalId:binding.principalId,allowStale:!!allowStale,
        streamHealthy:cache.isRevocationStreamHealthy(),result});return result;};
    const resolveAllowed=nativeGrants.resolveAllowedCameraIds.bind(nativeGrants);
    nativeGrants.resolveAllowedCameraIds=async(tenant,type,ids,permission,ip,...rest)=>{
      const allowed=await resolveAllowed(tenant,type,ids,permission,ip,...rest);
      scopeCalls.push({tenant,type,principals:ids,permission,ip,allowed});return allowed;
    };
    // Explicit controlled audit leaf only; all authorization queries remain native RPC.
    nativeGrants.recordPolicyDecision=async input=>policyDecisions.push({tenantId:input.tenantId,actorId:input.actorId,
      decision:input.decision,reason:input.reason});
    const grants=nativeGrants;
    class GatewayModule {}
    Module({imports:[I18nModule.forRoot({fallbackLanguage:'en',loader:I18nJsonLoader,
      loaderOptions:{path:path.join(root,'services/api-gateway/src/i18n'),watch:false},resolvers:[RequestLanguageResolver]})],
      controllers:[AnalyticsController],providers:[GatewayAnalyticsService,AppI18nService,
        {provide:PermissionsResolverService,useValue:grants},
        {provide:LprAuthorityRoutingService,useValue:Object.fromEntries(['getLnprEvents','getLnprStats','getLprVisitSessions','getLprVisitSession','getLprVisitSummary'].map(name=>[name,()=>{throw new Error('Unused LPR leaf invoked');}]))}]})(GatewayModule);
    gateway=await bounded(NestFactory.create(GatewayModule,{logger:false,abortOnError:false}),'gateway_create');
    gatewayProxy=gateway.get(GatewayAnalyticsService);
    gateway.use((req,_res,next)=>{
      const name=/^Bearer synthetic-([a-zA-Z0-9-]+)$/.exec(req.headers.authorization??'')?.[1];
      const identity=identities[name];
      if(identity) req.user={sub:identity.principal,tenantId:identity.tenantId,principalType:'user',principalIds:[identity.principal],roles:identity.roles,permissions:[],sid:`synthetic-session-${name}-${runId}`,raw:{session_version:1}};
      next();
    });
    gateway.useGlobalGuards(new RolesGuard(new Reflector()),new PermissionsGuard(new Reflector(),grants));
    gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
    await bounded(gateway.listen(0,'127.0.0.1'),'gateway_listen');
    const url=`http://127.0.0.1:${gateway.getHttpServer().address().port}/api/analytics/operator-facts`;
    const {IamAuthorizationRevocationSubscriber,iamAuthorizationRevocationStreamHealthy}=load('api-gateway','auth/iam-authorization-revocation-subscriber.service');
    revocationSubscriber=new IamAuthorizationRevocationSubscriber(nativeGrants);revocationSubscriber.onModuleInit();
    assert(revocationSubscriber.redis,'Native revocation Redis client must be constructed');
    let nativeXreadCalls=0;const actualXread=revocationSubscriber.redis.xread.bind(revocationSubscriber.redis);revocationSubscriber.redis.xread=(...args)=>{nativeXreadCalls++;return actualXread(...args);};await waitUntil(()=>iamAuthorizationRevocationStreamHealthy()&&cache.isRevocationStreamHealthy()&&nativeXreadCalls>0,'native_healthy_subscription');const apply=nativeGrants.applySignedAuthorizationRevocation.bind(nativeGrants);nativeGrants.applySignedAuthorizationRevocation=event=>{const before=cache.entries.size;const accepted=apply(event);revocationObservations.push({name:'actual-signed-stream-event',eventId:event.eventId,type:event.type,tenantId:event.tenantId,accepted,entriesBefore:before,entriesAfter:cache.entries.size});return accepted;};
    const cases=[
      {name:'signed-own-site-first',who:'viewerA',query:`siteId=${A.siteId}`,status:200,visible:['A'],positive:true},
      {name:'signed-own-site-identical-repeat',who:'viewerA',query:`siteId=${A.siteId}`,status:200,visible:['A'],positive:true},
      {name:'signed-live-site-first',who:'viewerLive',query:`siteId=${A.siteId}`,status:200,visible:['A'],positive:true},
      {name:'signed-live-site-identical-repeat',who:'viewerLive',query:`siteId=${A.siteId}`,status:200,visible:['A'],positive:true},
      {name:'signed-foreign-tenant',who:'viewerC',query:`siteId=${A.siteId}`,status:404,visible:[]},
      {name:'signed-unbound-principal',who:'nopermission',query:`siteId=${A.siteId}`,status:403,visible:[]},
      {name:'signed-wrong-site-scope',who:'viewerA',query:`siteId=${B.siteId}`,status:403,visible:[]},
    ];
    const capture=async test=>{
      stage=`http_${test.name}`;const rpcStart=iamRpcOutputs.length,verifyStart=verificationCalls.length,lookupStart=cacheLookups.length;
      // Real wall clock for signature freshness; named fixture clock is only for owner input writes.
      const response=await fetch(`${url}?${test.query}`,{headers:{authorization:`Bearer synthetic-${test.who}`},signal:AbortSignal.timeout(10000)});
      const text=await response.text();let body;try{body=JSON.parse(text);}catch{body={unparsed:text.slice(0,2000)};}
      const observed={...test,statusObserved:response.status,body,iamRpcOutputs:iamRpcOutputs.slice(rpcStart),
        verificationCalls:verificationCalls.slice(verifyStart),cacheLookups:cacheLookups.slice(lookupStart),
        nativeRevocationStreamHealthy:iamAuthorizationRevocationStreamHealthy(),nativeCacheStreamHealthy:cache.isRevocationStreamHealthy(),nativeCacheEntries:cache.entries.size};
      observations.push(observed);return observed;
    };
    const failures=[];
    const check=(name,work)=>{try{work();checks.push({name,passed:true});}catch(error){checks.push({name,passed:false,error:safeError(error)});failures.push(name);}};
    const snapshot=async()=>{
      const result={};for(const [key,model] of Object.entries(nativeIam.models))result[key]=await coldIamConnection.collection(model.collection.name).find({}).sort({_id:1}).toArray();return result;
    };
    const events=()=>nativeIam.models.securityOutbox.find({tenantId:{$in:Object.values(tenants)}}).sort({occurredAt:1,eventId:1}).lean();
    const mutate=async(name,cmd,body={},id,scopeTenant=tenants.A)=>{
      stage=name;const beforeRows=await events(),known=new Set(beforeRows.map(x=>x.eventId));
      const reply=await nativeIam.mutation(cmd,body,id,scopeTenant);
      const rows=(await events()).filter(x=>!known.has(x.eventId));
      const operation={name,cmd,reply,events:rows,dispatches:[]};operations.push(operation);
      // Actual global dispatcher, actual persisted due times. Only this UUID database has jobs.
      for(let attempt=0;attempt<80&&rows.some(row=>!revocationObservations.some(x=>x.eventId===row.eventId&&x.accepted));attempt++){
        operation.dispatches.push(await nativeIam.dispatcher.dispatchOne());
        await new Promise(ok=>setTimeout(ok,15));
      }
      for(const row of rows)await waitUntil(()=>revocationObservations.some(x=>x.eventId===row.eventId&&x.accepted),`exact-${name}-${row.eventId}`);
      operation.coldAfter=await snapshot();return operation;
    };
    const cached=async(name,who,site=A,status=200,value=7)=>{
      const test={name,who,query:`siteId=${site.siteId}`,status,visible:status===200?[site.key]:[],positive:status===200,expectedValue:value};
      await capture({...test,name:name+'-first'});return capture({...test,name:name+'-repeat'});
    };
    const identity=(name,principal)=>{identities[name]={tenantId:tenants.A,roles:['viewer'],principal};return name;};
    const permission=nativeIam.permissionId,live='camera.streams.read',other='alerts.alerts.read';
    // Permission catalog/other-tenant rows are declared owner model fixture inputs, never success replies.
    await nativeIam.models.permission.updateOne({key:other},{$setOnInsert:{key:other,service:'alerts',resource:'alerts',action:'read'}},{upsert:true});
    const unrelatedTenant=`unrelated-${runId}`,unrelatedRole=randomUUID(),unrelatedPrincipal=randomUUID();
    await nativeIam.models.role.create({tenantId:unrelatedTenant,id:unrelatedRole,name:'Unrelated control'});
    await nativeIam.models.rolePermission.create({tenantId:unrelatedTenant,roleId:unrelatedRole,permissionId:other});
    await nativeIam.models.binding.create({id:randomUUID(),tenantId:unrelatedTenant,roleId:unrelatedRole,principalType:'user',principalId:unrelatedPrincipal,scope:'global'});
    const unrelatedBefore=await snapshot();
    const role=async(name,permissions)=>{
      const id=randomUUID();await mutate(name+'-role-create','iam.roles.upsert',{id,name,permissionIds:permissions});return id;
    };
    const grant=async(name,principal,roleId,site=A)=>{
      const op=await mutate(name,'iam.bindings.upsert',{principalType:'user',principalId:principal,roleId,scope:'site',scopeId:site.siteId});return op.reply;
    };

    // First non-live grant evicts an actual signed cached denial.
    const firstPrincipal=randomUUID(),firstWho=identity('firstGrant',firstPrincipal);
    const denied=await cached('first-nonlive-cached-denial',firstWho,A,403);
    check('actual empty-permission denial cached before first grant',()=>assert(denied.cacheLookups.some(x=>x.result.status==='hit'&&x.result.permissions.length===0)));
    const firstRole=await role('First non-live grant',[permission]);
    const firstBinding=await grant('first-nonlive-binding-created',firstPrincipal,firstRole);
    await cached('first-nonlive-after-grant',firstWho);
    const firstOp=operations.find(x=>x.name==='first-nonlive-binding-created');
    check('first non-live grant persists and emits one expansion',()=>{assert.equal(firstOp.events.length,1);assert.equal(firstOp.events[0].authorizationChange,'expansion');assert(firstOp.coldAfter.binding.some(x=>x.id===firstBinding.id));});
    const noop=await mutate('identical-binding-replay','iam.bindings.upsert',{principalType:'user',principalId:firstPrincipal,roleId:firstRole,scope:'site',scopeId:A.siteId});
    check('identical natural-key binding replay is silent and returns original ID',()=>{assert.equal(noop.events.length,0);assert.equal(noop.reply.id,firstBinding.id);});
    await mutate('nonlive-role-deletion','iam.roles.delete',{},firstRole);
    await cached('nonlive-role-delete-denial',firstWho,A,403);
    check('role deletion cold removes role/mappings/binding and emits reduction',()=>{const op=operations.find(x=>x.name==='nonlive-role-deletion');assert.equal(op.events.length,1);assert.equal(op.events[0].authorizationChange,'reduction');for(const key of ['role','rolePermission','binding'])assert(!op.coldAfter[key].some(x=>x.id===firstRole||x.roleId===firstRole));});

    // A live permission remains present throughout removal and mixed replacement.
    const setPrincipal=randomUUID(),setWho=identity('permissionSet',setPrincipal),setRole=await role('Permission set',[permission,live]);
    await grant('permission-set-grant',setPrincipal,setRole);await cached('permission-set-initial',setWho);
    await mutate('role-permission-remove-live-unchanged','iam.roles.upsert',{id:setRole,name:'Permission set',permissionIds:[live]});
    await cached('role-permission-removal-denial',setWho,A,403);
    await mutate('role-permission-add','iam.roles.upsert',{id:setRole,name:'Permission set',permissionIds:[live,permission]});
    await cached('role-permission-add-allow',setWho);
    await mutate('role-permission-mixed-live-unchanged','iam.roles.upsert',{id:setRole,name:'Permission set',permissionIds:[live,other]});
    await cached('role-permission-mixed-denial',setWho,A,403);
    const roleNoop=await mutate('identical-role-permission-replay','iam.roles.upsert',{id:setRole,name:'Permission set',permissionIds:[other,live,live]});
    check('normalized identical role set silent; removal/mixed reduction and addition expansion',()=>{
      assert.equal(roleNoop.events.length,0);for(const [name,change] of [['role-permission-remove-live-unchanged','reduction'],['role-permission-mixed-live-unchanged','reduction'],['role-permission-add','expansion']]){const op=operations.find(x=>x.name===name);assert.equal(op.events.length,1);assert.equal(op.events[0].authorizationChange,change);}assert(roleNoop.coldAfter.rolePermission.some(x=>x.roleId===setRole&&x.permissionId===live));
    });

    // Role, site and principal replacement operate on the same real stored binding.
    const oldPrincipal=randomUUID(),newPrincipal=randomUUID(),oldWho=identity('bindingOld',oldPrincipal),newWho=identity('bindingNew',newPrincipal);
    const allowRole=await role('Binding allow',[permission]),denyRole=await role('Binding no analytics',[other]);
    const moved=await grant('binding-replacement-grant',oldPrincipal,allowRole);await cached('binding-replacement-initial',oldWho);
    const bindingBody=(principalId,roleId,site)=>({principalType:'user',principalId,roleId,scope:'site',scopeId:site.siteId});
    await mutate('binding-role-replace','iam.bindings.upsert',bindingBody(oldPrincipal,denyRole,A),moved.id);await cached('binding-role-denied',oldWho,A,403);
    await mutate('binding-role-restore','iam.bindings.upsert',bindingBody(oldPrincipal,allowRole,A),moved.id);await cached('binding-role-restored',oldWho);
    await mutate('binding-site-replace','iam.bindings.upsert',bindingBody(oldPrincipal,allowRole,B),moved.id);
    await cached('binding-site-A-denied',oldWho,A,403);await cached('binding-site-B-allowed',oldWho,B,200,29);
    await cached('binding-new-principal-cached-denial',newWho,B,403);
    await mutate('binding-principal-replace','iam.bindings.upsert',bindingBody(newPrincipal,allowRole,B),moved.id);
    await cached('binding-old-principal-denied',oldWho,B,403);await cached('binding-new-principal-allowed',newWho,B,200,29);
    check('principal replacement emits old reduction plus new expansion with exact owner principals',()=>{
      const op=operations.find(x=>x.name==='binding-principal-replace');assert.equal(op.events.length,2);
      const hash=p=>'sha256:'+createHash('sha256').update(p).digest('hex');
      assert(op.events.some(x=>x.principalIdHash===hash(oldPrincipal)&&x.authorizationChange==='reduction'));
      assert(op.events.some(x=>x.principalIdHash===hash(newPrincipal)&&x.authorizationChange==='expansion'));
      assert(op.coldAfter.binding.some(x=>x.id===moved.id&&x.principalId===newPrincipal&&x.scopeId===B.siteId));
      for(const name of ['binding-role-replace','binding-site-replace'])assert.equal(operations.find(x=>x.name===name).events[0].authorizationChange,'reduction');
    });

    // Explicit IO rejection at the real outbox model append boundary; no replacement success.
    const rollbackBefore=await snapshot(),insert=nativeIam.models.securityOutbox.insertMany;
    let appendFaults=0;nativeIam.models.securityOutbox.insertMany=function(...args){appendFaults++;return Promise.reject(new Error('controlled_outbox_append_io_failure'));};
    let rollbackError;try{await nativeIam.mutation('iam.roles.upsert',{id:allowRole,name:'Binding allow',permissionIds:[other]});}catch(error){rollbackError=safeError(error);}finally{nativeIam.models.securityOutbox.insertMany=insert;}
    const rollbackAfter=await snapshot();operations.push({name:'actual-transaction-outbox-IO-fault',appendFaults,error:rollbackError,coldBefore:rollbackBefore,coldAfter:rollbackAfter});
    check('native transaction rollback preserves role/mapping/binding/outbox on real append-boundary IO fault',()=>{assert(rollbackError);assert.equal(appendFaults,1);assert.deepEqual(rollbackAfter,rollbackBefore);});
    await mutate('role-permission-retry-after-IO-fault','iam.roles.upsert',{id:allowRole,name:'Binding allow',permissionIds:[other]});await cached('rollback-retry-denial',newWho,B,403);
    await mutate('catalog-target-role-restore','iam.roles.upsert',{id:allowRole,name:'Binding allow',permissionIds:[permission]});await cached('catalog-before-delete-allow',newWho,B,200,29);
    const catalog=await mutate('catalog-permission-deletion','iam.permissions.delete',{},permission,'platform');
    await cached('catalog-after-delete-denial',newWho,B,403);
    check('catalog deletion removes exact permission/mappings and publishes affected principal reductions',()=>{assert(catalog.events.length>0);assert(catalog.events.every(x=>x.reason==='permission_deleted'&&x.authorizationChange==='reduction'));assert(!catalog.coldAfter.permission.some(x=>x.key===permission));assert(!catalog.coldAfter.rolePermission.some(x=>x.permissionId===permission));});
    const catalogNoop=await mutate('catalog-delete-replay','iam.permissions.delete',{},permission,'platform');
    check('catalog deletion replay is silent',()=>assert.equal(catalogNoop.events.length,0));
    const final=await snapshot();
    check('unrelated tenant authority and outbox unchanged by all owned mutation paths',()=>{for(const key of Object.keys(final))assert.deepEqual(final[key].filter(x=>x.tenantId===unrelatedTenant),unrelatedBefore[key].filter(x=>x.tenantId===unrelatedTenant));});
    const topologyAfter=await coldSnapshot();
    check('native Topology and Analytics source rows unchanged by IAM workflows',()=>{for(const name of Object.keys(before).filter(name=>!Object.values(nativeIam.models).some(model=>model.collection.name===name)))assert.deepEqual(topologyAfter[name],before[name]);});
    for(const reply of observations)check(reply.name,()=>{assert.equal(reply.statusObserved,reply.status);const {instance,...owned}=reply.body,scan=JSON.stringify(owned);for(const row of fixtures.filter(row=>!reply.visible.includes(row.key)))for(const canary of [row.siteLabel,row.areaLabel,row.id,row.cameraId,row.geometryId,row.ruleId])if(canary)assert(!scan.includes(canary),'owner-canary leak');if(reply.positive){assert.equal(reply.body.areas.length,1);assert.equal(reply.body.areas[0].value,reply.expectedValue);} });
    check('every changed-principal first request revalidates actual IAM rather than serving the previous cached grant',()=>{
      for(const prefix of ['first-nonlive-after-grant','nonlive-role-delete-denial','role-permission-removal-denial','role-permission-add-allow','role-permission-mixed-denial','binding-role-denied','binding-role-restored','binding-site-A-denied','binding-old-principal-denied','binding-new-principal-allowed','rollback-retry-denial','catalog-before-delete-allow','catalog-after-delete-denial']){
        const response=observations.find(x=>x.name===prefix+'-first');assert(response, prefix);
        assert(response.iamRpcOutputs.some(x=>x.cmd==='iam.permissions.resolve'),prefix+' must resolve real IAM');
        assert(!response.cacheLookups.some(x=>x.result.status==='hit'),prefix+' cannot hit old permission cache');
      }
    });
    const delivery=operations.filter(x=>Array.isArray(x.events));check('every native committed mutation event independently published and consumed by exact event identity',()=>{for(const op of delivery)for(const event of op.events){assert(revocationObservations.some(x=>x.eventId===event.eventId&&x.accepted));assert(final.securityOutbox.some(x=>x.eventId===event.eventId&&x.streamPublishedAt instanceof Date));} });
    stage='postflight_hash_guard';assert.deepEqual(capturePins(),initialHashes);assert.equal(hashFile(__filename),initialHarnessHash);assert.equal(hashFile(notesFile),initialNotesHash);
    stage=failures.length?'native_mutation_gap':'complete';
    writeReceipt({completed:failures.length===0,failures,sourceHashesStable:true});
    if(failures.length)process.exitCode=1;
  } catch(error){failure=safeError(error);writeReceipt({completed:false,error:failure});process.exitCode=1;}
  finally {
    clearTimeout(overall);global.Date=clock;
    try{gatewayProxy?.alertsClient?.close();gatewayProxy?.alertsAuthorityClient?.close();}catch{}
    await bounded(gateway?.close()??Promise.resolve(),'gateway_close',5000).catch(()=>{});
    try{nativeGrants?.iamClient?.close();nativeGrants?.policyAuditClient?.close();}catch{}
    if(nativeIam)await bounded(nativeIam.close(),'iam_close',5000).catch(()=>{});
    if(redisObserver)await bounded(redisObserver.quit(),'owned_redis_observer_close',5000).catch(()=>redisObserver.disconnect(false));
    if(revocationSubscriber)await bounded(revocationSubscriber.onModuleDestroy(),'revocation_subscriber_close',5000).catch(()=>{});
    await stopAnalytics(analyticsOwner);
    if(topologyClient)topologyClient.close();
    if(topologyApp)await bounded(topologyApp.close(),'topology_close',5000).catch(()=>{});
    if(!analyticsOwner&&analyticsConnection)await bounded(analyticsConnection.close(),'mongo_close',5000).catch(()=>{});
    for(const connection of [coldIamConnection,iamConnection,coldConnection,prerequisiteConnection,topologyConnection])if(connection)await bounded(connection.close(),'mongo_close',5000).catch(()=>{});
  }
}
main().catch(error=>{console.error(safeError(error));process.exitCode=1;});
