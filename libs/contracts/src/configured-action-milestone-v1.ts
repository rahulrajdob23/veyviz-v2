import {z} from 'zod';
import {ConfiguredActionDecisionReadSchema} from './measurement-configured-action-v1';
import {RuleMilestoneV1Schema} from './rule-milestone-v1';
/** Exact sealed-action decision to retained owner milestone; this is historical evidence, not current authorization. */
export const ConfiguredActionMilestoneReadSchema=ConfiguredActionDecisionReadSchema;
export const ConfiguredActionMilestoneReadResultSchema=z.object({data:RuleMilestoneV1Schema}).strict();
