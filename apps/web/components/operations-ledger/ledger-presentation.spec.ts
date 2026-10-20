import {
  OperationsAreaTypeSchema, OperationsAreaCameraRoleSchema, OperationsContextTypeSchema,
  OperationsDeployabilityStatusSchema, OperationsEvidenceHealthStatusSchema,
  OperationsFinancialBasisStatusSchema, OperationsLedgerEventStatusSchema, OperationsRulePackIdSchema,
} from '@veyviz/shared/dist/domain/operations-ledger';
import { ledgerTerm } from './ledger-presentation';

it('projects every supported Ledger enum in English and Arabic without machine keys', () => {
  const schemas = [OperationsAreaTypeSchema, OperationsAreaCameraRoleSchema, OperationsContextTypeSchema,
    OperationsDeployabilityStatusSchema, OperationsEvidenceHealthStatusSchema,
    OperationsFinancialBasisStatusSchema, OperationsLedgerEventStatusSchema, OperationsRulePackIdSchema];
  for (const schema of schemas) for (const key of schema.options) {
    expect(ledgerTerm(key, 'en')).not.toBe('Unavailable');
    expect(ledgerTerm(key, 'ar')).toMatch(/[\u0600-\u06ff]/);
    expect(ledgerTerm(key, 'en')).not.toContain('_');
  }
});

it('does not promote unknown enum values into operator labels', () => {
  expect(ledgerTerm('private_new_status', 'en')).toBe('Unavailable');
  expect(ledgerTerm(undefined, 'ar')).toBe('غير متاح');
});
