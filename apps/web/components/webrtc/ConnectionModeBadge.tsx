'use client';

import {
  CONNECTION_MODE_EXPLANATIONS,
  type ConnectionMode,
} from '@veyviz/shared/dist/media/connection-mode';

export default function ConnectionModeBadge({ mode }: { mode: ConnectionMode }) {
  return (
    <span className="pointer-events-none group absolute left-2 top-2 z-30 max-w-[85%]" data-connection-mode={mode}>
      <button
        type="button"
        aria-label={`${mode}. ${CONNECTION_MODE_EXPLANATIONS[mode]}`}
        title={CONNECTION_MODE_EXPLANATIONS[mode]}
        className="pointer-events-auto rounded bg-black/90 px-2 py-1 text-xs font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        onClick={(event) => event.stopPropagation()}
      >
        {mode}
      </button>
      <span
        role="tooltip"
        className="mt-1 hidden rounded bg-black/95 p-2 text-xs text-white group-focus-within:block group-hover:block"
      >
        {CONNECTION_MODE_EXPLANATIONS[mode]}
      </span>
    </span>
  );
}
