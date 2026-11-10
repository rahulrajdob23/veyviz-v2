import { ForensicsResultSchema, ForensicsSearchTaskSchema } from './forensics.types';
import { buildForensicsResultReadModel } from '../read-models/forensics-read-model';
import { retryablePhotoSubjectRef } from './forensics.store';

describe('photo task and result identity', () => {
  const task = { taskId: 'task-1', subjectRef: 'subject-1', status: 'queued',
    submittedAt: '2026-11-10T00:00:00.000Z', updatedAt: '2026-11-10T00:00:00.000Z' };
  const result = { id: 'result-1', subjectRef: 'subject-1', taskId: 'task-1', confidence: 0.8 };
  it('accepts a subject without a fabricated Watchlist person', () => {
    expect(ForensicsSearchTaskSchema.safeParse(task).success).toBe(true);
    expect(ForensicsResultSchema.safeParse(result).success).toBe(true);
    expect(buildForensicsResultReadModel(ForensicsResultSchema.parse(result))).toMatchObject(result);
  });
  it('rejects missing or mixed subject identities', () => {
    expect(ForensicsSearchTaskSchema.safeParse({ ...task, subjectRef: undefined }).success).toBe(false);
    expect(ForensicsSearchTaskSchema.safeParse({ ...task, personId: 'p', personName: 'P' }).success).toBe(false);
    expect(ForensicsResultSchema.safeParse({ ...result, personId: 'p', personName: 'P' }).success).toBe(false);
  });
  it('keeps the existing Watchlist identity valid', () => {
    expect(ForensicsSearchTaskSchema.safeParse({ ...task, subjectRef: undefined, personId: 'p', personName: 'P' }).success).toBe(true);
  });
  it('permits retry only for a terminal failed or cancelled photo task', () => {
    expect(retryablePhotoSubjectRef({ tasks: [{ ...task, status: 'error', internalStatus: 'failed' }] } as never)).toBe('subject-1');
    expect(() => retryablePhotoSubjectRef({ tasks: [task] } as never)).toThrow('terminal');
  });
});
