import 'reflect-metadata';
import { AlertsController } from './alerts.controller';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';

describe('AlertsController taxonomy route', () => {
  it('uses the same read access metadata as the alerts page', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, AlertsController.prototype.taxonomy),
    ).toEqual(['admin', 'viewer']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        AlertsController.prototype.taxonomy,
      ),
    ).toEqual(['alerts.alerts.read']);
  });
});

