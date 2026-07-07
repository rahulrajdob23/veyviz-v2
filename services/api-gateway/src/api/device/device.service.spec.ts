import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { DeviceService } from './device.service';

describe('DeviceService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.INTERNAL_SERVICE_TOKEN;
    delete process.env.DEVICE_BOOTSTRAP_CERT_ENDPOINT;
    delete process.env.CONNECTOR_MQTT_PUBLIC_URL;
  });

  it('uses an explicit control-plane bootstrap certificate endpoint when connector API is strict mTLS', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    process.env.DEVICE_BOOTSTRAP_CERT_ENDPOINT =
      'https://hub.veyviz.com/api/device/bootstrap-cert';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.mappings.get') {
        return of({
          data: {
            cameras: [{ cameraId: 'cam-01', agentId: 'agent-01' }],
          },
        });
      }
      if (pattern.cmd === 'device.bootstrap-token.issue') {
        return of({
          data: {
            deviceId: 'pi-device',
            mqttServerCaCertificateFingerprint: 'mqtt-server-ca-fingerprint',
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).topologyClient = { send };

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
      'https://app.veyviz.com/connector-api/api/device/publish-ticket',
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
      if (pattern.cmd === 'device.mappings.get') {
        return of({
          data: {
            cameras: [{ cameraId: 'cam-01', agentId: 'agent-01' }],
          },
        });
      }
      if (pattern.cmd === 'device.bootstrap-token.issue') {
        return of({
          data: {
            deviceId: 'pi-device',
            mqttServerCaCertificateFingerprint: 'mqtt-server-ca-fingerprint',
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).topologyClient = { send };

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
      if (pattern.cmd === 'device.mappings.get') {
        return of({
          data: {
            agents: ['full-screen-cinemas-ground'],
            cameras: [],
          },
        });
      }
      if (pattern.cmd === 'device.bootstrap-token.issue') {
        return of({
          data: {
            deviceId: 'agent-scoped-device',
            mappedAgents: ['full-screen-cinemas-ground'],
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).topologyClient = { send };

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

  it('maps bootstrap-token generation to 400 when an active cert already exists', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.mappings.get') {
        return of({
          data: {
            cameras: [{ cameraId: 'cam-01', agentId: 'agent-01' }],
          },
        });
      }
      if (pattern.cmd === 'device.bootstrap-token.issue') {
        return throwError(() => new Error('Internal server error'));
      }
      if (pattern.cmd === 'device.certificate.active') {
        return of({
          data: {
            serial: 'serial-01',
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).topologyClient = { send };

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

  it('does not mask unrelated bootstrap-token failures when no active cert exists', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.mappings.get') {
        return of({
          data: {
            cameras: [{ cameraId: 'cam-01', agentId: 'agent-01' }],
          },
        });
      }
      if (pattern.cmd === 'device.bootstrap-token.issue') {
        return throwError(() => new Error('Internal server error'));
      }
      if (pattern.cmd === 'device.certificate.active') {
        return throwError(
          () => new NotFoundException('active certificate not found'),
        );
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).topologyClient = { send };

    await expect(
      service.issueBootstrapToken(
        'tenant-1',
        { deviceId: 'pi-device' },
        'admin',
      ),
    ).rejects.toThrow('Internal server error');
  });

  it('does not fail revoke-active-certificate when publisher teardown fails', async () => {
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
        });
      }
      if (pattern.cmd === 'device.rtsp.publish-paths') {
        return of({
          data: {
            paths: ['agents/floor-1/cam-01/sd'],
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).topologyClient = { send };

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

    (service as any).topologyClient = { send };

    await expect(
      service.revokeActiveCertificate('tenant-1', 'pi-device', 'admin'),
    ).rejects.toThrow(new NotFoundException('active certificate not found'));
  });

  it('deletes a device and tolerates publisher teardown failures', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';

    const service = new DeviceService({
      kickPublishersForPaths: jest
        .fn()
        .mockRejectedValue(
          new Error('MediaMTX control API rejected list request'),
        ),
    } as never);

    const send = jest.fn((pattern: { cmd: string }) => {
      if (pattern.cmd === 'device.get') {
        return of({
          data: {
            deviceId: 'pi-device',
          },
        });
      }
      if (pattern.cmd === 'device.rtsp.publish-paths') {
        return of({
          data: {
            paths: ['agents/floor-1/cam-01/sd'],
          },
        });
      }
      if (pattern.cmd === 'device.delete') {
        return of({
          data: {
            deviceId: 'pi-device',
            deletedDevice: true,
            deletedCertificates: 2,
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).topologyClient = { send };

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
      if (pattern.cmd === 'device.get') {
        return of({ data: null });
      }
      if (pattern.cmd === 'device.rtsp.publish-paths') {
        return throwError(() => new NotFoundException('device not enrolled'));
      }
      if (pattern.cmd === 'device.delete') {
        return throwError(() => new NotFoundException('device not enrolled'));
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).topologyClient = { send };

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

    (service as any).topologyClient = { send };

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

    const service = new DeviceService({
      issuePublishTicket: jest.fn().mockResolvedValue({
        publishUrl:
          'rtsp://ingress.tailnet:8554/tenants/tenant-1/agents/agent-01/cam-01/sd',
        token: 'signed-ticket',
        rtspTransport: 'tcp',
        expiresAt: '2026-06-01T12:00:00.000Z',
        refreshAt: '2026-06-01T11:59:30.000Z',
      }),
      kickPublishersForPaths: jest.fn(),
    } as never);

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
              },
            ],
          },
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).topologyClient = { send };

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

    (service as any).topologyClient = { send };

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

    (service as any).topologyClient = { send };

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

  it('redacts raw mapping violation context before returning it to tenant UI callers', async () => {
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
                mode: 'audit',
                agentId: 'pukalakkatt-builders-edappally',
                cameraId: 'cam-01',
                payloadDeviceId: 'test-device',
                resolvedAgentId: 'full-screen-cinemas-ground',
                originProducerPrincipal:
                  'urn:veyviz:device:pukalakkatt-builders:test-device',
              },
              createdAt: '2026-06-28T12:00:00.000Z',
            },
          ],
        });
      }
      throw new Error(`unexpected cmd ${pattern.cmd}`);
    });

    (service as any).topologyClient = { send };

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

    (service as any).topologyClient = { send };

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

  it('rejects publish-ticket grants whose topology tenant does not match the mTLS tenant', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const issuePublishTicket = jest.fn();

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
      issuePublishTicket,
    } as never);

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

    (service as any).topologyClient = { send };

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
    ).rejects.toThrow(
      new ForbiddenException('topology publish grant tenant mismatch'),
    );
    expect(issuePublishTicket).not.toHaveBeenCalled();
  });

  it('rejects publish-ticket grants whose path is tenantless before signing', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const issuePublishTicket = jest.fn();

    const service = new DeviceService({
      kickPublishersForPaths: jest.fn(),
      issuePublishTicket,
    } as never);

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

    (service as any).topologyClient = { send };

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
    ).rejects.toThrow(
      new ForbiddenException('topology publish grant path tenant mismatch'),
    );
    expect(issuePublishTicket).not.toHaveBeenCalled();
  });
});
