import { BadRequestException, NotFoundException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import {
  DEVICE_IDENTITY_TCP_CLIENT_CONFIG,
  DeviceService,
} from './device.service';

// No real sockets in a unit test. This factory is the only thing here that opens
// one, and every test overwrites the client it hands back anyway — without this
// the publish-ticket telemetry send would reach for a real analytics pod.
jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: jest.fn(() => of(undefined)),
    close: jest.fn().mockResolvedValue(undefined),
  })),
}));

describe('DeviceService', () => {
  beforeEach(() => {
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.INTERNAL_SERVICE_TOKEN;
    delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
    delete process.env.DEVICE_BOOTSTRAP_CERT_ENDPOINT;
    delete process.env.CONNECTOR_MQTT_PUBLIC_URL;
  });

  it('routes device commands to the device-identity owner', () => {
    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);
    expect((service as any).identityClient).toBeDefined();
    expect(DEVICE_IDENTITY_TCP_CLIENT_CONFIG).toEqual(
      expect.objectContaining({
        defaultHost: 'device-identity-service',
        defaultPort: 7012,
      }),
    );
  });

  it('uses an explicit control-plane bootstrap certificate endpoint when connector API is strict mTLS', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    process.env.DEVICE_BOOTSTRAP_CERT_ENDPOINT =
      'https://hub.veyviz.com/api/device/bootstrap-cert';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.bootstrap-token.issue') {
        return of({
          data: {
            deviceId: 'pi-device',
            tenantId: 'tenant-1',
            bootstrapEndpoint:
              'https://hub.veyviz.com/api/device/bootstrap-cert',
            publishTicketEndpoint:
              'https://hubingest.veyviz.com/connector-api/api/device/publish-ticket',
            mqttServerCaCertificateFingerprint: 'mqtt-server-ca-fingerprint',
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    const result = await service.issueBootstrapToken(
      'tenant-1',
      { deviceId: 'pi-device' },
      'admin',
    );

    expect(result.data.tenantId).toBe('tenant-1');
    expect(result.data.bootstrapEndpoint).toBe(
      'https://hub.veyviz.com/api/device/bootstrap-cert',
    );
    expect(result.data.publishTicketEndpoint).toBe(
      'https://hubingest.veyviz.com/connector-api/api/device/publish-ticket',
    );
  });

  it('includes the connector MQTT machine endpoint when configured', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    process.env.CONNECTOR_MQTT_PUBLIC_URL =
      'mqtts://veyviz-machine-ingress-prod.tail4507f4.ts.net:8883';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.bootstrap-token.issue') {
        return of({
          data: {
            deviceId: 'pi-device',
            mqttEndpoint:
              'mqtts://veyviz-machine-ingress-prod.tail4507f4.ts.net:8883',
            mqttUri:
              'mqtts://veyviz-machine-ingress-prod.tail4507f4.ts.net:8883',
            mqttServerCaCertificateFingerprint: 'mqtt-server-ca-fingerprint',
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    const result = await service.issueBootstrapToken(
      'tenant-1',
      { deviceId: 'pi-device' },
      'admin',
    );

    expect(result.data.mqttEndpoint).toBe(
      'mqtts://veyviz-machine-ingress-prod.tail4507f4.ts.net:8883',
    );
    expect(result.data.mqttUri).toBe(
      'mqtts://veyviz-machine-ingress-prod.tail4507f4.ts.net:8883',
    );
    expect((result.data as any).mqttServerCaCertificateFingerprint).toBe(
      'mqtt-server-ca-fingerprint',
    );
  });

  it('issues bootstrap tokens for devices mapped at agent scope', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.bootstrap-token.issue') {
        return of({
          data: {
            deviceId: 'agent-scoped-device',
            tenantId: 'tenant-1',
            mappedAgents: ['full-screen-cinemas-ground'],
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    const result = await service.issueBootstrapToken(
      'tenant-1',
      { deviceId: 'agent-scoped-device' },
      'admin',
    );

    expect(result.data).toEqual(
      expect.objectContaining({
        deviceId: 'agent-scoped-device',
        tenantId: 'tenant-1',
        mappedAgents: ['full-screen-cinemas-ground'],
      }),
    );
    expect(send).toHaveBeenCalledWith(
      { cmd: 'device.bootstrap-token.issue' },
      expect.objectContaining({
        tenantId: 'tenant-1',
        actorId: 'admin',
        body: { deviceId: 'agent-scoped-device' },
      }),
    );
  });

  it('maps owner bootstrap-token policy failures to HTTP errors without rechecking the lifecycle', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.bootstrap-token.issue') {
        return throwError(() => ({
          statusCode: 400,
          message: 'active certificate already exists; use rotate-cert',
        }));
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.issueBootstrapToken(
        'tenant-1',
        { deviceId: 'pi-device' },
        'admin',
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'active certificate already exists; use rotate-cert',
      ),
    );
  });

  it('does not issue gateway lifecycle follow-up RPCs after an owner bootstrap failure', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.bootstrap-token.issue') {
        return throwError(() => new Error('Internal server error'));
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.issueBootstrapToken(
        'tenant-1',
        { deviceId: 'pi-device' },
        'admin',
      ),
    ).rejects.toThrow('Internal server error');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('closes the device identity RPC client during shutdown', async () => {
    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);
    const close = jest.fn().mockResolvedValue(undefined);
    (service as any).identityClient = { close };

    await service.onModuleDestroy();

    expect(close).toHaveBeenCalledTimes(1);
  });

  it('returns the owner-reported revoke teardown status unchanged', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest
        .fn()
        .mockRejectedValue(
          new Error('MediaMTX control API rejected list request'),
        ),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.certificate.active') {
        return of({
          data: {
            serial: 'serial-01',
          },
        });
      }
      if (pattern.cmd === 'device.certificate.revoke-active') {
        return of({
          data: {
            deviceId: 'pi-device',
            serial: 'serial-01',
            revokedAt: '2026-03-29T10:00:00.000Z',
          },
          teardown: {
            kickedPublishers: 0,
            requestedPaths: 1,
            warning: 'MediaMTX control API rejected list request',
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.revokeActiveCertificate('tenant-1', 'pi-device', 'admin'),
    ).resolves.toEqual({
      data: {
        deviceId: 'pi-device',
        serial: 'serial-01',
        revokedAt: '2026-03-29T10:00:00.000Z',
      },
      teardown: {
        kickedPublishers: 0,
        requestedPaths: 1,
        warning: 'MediaMTX control API rejected list request',
      },
    });
  });

  it('maps revoke of a missing active certificate to 404', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.certificate.active') {
        return throwError(
          () => new NotFoundException('active certificate not found'),
        );
      }
      if (pattern.cmd === 'device.certificates.list') {
        return of({ data: [] });
      }
      if (pattern.cmd === 'device.certificate.revoke-active') {
        return throwError(
          () => new NotFoundException('active certificate not found'),
        );
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.revokeActiveCertificate('tenant-1', 'pi-device', 'admin'),
    ).rejects.toThrow(new NotFoundException('active certificate not found'));
  });

  it('returns the owner-reported delete teardown status unchanged', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest
        .fn()
        .mockRejectedValue(
          new Error('MediaMTX control API rejected list request'),
        ),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.delete') {
        return of({
          data: {
            deviceId: 'pi-device',
            deletedDevice: true,
            deletedCertificates: 2,
          },
          teardown: {
            kickedPublishers: 0,
            requestedPaths: 1,
            warning: 'MediaMTX control API rejected list request',
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.deleteDevice('tenant-1', 'pi-device', 'admin'),
    ).resolves.toEqual({
      data: {
        deviceId: 'pi-device',
        deletedDevice: true,
        deletedCertificates: 2,
      },
      teardown: {
        kickedPublishers: 0,
        requestedPaths: 1,
        warning: 'MediaMTX control API rejected list request',
      },
    });
  });

  it('maps delete of a missing device to 404', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.rtsp.publish-paths') {
        return throwError(() => new NotFoundException('device not enrolled'));
      }
      if (pattern.cmd === 'device.delete') {
        return throwError(() => new NotFoundException('device not enrolled'));
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.deleteDevice('tenant-1', 'missing-device', 'admin'),
    ).rejects.toThrow(new NotFoundException('device not enrolled'));
  });

  it('maps publish-ticket with no active certificate to 404', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
      issuePublishTicket: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.rtsp.publish-authorize') {
        return throwError(
          () => new NotFoundException('active certificate not found'),
        );
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.publishTicket(
        'tenant-1',
        {
          streams: [
            {
              agentId: 'full_screen_cinemas_ground',
              cameraId: 'cam-01',
              variant: 'sd',
            },
          ],
        },
        'pi-device',
      ),
    ).rejects.toThrow(new NotFoundException('active certificate not found'));
  });

  it('includes RTSP-over-TCP transport hints in connector publish tickets', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService();

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.rtsp.publish-authorize') {
        return of({
          data: {
            deviceId: 'pi-device',
            streams: [
              {
                agentId: 'agent-01',
                cameraId: 'cam-01',
                variant: 'sd',
                path: 'tenants/tenant-1/agents/agent-01/cam-01/sd',
                publishUrl:
                  'rtsp://ingress.tailnet:8554/tenants/tenant-1/agents/agent-01/cam-01/sd',
                token: 'signed-ticket',
                rtspTransport: 'tcp',
                expiresAt: '2026-06-01T12:00:00.000Z',
                refreshAt: '2026-06-01T11:59:30.000Z',
              },
            ],
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.publishTicket(
        'tenant-1',
        {
          streams: [
            {
              agentId: 'agent-01',
              cameraId: 'cam-01',
              variant: 'sd',
            },
          ],
        },
        'pi-device',
      ),
    ).resolves.toMatchObject({
      data: {
        streams: [
          {
            agentId: 'agent-01',
            cameraId: 'cam-01',
            variant: 'sd',
            path: 'tenants/tenant-1/agents/agent-01/cam-01/sd',
            rtspTransport: 'tcp',
          },
        ],
      },
    });
  });

  it('maps duplicate camera ownership conflicts to 400 for addCameraMappings', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.mappings.add-cameras') {
        return throwError(() => ({
          status: 400,
          statusCode: 400,
          message:
            'camera ownership conflict: cam-01 -> pi-device (agentId=full_screen_cinemas_ground). Remove the existing mapping before assigning this camera to veyviz-connector.',
          error: 'Bad Request',
        }));
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.addCameraMappings(
        'tenant-1',
        'veyviz-connector',
        {
          cameras: [
            {
              cameraId: 'cam-01',
              agentId: 'full_screen_cinemas_ground',
            },
          ],
        },
        'admin',
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'camera ownership conflict: cam-01 -> pi-device (agentId=full_screen_cinemas_ground). Remove the existing mapping before assigning this camera to veyviz-connector.',
      ),
    );
  });

  it('maps duplicate camera ownership conflicts to 400 for replaceMappings', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.mappings.replace') {
        return throwError(() => ({
          status: 400,
          statusCode: 400,
          message:
            'camera ownership conflict: cam-01 -> pi-device (agentId=full_screen_cinemas_ground). Remove the existing mapping before assigning this camera to veyviz-connector.',
          error: 'Bad Request',
        }));
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.replaceMappings(
        'tenant-1',
        'veyviz-connector',
        {
          cameras: [
            {
              cameraId: 'cam-01',
              agentId: 'full_screen_cinemas_ground',
            },
          ],
        },
        'admin',
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'camera ownership conflict: cam-01 -> pi-device (agentId=full_screen_cinemas_ground). Remove the existing mapping before assigning this camera to veyviz-connector.',
      ),
    );
  });

  it('returns owner-redacted mapping violations without applying gateway policy', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.mappings.violations') {
        return of({
          data: [
            {
              id: 'audit-1',
              tenantId: 'kgf-studio',
              actorId: 'test-device',
              action: 'device.mapping.ingest',
              decision: 'allow',
              reason: 'unknown_device',
              context: {
                redacted: true,
                redactionReason: 'raw_device_mapping_context_hidden',
                fieldCount: 6,
              },
              createdAt: '2026-06-28T12:00:00.000Z',
            },
          ],
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    const result = await service.listMappingViolations('kgf-studio', 100);

    expect(JSON.stringify(result)).not.toContain('pukalakkatt-builders');
    expect(result).toEqual({
      data: [
        {
          id: 'audit-1',
          tenantId: 'kgf-studio',
          actorId: 'test-device',
          action: 'device.mapping.ingest',
          decision: 'allow',
          reason: 'unknown_device',
          context: {
            redacted: true,
            redactionReason: 'raw_device_mapping_context_hidden',
            fieldCount: 6,
          },
          createdAt: '2026-06-28T12:00:00.000Z',
        },
      ],
    });
  });

  it('maps publish-ticket agent mismatch errors to 400', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
      issuePublishTicket: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.rtsp.publish-authorize') {
        return throwError(() => ({
          status: 400,
          statusCode: 400,
          message: 'device mapping does not allow veyviz_mall_floor3/cam-01/sd',
          error: 'Bad Request',
        }));
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.publishTicket(
        'tenant-1',
        {
          streams: [
            {
              agentId: 'veyviz_mall_floor3',
              cameraId: 'cam-01',
              variant: 'sd',
            },
          ],
        },
        'pi-device',
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'device mapping does not allow veyviz_mall_floor3/cam-01/sd',
      ),
    );
  });

  it('delegates publish grant validation and signing to one owner command', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const service = new DeviceService();

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.rtsp.publish-authorize') {
        return of({
          data: {
            deviceId: 'pi-device',
            streams: [
              {
                tenantId: 'tenant-b',
                agentId: 'agent-01',
                cameraId: 'cam-01',
                variant: 'sd',
                path: 'tenants/tenant-b/agents/agent-01/cam-01/sd',
              },
            ],
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.publishTicket(
        'tenant-a',
        {
          streams: [
            {
              agentId: 'agent-01',
              cameraId: 'cam-01',
              variant: 'sd',
            },
          ],
        },
        'pi-device',
      ),
    ).resolves.toEqual({
      data: {
        deviceId: 'pi-device',
        streams: [
          {
            tenantId: 'tenant-b',
            agentId: 'agent-01',
            cameraId: 'cam-01',
            variant: 'sd',
            path: 'tenants/tenant-b/agents/agent-01/cam-01/sd',
          },
        ],
      },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not perform a second gateway-side publish path decision', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const service = new DeviceService();

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.rtsp.publish-authorize') {
        return of({
          data: {
            deviceId: 'pi-device',
            streams: [
              {
                agentId: 'agent-01',
                cameraId: 'cam-01',
                variant: 'sd',
                path: 'agents/agent-01/cam-01/sd',
              },
            ],
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).identityClient = { send };

    await expect(
      service.publishTicket(
        'tenant-a',
        {
          streams: [
            {
              agentId: 'agent-01',
              cameraId: 'cam-01',
              variant: 'sd',
            },
          ],
        },
        'pi-device',
      ),
    ).resolves.toEqual({
      data: {
        deviceId: 'pi-device',
        streams: [
          {
            agentId: 'agent-01',
            cameraId: 'cam-01',
            variant: 'sd',
            path: 'agents/agent-01/cam-01/sd',
          },
        ],
      },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  /**
   * Every site must ask this route before it may send video, once a minute.
   * Three customers lost all live video for 36 hours because the hub answered
   * 5xx to every one of those requests and nobody was told. The hub produced
   * those refusals itself, so recording the outcome here is all the evidence a
   * detector needs — the connector reports nothing and needs no new release.
   */
  describe('publish-ticket outcome telemetry', () => {
    function telemetryFixture(identityReply: () => unknown) {
      process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
      const service = new DeviceService();
      const send = jest.fn((pattern: { cmd: string }) => {
        if (pattern.cmd === 'device.rtsp.publish-authorize')
          return identityReply();
        throw new Error(`unexpected cmd ${pattern.cmd}`);
      });
      const telemetry = jest.fn(() => of({ recorded: true }));
      (service as any).identityClient = { send };
      (service as any).analyticsClient = { send: telemetry };
      return { service, telemetry };
    }

    const ticket = {
      streams: [{ agentId: 'agent-01', cameraId: 'cam-01', variant: 'sd' }],
    };

    it('records a granted ticket against the tenant, the connector and the agent', async () => {
      const { service, telemetry } = telemetryFixture(() =>
        of({ data: { streams: [] } }),
      );

      await service.publishTicket('tenant-a', ticket, 'pi-device');

      const [[pattern, message]] = telemetry.mock.calls as any[][];
      // Same shape as the live-state forwarder: analytics owns this class of
      // telemetry and the gateway owns no database of its own.
      expect(pattern).toEqual({ cmd: 'publish_ticket.record' });
      expect(message).toEqual(
        expect.objectContaining({
          tenantId: 'tenant-a',
          internalToken: 'test-token',
        }),
      );
      expect(message.body).toEqual(
        expect.objectContaining({
          agentId: 'agent-01',
          cameraId: 'cam-01',
          deviceId: 'pi-device',
          outcome: 'granted',
        }),
      );
    });

    it('calls a 5xx a refusal: the hub failed to answer, and the site is blameless', async () => {
      const { service, telemetry } = telemetryFixture(() =>
        throwError(() => ({
          status: 503,
          message: 'certificate authority is unavailable',
        })),
      );

      await expect(
        service.publishTicket('tenant-a', ticket, 'pi-device'),
      ).rejects.toThrow();

      expect((telemetry.mock.calls as any[][])[0][1].body.outcome).toBe(
        'refused',
      );
    });

    it('calls an unanswered RPC a refusal too, since the site is refused just the same', async () => {
      const { service, telemetry } = telemetryFixture(() =>
        throwError(() => new Error('There is no matching message handler')),
      );

      await expect(
        service.publishTicket('tenant-a', ticket, 'pi-device'),
      ).rejects.toThrow();

      expect((telemetry.mock.calls as any[][])[0][1].body.outcome).toBe(
        'refused',
      );
    });

    it('calls a 4xx a denial: the hub deliberately said no, which is it working', async () => {
      const { service, telemetry } = telemetryFixture(() =>
        throwError(() => ({
          status: 400,
          message: 'device mapping does not allow that path',
        })),
      );

      await expect(
        service.publishTicket('tenant-a', ticket, 'pi-device'),
      ).rejects.toThrow(BadRequestException);

      expect((telemetry.mock.calls as any[][])[0][1].body.outcome).toBe(
        'denied',
      );
    });

    it('answers the ticket unchanged when telemetry itself is broken', async () => {
      // A site that lost permission because telemetry was slow or down would be
      // the same 36-hour outage all over again, caused by the fix for it.
      const { service } = telemetryFixture(() =>
        of({ data: { streams: ['ok'] } }),
      );
      (service as any).analyticsClient = {
        send: jest.fn(() => {
          throw new Error('analytics is down');
        }),
      };

      await expect(
        service.publishTicket('tenant-a', ticket, 'pi-device'),
      ).resolves.toEqual({
        data: { streams: ['ok'] },
      });
    });

    it('records nothing rather than throwing when the internal token is missing', async () => {
      const { service, telemetry } = telemetryFixture(() =>
        of({ data: { streams: [] } }),
      );
      delete process.env.INTERNAL_SERVICE_TOKEN;

      await expect(
        service.publishTicket('tenant-a', ticket, 'pi-device'),
      ).resolves.toBeDefined();

      expect(telemetry).not.toHaveBeenCalled();
    });
  });
});
