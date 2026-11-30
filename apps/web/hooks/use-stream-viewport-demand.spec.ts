/** @jest-environment jsdom */
import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { resolveStreamDemandNumber, useStreamViewportDemand } from './use-stream-viewport-demand';

describe('resolveStreamDemandNumber', () => {
  it('keeps the fallback when production env values are blank', () => {
    expect(resolveStreamDemandNumber('', 3000)).toBe(3000);
    expect(resolveStreamDemandNumber('   ', 120000)).toBe(120000);
  });

  it('keeps the fallback when env values are absent or invalid', () => {
    expect(resolveStreamDemandNumber(undefined, 1000)).toBe(1000);
    expect(resolveStreamDemandNumber('not-a-number', 0.25)).toBe(0.25);
  });

  it('honors explicit numeric env values including zero', () => {
    expect(resolveStreamDemandNumber('0', 3000)).toBe(0);
    expect(resolveStreamDemandNumber('2500', 3000)).toBe(2500);
  });
});

describe('initial Live Feed viewport demand', () => {
  let intersection: IntersectionObserverCallback;
  let root: ReturnType<typeof createRoot>;
  let container: HTMLDivElement;
  const canStartImmediately = () => true;

  function Card() {
    const ref = useRef<HTMLDivElement>(null);
    const active = useStreamViewportDemand(ref, { canStartImmediately });
    return createElement('div', { ref }, active ? 'active' : 'inactive');
  }

  beforeEach(() => {
    jest.useFakeTimers();
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
    const observer = jest.fn().mockImplementation((callback: IntersectionObserverCallback) => {
      intersection = callback;
      return { observe: jest.fn(), disconnect: jest.fn() };
    });
    Reflect.set(globalThis, 'IntersectionObserver', observer);
    container = document.createElement('div');
    root = createRoot(container);
    act(() => root.render(createElement(Card)));
  });

  afterEach(() => {
    act(() => root.unmount());
    Reflect.deleteProperty(globalThis, 'IntersectionObserver');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    jest.useRealTimers();
  });

  function observe(visible: boolean) {
    act(() => intersection([{ isIntersecting: visible, intersectionRatio: Number(visible) } as IntersectionObserverEntry],
      {} as IntersectionObserver));
  }

  it('activates an initially visible eligible tile without waiting', () => {
    expect(container.textContent).toBe('inactive');
    observe(true);
    expect(container.textContent).toBe('active');
  });

  it('keeps the activation delay after the tile was seen outside the viewport', () => {
    observe(false);
    observe(true);
    expect(container.textContent).toBe('inactive');
    act(() => jest.advanceTimersByTime(1000));
    expect(container.textContent).toBe('active');
  });
});
