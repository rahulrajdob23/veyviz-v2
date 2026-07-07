import { resolveLprHttpBinding, resolveLprTcpBinding } from './main';

describe('resolveLprHttpBinding', () => {
  it('defaults to the private HTTP health port used by the QA ClusterIP service', () => {
    expect(resolveLprHttpBinding({})).toEqual({
      host: '0.0.0.0',
      port: 3000,
    });
  });

  it('honors explicit HTTP binding environment overrides', () => {
    expect(
      resolveLprHttpBinding({
        HOST: '127.0.0.1',
        PORT: '4100',
      } as NodeJS.ProcessEnv),
    ).toEqual({
      host: '127.0.0.1',
      port: 4100,
    });
  });
});

describe('resolveLprTcpBinding', () => {
  it('defaults to the private TCP RPC port used by internal services', () => {
    expect(resolveLprTcpBinding({})).toEqual({
      host: '0.0.0.0',
      port: 7001,
    });
  });

  it('honors explicit TCP binding environment overrides', () => {
    expect(
      resolveLprTcpBinding({
        LPR_HOST: '127.0.0.1',
        LPR_PORT: '7100',
      } as NodeJS.ProcessEnv),
    ).toEqual({
      host: '127.0.0.1',
      port: 7100,
    });
  });
});
