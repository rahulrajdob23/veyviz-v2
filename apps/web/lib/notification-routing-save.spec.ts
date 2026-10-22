import { saveNotificationRouting } from './notification-routing-save';

describe('notification routing confirmed state', () => {
  const setup = () => {
    const state = { confirmed: ['A'], draft: 'B', unresolved: false, loading: false };
    const pending = { current: false };
    const options = {
      pending, writable: true,
      write: jest.fn<Promise<Response>, []>(),
      read: jest.fn<Promise<string[]>, []>(),
      parse: (payload: unknown) => {
        const recipients = (payload as { recipients?: unknown })?.recipients;
        if (!Array.isArray(recipients)) throw new Error('Missing routing');
        return recipients as string[];
      },
      confirm: (value: string[]) => { state.confirmed = value; },
      unresolved: (value: boolean) => { state.unresolved = value; },
      loading: (value: boolean) => { state.loading = value; },
    };
    const save = async () => {
      const saved = await saveNotificationRouting({ ...options, writable: !state.unresolved });
      if (saved) state.draft = '';
      return saved;
    };
    return { state, options, save };
  };
  const response = (status: number, payload: unknown = {}) => ({ ok: status < 400, status, json: async () => payload }) as Response;

  it('retains confirmed recipients and the add draft after a definite rejection', async () => {
    const { state, options, save } = setup();
    options.write.mockResolvedValue(response(403));
    expect(await save()).toBe(false);
    expect(state).toEqual({ confirmed: ['A'], draft: 'B', unresolved: false, loading: false });
    expect(options.read).not.toHaveBeenCalled();
  });

  it('closes the same-event double save window and only confirms the owner response', async () => {
    const { state, options, save } = setup();
    let resolve!: (value: Response) => void;
    options.write.mockImplementation(() => new Promise((yes) => { resolve = yes; }));
    const first = save();
    expect(await save()).toBe(false);
    expect(options.write).toHaveBeenCalledTimes(1);
    expect(state.confirmed).toEqual(['A']);
    resolve(response(200, { recipients: ['A', 'canonical B'] }));
    expect(await first).toBe(true);
    expect(state.confirmed).toEqual(['A', 'canonical B']);
    expect(state.draft).toBe('');
  });

  it.each(['network', 'server', 'malformed'])('reconciles ambiguous %s outcomes using actual saved recipients', async (failure) => {
    const { state, options, save } = setup();
    if (failure === 'network') options.write.mockRejectedValue(new Error('disconnected'));
    else options.write.mockResolvedValue(response(failure === 'server' ? 500 : 200));
    options.read.mockResolvedValue(['A', 'actual C']);
    expect(await save()).toBe(false);
    expect(state.confirmed).toEqual(['A', 'actual C']);
    expect(state.draft).toBe('B');
    expect(state.unresolved).toBe(false);
    expect(options.read).toHaveBeenCalledTimes(1);
    // The next full replacement starts from the confirmed owner list, never rejected B.
    expect([...state.confirmed, 'D']).toEqual(['A', 'actual C', 'D']);
  });

  it('blocks another PUT when readback fails and keeps the last confirmed list', async () => {
    const { state, options, save } = setup();
    options.write.mockRejectedValue(new Error('disconnected'));
    options.read.mockRejectedValue(new Error('unavailable'));
    expect(await save()).toBe(false);
    expect(state.confirmed).toEqual(['A']);
    expect(state.draft).toBe('B');
    expect(state.unresolved).toBe(true);
    expect(await save()).toBe(false);
    expect(options.write).toHaveBeenCalledTimes(1);
  });
});
