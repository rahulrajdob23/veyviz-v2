import { installSdH264LeaseUnloadRelease } from './use-sd-h264-lease';

type Listener = (event: { persisted?: boolean }) => void;

function fakeWindow() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
    emit(type: string, event: { persisted?: boolean } = {}) {
      for (const listener of Array.from(listeners.get(type) ?? [])) {
        listener(event);
      }
    },
    target: {
      addEventListener(type: string, listener: Listener) {
        const bucket = listeners.get(type) ?? new Set<Listener>();
        bucket.add(listener);
        listeners.set(type, bucket);
      },
      removeEventListener(type: string, listener: Listener) {
        listeners.get(type)?.delete(listener);
      },
    } as unknown as Window,
  };
}

describe('installSdH264LeaseUnloadRelease', () => {
  it('releases the lease when the tab is closed', () => {
    const win = fakeWindow();
    const release = jest.fn();

    installSdH264LeaseUnloadRelease(win.target, release);
    win.emit('pagehide', { persisted: false });

    expect(release).toHaveBeenCalledTimes(1);
  });

  it('releases the lease on a hard refresh, which never fires pagehide first', () => {
    const win = fakeWindow();
    const release = jest.fn();

    installSdH264LeaseUnloadRelease(win.target, release);
    win.emit('beforeunload');

    expect(release).toHaveBeenCalledTimes(1);
  });

  it('keeps the lease when the page is only frozen into the back/forward cache', () => {
    const win = fakeWindow();
    const release = jest.fn();

    installSdH264LeaseUnloadRelease(win.target, release);
    win.emit('pagehide', { persisted: true });

    expect(release).not.toHaveBeenCalled();
  });

  it('stops listening once the surface is torn down', () => {
    const win = fakeWindow();
    const release = jest.fn();

    const dispose = installSdH264LeaseUnloadRelease(win.target, release);
    dispose();
    win.emit('pagehide', { persisted: false });
    win.emit('beforeunload');

    expect(release).not.toHaveBeenCalled();
    expect(win.listenerCount('pagehide')).toBe(0);
    expect(win.listenerCount('beforeunload')).toBe(0);
  });
});
