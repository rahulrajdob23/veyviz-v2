import { readFileSync } from 'node:fs';
import { verifyCommandTowerCoreWorkload } from '../command-tower/core-workload-verifier';
import type { CommandTowerCoreOwnerReadDependencies } from './command-tower-authorized-read';
import { CommandTowerLedgerScope } from './command-tower-ledger-authority.provider';
import { createVeyvizCommandTowerLedgerBrowserVerifier } from './command-tower-ledger-browser-verifier';

export const COMMAND_TOWER_CORE_LEDGER_AUTHORITY_V3 = Symbol('COMMAND_TOWER_CORE_LEDGER_AUTHORITY_V3');

function configuredCoreRead(scope: CommandTowerLedgerScope): CommandTowerCoreOwnerReadDependencies | undefined {
  if (process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED !== 'true') return undefined;
  const audience = process.env.VEYVIZ_COMMAND_TOWER_LEDGER_BROWSER_AUDIENCE?.trim();
  const clientId = process.env.VEYVIZ_COMMAND_TOWER_LEDGER_BROWSER_CLIENT_ID?.trim();
  const coreServiceAccountUid = process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_SERVICE_ACCOUNT_UID?.trim();
  if (!audience || !clientId || !coreServiceAccountUid) return undefined;

  return {
    enabled: true,
    verifyBrowserAccess: createVeyvizCommandTowerLedgerBrowserVerifier(audience, clientId),
    currentAuthority: { resolve: scope.resolveCore.bind(scope) },
    async verifyCoreWorkload(token) {
      return verifyCommandTowerCoreWorkload(token, {
        kubeApiOrigin: 'https://kubernetes.default.svc',
        kubeApiCa: readFileSync('/run/command-tower-ledger-review/ca.crt'),
        reviewerToken: readFileSync('/run/command-tower-ledger-review/token', 'utf8').trim(),
        coreNamespace: 'veyviz-staging',
        coreServiceAccountUid,
        now: () => Math.floor(Date.now() / 1000),
      });
    },
  };
}

export const commandTowerCoreLedgerAuthorityProvider = {
  provide: COMMAND_TOWER_CORE_LEDGER_AUTHORITY_V3,
  useFactory: configuredCoreRead,
  inject: [CommandTowerLedgerScope],
};
