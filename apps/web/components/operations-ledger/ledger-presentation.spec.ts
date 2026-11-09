import {
  OperationsAreaTypeSchema, OperationsAreaCameraRoleSchema, OperationsContextTypeSchema,
  OperationsDeployabilityStatusSchema, OperationsEvidenceHealthStatusSchema,
  OperationsFinancialBasisStatusSchema, OperationsLedgerEventStatusSchema, OperationsRulePackIdSchema,
} from '@veyviz/shared/dist/domain/operations-ledger';
import { ledgerTerm } from './ledger-presentation';

it('projects every supported Ledger enum in English without machine keys', () => {
  const schemas = [OperationsAreaTypeSchema, OperationsAreaCameraRoleSchema, OperationsContextTypeSchema,
    OperationsDeployabilityStatusSchema, OperationsEvidenceHealthStatusSchema,
    OperationsFinancialBasisStatusSchema, OperationsLedgerEventStatusSchema, OperationsRulePackIdSchema];
  for (const schema of schemas) for (const key of schema.options) {
    expect(ledgerTerm(key, 'en')).not.toBe('Unavailable');
    expect(ledgerTerm(key, 'en')).not.toContain('_');
  }
});

it('does not promote unknown enum values into operator labels', () => {
  expect(ledgerTerm('private_new_status', 'en')).toBe('Unavailable');
  expect(ledgerTerm(undefined, 'en')).toBe('Unavailable');
});
it('distinguishes a configured Alert source and its bounded or unverified reported time',()=>{
 expect(ledgerTerm('generic_alert')).toBe('Configured alert response');
 expect(ledgerTerm('producer_reported_unverified')).toContain('unverified');
 expect(ledgerTerm('producer_reported_bounded')).toContain('configured clock bounds');
 expect(ledgerTerm('producer_reported_unverified','ar')).not.toBe('غير متاح');
});
