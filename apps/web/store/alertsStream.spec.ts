import { useAlertsStream } from './alertsStream';
import { fetchWsTicket } from '@/lib/ws-ticket';

jest.mock('@/lib/ws-ticket', () => ({ fetchWsTicket: jest.fn() }));
jest.mock('@/lib/ws-url', () => ({ resolveWebSocketUrl: () => 'ws://localhost/ws/alerts' }));
jest.mock('@/lib/media-proxy-url', () => ({ selectAlertEvidenceMedia: () => ({}) }));

class SocketMock {
  static instances: SocketMock[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  closed = false;
  constructor() { SocketMock.instances.push(this); }
  close() { this.closed = true; }
  alert(id: string) {
    this.onmessage?.({ data: JSON.stringify({ kind: 'alert', id, cameraId: 'cam', ts: 1, type: 'motion', severity: 'low' }) });
  }
}

const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

describe('authenticated Alert stream lifetime', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalWebSocket = global.WebSocket;
  beforeEach(() => {
    jest.useFakeTimers();
    SocketMock.instances = [];
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
    global.WebSocket = SocketMock as unknown as typeof WebSocket;
    jest.mocked(fetchWsTicket).mockReset().mockResolvedValue('test-ticket');
  });
  afterEach(() => {
    const state = useAlertsStream.getState();
    if (state.scope) {
      // Each case owns at most two subscriptions of the current scope.
      state.disconnect(state.scope);
      state.disconnect(state.scope);
    }
    jest.clearAllTimers();
    jest.useRealTimers();
    global.WebSocket = originalWebSocket;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });

  it.each(['tenant-b:actor:session-a', 'tenant:other-actor:session-a', 'tenant:actor:session-b'])(
    'resets rows/counts and rejects old callbacks after switching to %s', async (scopeB) => {
      const scopeA = 'tenant:actor:session-a';
      const { connect, disconnect } = useAlertsStream.getState();
      connect(scopeA);
      await flush();
      expect(fetchWsTicket).toHaveBeenLastCalledWith('alerts', undefined, scopeA);
      const socketA = SocketMock.instances[0];
      socketA.onopen?.();
      socketA.alert('old');
      expect(useAlertsStream.getState().rows).toHaveLength(1);
      connect(scopeB);
      expect(fetchWsTicket).toHaveBeenLastCalledWith('alerts', undefined, scopeB);
      expect(socketA.closed).toBe(true);
      expect(useAlertsStream.getState()).toMatchObject({ scope: scopeB, connected: false, rows: [], countsByCamera: {} });
      await flush();
      const socketB = SocketMock.instances[1];
      socketB.onopen?.();
      socketB.alert('current');
      socketA.alert('late');
      socketA.onopen?.();
      socketA.onclose?.();
      disconnect(scopeA);
      jest.advanceTimersByTime(5000);
      expect(useAlertsStream.getState()).toMatchObject({ scope: scopeB, connected: true, countsByCamera: { cam: 1 } });
      expect(useAlertsStream.getState().rows.map((row) => row.id)).toEqual(['current']);
      expect(socketB.closed).toBe(false);
      expect(SocketMock.instances).toHaveLength(2);
    },
  );

  it('does not let an old delayed ticket unset a new pending connection', async () => {
    let resolveA!: (ticket: string) => void;
    let resolveB!: (ticket: string) => void;
    jest.mocked(fetchWsTicket)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveA = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveB = resolve; }));
    const { connect } = useAlertsStream.getState();
    connect('scope-a');
    connect('scope-b');
    resolveA('old-ticket');
    await flush();
    connect('scope-b');
    expect(fetchWsTicket).toHaveBeenCalledTimes(2);
    expect(SocketMock.instances).toHaveLength(0);
    resolveB('current-ticket');
    await flush();
    expect(SocketMock.instances).toHaveLength(1);
  });

  it('clears data and invalidates a pending ticket after the final subscriber leaves', async () => {
    let resolveTicket!: (ticket: string) => void;
    jest.mocked(fetchWsTicket).mockImplementationOnce(() => new Promise((resolve) => { resolveTicket = resolve; }));
    const { connect, disconnect } = useAlertsStream.getState();
    connect('scope-a');
    disconnect('scope-a');
    resolveTicket('late-ticket');
    await flush();
    expect(SocketMock.instances).toHaveLength(0);
    expect(useAlertsStream.getState()).toMatchObject({ scope: null, connected: false, rows: [], countsByCamera: {} });
  });

  it('clears retained rows when the server refuses a new ticket for the captured identity', async () => {
    const scope = 'tenant:actor:session-a';
    useAlertsStream.getState().connect(scope);
    await flush();
    const socket = SocketMock.instances[0];
    socket.alert('old');
    jest.mocked(fetchWsTicket).mockResolvedValueOnce(undefined);
    socket.onclose?.();
    jest.advanceTimersByTime(5000);
    await flush();
    expect(fetchWsTicket).toHaveBeenLastCalledWith('alerts', undefined, scope);
    expect(SocketMock.instances).toHaveLength(1);
    expect(useAlertsStream.getState()).toMatchObject({ connected: false, rows: [], countsByCamera: {} });
  });

  it('deduplicates committed response notices per incident without manufacturing Alert rows and rejects old socket notices', async () => {
    const {connect}=useAlertsStream.getState();connect('owner-a');await flush();
    const a=SocketMock.instances[0];
    const notice=(socket:SocketMock,incidentId:string,revision:number)=>socket.onmessage?.({data:JSON.stringify({kind:'incident_response_changed',incidentId,revision,ts:1000})});
    notice(a,'first',2);notice(a,'first',2);notice(a,'first',1);notice(a,'second',1);
    expect(useAlertsStream.getState()).toMatchObject({responseRevision:2,rows:[],countsByCamera:{}});
    connect('owner-b');await flush();const b=SocketMock.instances[1];
    notice(a,'first',3);expect(useAlertsStream.getState().responseRevision).toBe(0);
    notice(b,'first',1);expect(useAlertsStream.getState().responseRevision).toBe(1);
    b.onmessage?.({data:JSON.stringify({kind:'incident_response_changed',incidentId:'first',revision:0,ts:1000})});
    expect(useAlertsStream.getState()).toMatchObject({responseRevision:1,rows:[],countsByCamera:{}});
  });
});
