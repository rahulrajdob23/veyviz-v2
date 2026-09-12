export type WaitingServiceWorker = Pick<ServiceWorker, 'postMessage'>;

export function createServiceWorkerUpdateCoordinator() {
  let activationRequested = false;

  return {
    requestActivation(worker: WaitingServiceWorker) {
      activationRequested = true;
      worker.postMessage({ type: 'SKIP_WAITING' });
    },
    handleControllerChange(reload: () => void) {
      if (!activationRequested) {
        return false;
      }
      activationRequested = false;
      reload();
      return true;
    },
  };
}
