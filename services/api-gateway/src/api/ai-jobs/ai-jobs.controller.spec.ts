import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AiJobsController } from './ai-jobs.controller';
import { AiJobsService } from './ai-jobs.service';
import { ProblemDetailsFilter } from '../../common/problem.filter';

describe('AI job request routes', () => {
  let app: INestApplication;
  const execute = jest.fn().mockResolvedValue({ accepted: true });
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AiJobsController],
      providers: [{ provide: AiJobsService, useValue: { execute } }],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalFilters(
      new ProblemDetailsFilter({
        localeFromRequest: () => 'en',
        t: () => 'Invalid request',
        formatZodIssues: () => [],
        translateMessage: (value: string) => value,
        formatValidationErrors: () => [],
      } as never),
    );
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => execute.mockClear());
  it('serves the fixed claim route with bounded validated work demand', async () => {
    await request(app.getHttpServer())
      .post('/api/ai-jobs/claim')
      .send({
        installationRef: 'install-a',
        sessionEpoch: 1,
        waitSeconds: 0,
        maxJobs: 1,
        availableSlots: { describe: 1 },
      })
      .expect(201);
    expect(execute.mock.calls[0][0]).toBe('claim');
  });
  it.each(['accept', 'renew', 'reject'])(
    'serves the fixed %s lease route',
    async (action) => {
      await request(app.getHttpServer())
        .post(`/api/ai-jobs/job-a/${action}`)
        .send({
          installationRef: 'install-a',
          sessionEpoch: 1,
          leaseToken: 'opaque',
          leaseEpoch: 1,
          ...(action === 'reject' ? { reason: 'unavailable' } : {}),
        })
        .expect(201);
      expect(execute.mock.calls[0][4]).toBe('job-a');
    },
  );
  it.each([
    { waitSeconds: 31, maxJobs: 1, availableSlots: { describe: 1 } },
    { waitSeconds: 0, maxJobs: 2, availableSlots: { describe: 1 } },
    {
      waitSeconds: 0,
      maxJobs: 1,
      availableSlots: { describe: 1 },
      tenantId: 'other',
    },
  ])('rejects invalid or authority-extending claim fields', async (body) => {
    await request(app.getHttpServer())
      .post('/api/ai-jobs/claim')
      .send({ installationRef: 'install-a', sessionEpoch: 1, ...body })
      .expect(400);
    expect(execute).not.toHaveBeenCalled();
  });
  it('rejects a result without provenance before owner dispatch', async () => {
    await request(app.getHttpServer())
      .post('/api/ai-jobs/job-a/result')
      .send({ facts: { count: 1 } })
      .expect(400);
    expect(execute).not.toHaveBeenCalled();
  });
});
