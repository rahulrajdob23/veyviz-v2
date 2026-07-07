'use client';

/**
 * context-panel.tsx
 *
 * Global right-side context panel for the shell layout.
 *
 * Architecture — Split Context Pattern (prevents infinite re-render loops):
 *
 *  WRITE context (PanelWriteContext):
 *    - Contains setContent / setTitle as STABLE REFS (function identity never changes).
 *    - useRegisterContextPanel subscribes to this — it never re-renders when content changes.
 *    - This breaks the cycle: write → read ctx changes → write consumer re-renders → write again.
 *
 *  READ context (PanelReadContext):
 *    - Contains content / title state values.
 *    - Only ContextPanel (the display component) and usePanelContent subscribe to this.
 *    - Page components (AlertsPage, etc.) never subscribe to the read context.
 *
 *  Flow:
 *    Page calls useRegisterContextPanel → reads from PanelWriteContext (stable) →
 *    calls setContent (state setter ref) → PanelProvider re-renders →
 *    PanelReadContext value changes → ContextPanel re-renders (display only).
 *    Page does NOT re-render because it only subscribed to PanelWriteContext which never changed.
 */

import * as React from 'react';
import { useLocale } from 'next-intl';
import { X } from 'lucide-react';
import { isRtlLocale } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { ContextPanelType } from '@/lib/shell-context';

// ─── Write Context (stable setters — never causes consumer re-renders) ────────

type PanelWriteContextValue = {
  setContent: (node: React.ReactNode) => void;
  setTitle: (title: string) => void;
};

const PanelWriteContext = React.createContext<PanelWriteContextValue>({
  setContent: () => undefined,
  setTitle: () => undefined,
});

// ─── Read Context (content + title — only ContextPanel reads this) ────────────

type PanelReadContextValue = {
  content: React.ReactNode;
  title: string;
};

const PanelReadContext = React.createContext<PanelReadContextValue>({
  content: null,
  title: '',
});

// ─── Provider ─────────────────────────────────────────────────────────────────

/**
 * Provider — wrap the AppShell children with this so pages can register content.
 * Uses split contexts to prevent pages from re-rendering when panel content changes.
 */
export function ContextPanelProvider({ children }: { children: React.ReactNode }) {
  const [content, setContent] = React.useState<React.ReactNode>(null);
  const [title, setTitle] = React.useState('');

  // Stable write context value: React setState dispatchers are already stable,
  // but we memoize the object so the context value identity never changes.
  const writeValue = React.useMemo<PanelWriteContextValue>(
    () => ({ setContent, setTitle }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [], // intentionally empty — React's setState dispatchers are permanently stable
  );

  const readValue = React.useMemo<PanelReadContextValue>(
    () => ({ content, title }),
    [content, title],
  );

  return (
    <PanelWriteContext.Provider value={writeValue}>
      <PanelReadContext.Provider value={readValue}>{children}</PanelReadContext.Provider>
    </PanelWriteContext.Provider>
  );
}

// ─── useRegisterContextPanel ──────────────────────────────────────────────────

/**
 * Hook for pages to register their context panel content.
 * Call this at the top level of the page component.
 *
 * ⚠ The caller MUST memoize the `node` argument with useMemo.
 *   Otherwise a new JSX element is created on every render and the panel
 *   will re-render unnecessarily (though it won't cause an infinite loop anymore).
 *
 * @example
 * const panelNode = useMemo(() => <MyFiltersPanel filters={filters} />, [filters]);
 * useRegisterContextPanel('Filters', panelNode);
 */
export function useRegisterContextPanel(title: string, node: React.ReactNode) {
  // Reads from the WRITE context only (stable, never changes → this hook consumer
  // never re-renders due to panel content changes).
  const { setContent, setTitle } = React.useContext(PanelWriteContext);

  // Register on mount and update title if it changes.
  React.useEffect(() => {
    setTitle(title);
    setContent(node);
    // Cleanup on unmount
    return () => {
      setContent(null);
      setTitle('');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title]);

  // Sync content when the memoized node reference changes.
  // Safe: setContent is a stable ref, so this effect only fires when `node` truly changes.
  React.useEffect(() => {
    setContent(node);
  }, [node, setContent]);
}

// ─── usePanelContent ─────────────────────────────────────────────────────────

/**
 * Internal hook to read panel content — used by ContextPanel component only.
 */
export function usePanelContent() {
  return React.useContext(PanelReadContext);
}

// ─── Desktop Panel ────────────────────────────────────────────────────────────

interface ContextPanelProps {
  routeContext: ContextPanelType;
  className?: string;
}

/**
 * Desktop sticky aside — visible on xl+ when route has a context panel type.
 * Hidden on smaller screens; the Sheet variant in TopBar handles mobile.
 */
export function ContextPanel({ routeContext, className }: ContextPanelProps) {
  const locale = useLocale();
  const { content, title } = usePanelContent();
  const isRtl = isRtlLocale(locale);

  if (routeContext === 'none' || !content) return null;

  return (
    <aside
      aria-label={`${title} panel`}
      className={cn(
        'border-border bg-card/40 sticky top-0 hidden h-screen w-[280px] flex-shrink-0 flex-col overflow-hidden 2xl:flex',
        isRtl ? 'border-r' : 'border-l',
        className,
      )}
    >
      <ContextPanelInner title={title} content={content} />
    </aside>
  );
}

// ─── Mobile Sheet Content ─────────────────────────────────────────────────────

/**
 * Mobile Sheet content — rendered inside TopBar's right Sheet.
 */
export function ContextPanelSheetContent() {
  const { content, title } = usePanelContent();
  if (!content) {
    return (
      <div className="text-muted-foreground flex h-full items-center justify-center p-6 text-sm">
        No options for this page.
      </div>
    );
  }
  return <ContextPanelInner title={title} content={content} />;
}

// ─── Shared Inner Layout ──────────────────────────────────────────────────────

function ContextPanelInner({ title, content }: { title: string; content: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {title && (
        <div className="border-border flex-shrink-0 border-b bg-inherit px-4 py-3">
          <h2 className="text-foreground text-sm font-semibold uppercase tracking-wide">{title}</h2>
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">{content}</div>
    </div>
  );
}

// ─── Close Button ─────────────────────────────────────────────────────────────

export function ContextPanelCloseButton({
  onClick,
  className,
}: {
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Close panel"
      className={cn(
        'border-border text-muted-foreground hover:text-foreground inline-flex h-8 w-8 items-center justify-center rounded-md border transition',
        className,
      )}
    >
      <X className="h-4 w-4" />
    </button>
  );
}
