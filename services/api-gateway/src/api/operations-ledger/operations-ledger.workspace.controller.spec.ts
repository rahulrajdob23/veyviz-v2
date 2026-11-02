import 'reflect-metadata';
import { PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { OperationsLedgerController } from './operations-ledger.controller';

describe('Alerts triage Ledger route', () => {
  it('keeps versioned mutation routes on the existing review permission', () => {
    for (const [method, path] of [
      ['reviewEventV2', 'v2/events/:id/review'], ['decideExceptionV2', 'v2/exceptions/:id/decision'],
      ['taskAction', 'v1/events/:id/task-action'],
      ['taskCapabilities', 'v1/events/:id/task-capabilities'],
    ] as const) {
      expect(Reflect.getMetadata(PATH_METADATA, OperationsLedgerController.prototype[method])).toBe(path);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, OperationsLedgerController.prototype[method])).toEqual(['operations.events.review']);
    }
    expect(Reflect.getMetadata(PATH_METADATA, OperationsLedgerController.prototype.reviewEvent)).toBe('events/:id/review');
  });
  it('keeps full Ledger permission distinct from ordinary Alerts read', () => {
    expect(Reflect.getMetadata(PATH_METADATA, OperationsLedgerController.prototype.alertTriage)).toBe('alert-triage');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, OperationsLedgerController.prototype.alertTriage)).toEqual(['operations.ledger.read']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, OperationsLedgerController.prototype.reportData)).toEqual(['operations.reports.run']);
  });
  it('requires rule-write permission for tenant task policy endpoints', () => {
    for (const method of ['taskPolicyRead', 'taskPolicyWrite'] as const) {
      expect(Reflect.getMetadata(PATH_METADATA, OperationsLedgerController.prototype[method])).toBe('v1/task-policy');
      expect(Reflect.getMetadata(PERMISSIONS_KEY, OperationsLedgerController.prototype[method])).toEqual(['operations.rules.write']);
    }
  });
});
