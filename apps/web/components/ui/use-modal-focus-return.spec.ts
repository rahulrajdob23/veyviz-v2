/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useModalFocusReturn } from './use-modal-focus-return';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

async function renderHandlers(callbacks: Parameters<typeof useModalFocusReturn>[0]) {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let handlers!: ReturnType<typeof useModalFocusReturn>;
  function Probe() { handlers = useModalFocusReturn(callbacks); return null; }
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(Probe)); });
  return { handlers, dispose: async () => { await act(async () => { root.unmount(); }); container.remove(); } };
}

it('captures the opener before caller focus changes and restores it when a controlled modal closes', async () => {
  const opener = document.createElement('button'); const modal = document.createElement('button');
  document.body.append(opener, modal); opener.focus();
  const { handlers, dispose } = await renderHandlers({ onOpenAutoFocus: () => modal.focus() });
  try {
    handlers.onOpenAutoFocus(new Event('open', { cancelable: true }));
    expect(document.activeElement).toBe(modal);
    const close = new Event('close', { cancelable: true }); handlers.onCloseAutoFocus(close);
    expect(document.activeElement).toBe(opener); expect(close.defaultPrevented).toBe(true);
  } finally { await dispose(); opener.remove(); modal.remove(); }
});

it('honors caller close cancellation and its chosen focus target', async () => {
  const opener = document.createElement('button'); const chosen = document.createElement('button');
  document.body.append(opener, chosen); opener.focus();
  const { handlers, dispose } = await renderHandlers({ onCloseAutoFocus: event => { event.preventDefault(); chosen.focus(); } });
  try {
    handlers.onOpenAutoFocus(new Event('open', { cancelable: true }));
    handlers.onCloseAutoFocus(new Event('close', { cancelable: true }));
    expect(document.activeElement).toBe(chosen);
  } finally { await dispose(); opener.remove(); chosen.remove(); }
});

it.each(['removed', 'disabled'] as const)('leaves native Trigger fallback uncancelled when the opener is %s', async state => {
  const opener = document.createElement('button'); document.body.append(opener); opener.focus();
  const { handlers, dispose } = await renderHandlers({});
  try {
    handlers.onOpenAutoFocus(new Event('open', { cancelable: true }));
    if (state === 'removed') opener.remove(); else { opener.blur(); opener.disabled = true; }
    const close = new Event('close', { cancelable: true }); handlers.onCloseAutoFocus(close);
    expect(close.defaultPrevented).toBe(false);
  } finally { await dispose(); opener.remove(); }
});
