import 'reflect-metadata';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { OperationsLedgerController } from './operations-ledger.controller';

describe('Alerts triage Ledger route', () => {
  it('keeps versioned mutation routes on the existing review permission', () => {
    for (const [method, path] of [
      ['reviewEventV2', 'v2/events/:id/review'], ['decideExceptionV2', 'v2/exceptions/:id/decision'],
      ['taskAction', 'v1/events/:id/task-action'],
      ['incidentTaskContext', 'v1/incidents/task-context'],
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
  it('requires admin context-write for the read-only routing area capability', () => {
    const read = OperationsLedgerController.prototype.routingAreaCapability;
    expect(Reflect.getMetadata(PATH_METADATA, read)).toBe('v1/routing-areas');
    expect(Reflect.getMetadata(METHOD_METADATA, read)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(ROLES_KEY, read)).toEqual(['admin']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, read)).toEqual(['operations.context.write']);
  });

  it('keeps routing area creation on the explicit admin context-write POST route', () => {
    const create = OperationsLedgerController.prototype.createRoutingArea;
    expect(Reflect.getMetadata(PATH_METADATA, create)).toBe('v1/routing-areas');
    expect(Reflect.getMetadata(METHOD_METADATA, create)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(ROLES_KEY, create)).toEqual(['admin']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, create)).toEqual(['operations.context.write']);
    expect(Reflect.getMetadata(PATH_METADATA, OperationsLedgerController.prototype.upsertArea)).toBe('areas');
  });
  it('requires rule-write permission for tenant task policy endpoints', () => {
    for (const method of ['taskPolicyRead', 'taskPolicyWrite'] as const) {
      expect(Reflect.getMetadata(PATH_METADATA, OperationsLedgerController.prototype[method])).toBe('v1/task-policy');
      expect(Reflect.getMetadata(PERMISSIONS_KEY, OperationsLedgerController.prototype[method])).toEqual(['operations.rules.write']);
    }
  });
});
