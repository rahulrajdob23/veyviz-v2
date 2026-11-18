'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Maximize2, Minimize2, Move, X } from 'lucide-react';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import type { LiveCamera } from '@/lib/live-camera';

type Point = { x: number; y: number };

/** Cameras must already be authorized, in scope and ready for browser playback. */
export function RecordingLivePanel({ cameras, cameraId, onCameraChange, onClose, locale }: {
  cameras: LiveCamera[];
  cameraId: string;
  onCameraChange: (cameraId: string) => void;
  onClose: () => void;
  locale: string;
}) {
  const ar = locale.startsWith('ar');
  const camera = cameras.find(item => item.id === cameraId);
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; origin: Point } | null>(null);
  const [position, setPosition] = useState<Point>({ x: 12, y: 72 });
  const [minimized, setMinimized] = useState(false);
  const [closed, setClosed] = useState(false);

  const clamp = useCallback((point: Point): Point => {
    const bounds = panel.current?.getBoundingClientRect();
    const width = bounds?.width || Math.min(410, window.innerWidth);
    const height = bounds?.height || Math.min(280, window.innerHeight);
    return { x: Math.max(0, Math.min(point.x, window.innerWidth - width)), y: Math.max(0, Math.min(point.y, window.innerHeight - height)) };
  }, []);

  useEffect(() => {
    setPosition(clamp({ x: window.innerWidth - 426, y: window.innerHeight - 296 }));
    const onMove = (event: PointerEvent) => {
      const current = drag.current;
      if (!current || event.pointerId !== current.pointerId) return;
      setPosition(clamp({ x: current.origin.x + event.clientX - current.x, y: current.origin.y + event.clientY - current.y }));
    };
    const stop = () => { drag.current = null; };
    const resize = () => setPosition(current => clamp(current));
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      window.removeEventListener('resize', resize);
    };
  }, [clamp]);
  useEffect(() => { setPosition(current => clamp(current)); }, [clamp, minimized]);

  if (closed) return null;
  return <aside ref={panel} role="region" aria-label={ar ? 'نافذة البث المباشر' : 'Live camera feed'} dir={ar ? 'rtl' : 'ltr'}
    style={{ left: position.x, top: position.y }} className={`fixed z-50 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border-2 border-rose-500 bg-slate-950/95 text-white shadow-2xl backdrop-blur-md ${minimized ? 'w-80' : 'w-[410px]'}`}>
    <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-gradient-to-r from-slate-900 via-rose-950/60 to-slate-900 px-3 py-2">
      <button type="button" aria-label={ar ? 'نقل نافذة البث بالأسهم' : 'Move live window with arrow keys'} title={ar ? 'اسحب أو استخدم مفاتيح الأسهم' : 'Drag or use arrow keys to move'}
        className="flex min-w-0 flex-1 touch-none cursor-grab items-center gap-2 text-start text-xs font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400"
        onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, origin: position }; }}
        onKeyDown={event => {
          const step = event.shiftKey ? 60 : 20;
          const delta: Record<string, Point> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
          const move = delta[event.key];
          if (!move) return;
          event.preventDefault(); setPosition(current => clamp({ x: current.x + move.x, y: current.y + move.y }));
        }}>
        <Move aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" /><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-rose-500" />
        <span className="truncate">{ar ? 'مباشر' : 'LIVE'} · {camera?.name ?? (ar ? 'الكاميرا غير متاحة' : 'Camera unavailable')}</span>
      </button>
      <button type="button" aria-label={minimized ? (ar ? 'توسيع البث المباشر' : 'Restore live feed') : (ar ? 'تصغير البث المباشر' : 'Minimize live feed')} aria-expanded={!minimized} onClick={() => setMinimized(value => !value)} className="grid min-h-11 min-w-11 place-items-center rounded p-1 text-slate-400 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 sm:min-h-0 sm:min-w-0">
        {minimized ? <Maximize2 aria-hidden="true" className="h-4 w-4" /> : <Minimize2 aria-hidden="true" className="h-4 w-4" />}
      </button>
      <button type="button" aria-label={ar ? 'إغلاق البث المباشر' : 'Close live feed'} onClick={() => { setClosed(true); onClose(); }} className="grid min-h-11 min-w-11 place-items-center rounded p-1 text-slate-400 hover:text-rose-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 sm:min-h-0 sm:min-w-0"><X aria-hidden="true" className="h-4 w-4" /></button>
    </div>
    {!minimized ? <div className="space-y-2.5 p-3">
      <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs"><Camera aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-rose-400" />
        <select aria-label={ar ? 'كاميرا البث المباشر' : 'Live feed camera'} value={camera?.id ?? ''} onChange={event => { const id = event.target.value; if (cameras.some(item => item.id === id)) onCameraChange(id); }} className="min-h-11 w-full bg-transparent text-white outline-none sm:min-h-0">
          {!camera ? <option value="" disabled>{ar ? 'الكاميرا غير متاحة' : 'Camera unavailable'}</option> : null}
          {cameras.map(item => <option key={item.id} value={item.id} className="bg-slate-900">{item.name}</option>)}
        </select>
      </div>
      {camera ? <SdPlaybackSurface key={JSON.stringify([camera.id, camera.site, camera.agentId])} camera={camera} fallbackSurface="fullscreen" fallbackPriority="focused" demandActive showStatusOverlay className="relative aspect-video w-full" />
        : <p role="status" className="rounded-lg border border-slate-800 p-4 text-xs text-slate-300">{ar ? 'هذه الكاميرا غير متاحة للبث المباشر.' : 'This camera is unavailable for live playback.'}</p>}
    </div> : null}
  </aside>;
}
