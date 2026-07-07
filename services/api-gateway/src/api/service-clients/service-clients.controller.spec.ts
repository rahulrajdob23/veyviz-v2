import 'reflect-metadata';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ServiceClientsController } from './service-clients.controller';

describe('ServiceClientsController access policy', () => {
  it('exposes service-client principal selector under IAM binding permissions only', () => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.listServiceClientPrincipalOptions,
      ),
    ).toEqual(['iam.bindings.read', 'iam.bindings.grant']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.listServiceClientPrincipalOptions,
      ),
    ).not.toContain('topology.service_identity.configure');
  });

  it('keeps topology sync reads compatible while writes require service identity management', () => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.getTopologySyncConfig,
      ),
    ).toEqual(['topology.service_identity.configure', 'topology.sync.read']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.updateTopologySyncConfig,
      ),
    ).toEqual(['topology.service_identity.configure']);
  });

  it('does not let watchlist or read-adjacent permissions update service-client sync config', () => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.getWatchlistSyncConfig,
      ),
    ).toEqual([
      'topology.service_identity.configure',
      'watchlist.alerting.configure',
    ]);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.updateWatchlistSyncConfig,
      ),
    ).toEqual(['topology.service_identity.configure']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.updateTopologySyncConfig,
      ),
    ).not.toContain('topology.sync.read');
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.updateWatchlistSyncConfig,
      ),
    ).not.toContain('watchlist.alerting.configure');
  });

  it('allows forensics processor reads but keeps writes under service identity management', () => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.getForensicsProcessorConfig,
      ),
    ).toEqual([
      'topology.service_identity.configure',
      'forensics.searches.execute',
    ]);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.updateForensicsProcessorConfig,
      ),
    ).toEqual(['topology.service_identity.configure']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ServiceClientsController.prototype.updateForensicsProcessorConfig,
      ),
    ).not.toContain('forensics.searches.execute');
  });
});
