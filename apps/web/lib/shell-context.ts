/**
 * shell-context.ts
 * Defines the per-route context panel type for the global shell layout.
 * Each authenticated route maps to a right-panel slot type.
 *
 * Single source of truth — do NOT scatter route→panel logic across page files.
 */

export type ContextPanelType = 'none' | 'filters' | 'insights' | 'actions';

/**
 * Explicit route prefix → panel mapping.
 * More-specific prefixes should be listed first.
 */
const ROUTE_CONTEXT_MAP: Array<{ prefix: string; type: ContextPanelType }> = [
    { prefix: '/', type: 'actions' },         // Dashboard
    { prefix: '/live', type: 'filters' },
    { prefix: '/recordings', type: 'filters' },
    { prefix: '/alerts', type: 'filters' },
    { prefix: '/analytics', type: 'insights' },
    { prefix: '/inventory', type: 'none' },
    { prefix: '/settings', type: 'none' },
    { prefix: '/reports', type: 'none' },
];

/**
 * Returns the context panel type for a given pathname.
 * Uses longest-prefix match so /alerts/detail still returns 'filters'.
 */
export function getRouteContext(pathname: string | null | undefined): ContextPanelType {
    if (!pathname) return 'none';

    // Sort longest prefix first for most-specific match
    const sorted = [...ROUTE_CONTEXT_MAP].sort(
        (a, b) => b.prefix.length - a.prefix.length,
    );

    for (const { prefix, type } of sorted) {
        // Root '/' must be exact; all others use startsWith
        if (prefix === '/') {
            if (pathname === '/') return type;
        } else if (pathname === prefix || pathname.startsWith(`${prefix}/`) || pathname.startsWith(`${prefix}?`)) {
            return type;
        }
    }
    return 'none';
}

/**
 * Returns true if a context panel should be rendered for the given pathname.
 */
export function hasContextPanel(pathname: string | null | undefined): boolean {
    return getRouteContext(pathname) !== 'none';
}
