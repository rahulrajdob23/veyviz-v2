import 'reflect-metadata';
import { PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { OperationsLedgerController } from './operations-ledger.controller';

describe('Alerts triage Ledger route', () => {
  it('keeps full Ledger permission distinct from ordinary Alerts read', () => {
    expect(Reflect.getMetadata(PATH_METADATA, OperationsLedgerController.prototype.alertTriage)).toBe('alert-triage');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, OperationsLedgerController.prototype.alertTriage)).toEqual(['operations.ledger.read']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, OperationsLedgerController.prototype.reportData)).toEqual(['operations.reports.run']);
  });
});
