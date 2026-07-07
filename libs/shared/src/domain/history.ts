import type { CameraSample } from './dashboard';

export type DashboardHistory = {
  mall: CameraSample[];
  floors: Record<string, CameraSample[]>;
  zones: Record<string, CameraSample[]>;
  cameras: Record<string, CameraSample[]>;
};
