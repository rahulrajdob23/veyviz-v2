const path = require('node:path');
process.env.REPORTS_INTEGRATION_MONGO_URI = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
process.env.ALERTS_SNAPSHOT_FIXTURE_TENANT = 'report-snapshot-e3ea77b4-9376-4fe0-864f-bfee67b46a96';
process.chdir(path.resolve(__dirname, '../../../../services/reports'));
require(path.resolve(process.cwd(), '../../node_modules/jest')).runCLI({
  _: ['src/services/report-alerts-owner.integration.spec.ts'], runInBand: true,
  config: JSON.stringify({ ...require(path.resolve(process.cwd(),'package.json')).jest,
    rootDir:path.resolve(process.cwd(),'src'),
    transform:{'^.+\\.ts$':[path.resolve(process.cwd(),'../../node_modules/ts-jest'),{diagnostics:{warnOnly:true}}]},
  }),
}, [process.cwd()]).then(({results}) => { process.exitCode = results.success ? 0 : 1; });
