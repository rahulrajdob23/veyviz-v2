import { createServiceWorkerUpdateCoordinator } from './service-worker-update';

describe('service worker update coordinator', () => {
  it('does not reload for the first worker claim or an unrequested controller change', () => {
    const coordinator = createServiceWorkerUpdateCoordinator();
    const reload = jest.fn();

    expect(coordinator.handleControllerChange(reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('activates a waiting update and reloads once when that update takes control', () => {
    const coordinator = createServiceWorkerUpdateCoordinator();
    const worker = { postMessage: jest.fn() };
    const reload = jest.fn();

    coordinator.requestActivation(worker);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(coordinator.handleControllerChange(reload)).toBe(true);
    expect(coordinator.handleControllerChange(reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
