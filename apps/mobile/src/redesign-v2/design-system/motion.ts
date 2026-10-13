export const duration = { fast: 120, base: 200, slow: 320 } as const;

export const easing = { standard: 'ease-out', emphasised: 'ease-in-out' } as const;

// Reduce-motion is a hard zero, not a shortened animation. A user who asks for
// no motion gets none, including on transitions we consider subtle.
export function resolveDuration(ms: number, reduceMotion: boolean): number {
  return reduceMotion ? 0 : ms;
}
