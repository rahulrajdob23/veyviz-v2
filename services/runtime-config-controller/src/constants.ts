import type { RuntimeConfigMapRef } from '@veyviz/runtime-config';

export const REQUEST_CONFIG_MAP: RuntimeConfigMapRef = {
  name: 'runtime-config-request',
  key: 'request.json',
};

export const STATUS_CONFIG_MAP: RuntimeConfigMapRef = {
  name: 'runtime-config-status',
  key: 'status.json',
};

export const CONTROLLER_VERSION = 'runtime-config-controller-scaffold';
