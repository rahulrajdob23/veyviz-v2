'use client';

/* eslint-disable @next/next/no-img-element */

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

type AlertSnapshotImageProps = {
  src?: string;
  fallbackVideoSrc?: string;
  alt: string;
  className?: string;
  videoClassName?: string;
  fallbackClassName?: string;
  fallbackLabel?: string;
  videoControls?: boolean;
  width?: number;
  height?: number;
  loading?: 'eager' | 'lazy';
};

export function AlertSnapshotImage({
  src,
  fallbackVideoSrc,
  alt,
  className,
  videoClassName,
  fallbackClassName,
  fallbackLabel = 'No image',
  videoControls = true,
  width,
  height,
  loading = 'lazy',
}: AlertSnapshotImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src, fallbackVideoSrc]);

  if (!src || failed) {
    if (fallbackVideoSrc) {
      return (
        <video
          src={fallbackVideoSrc}
          className={videoClassName ?? className}
          controls={videoControls}
          playsInline
        />
      );
    }
    return (
      <span
        className={cn(
          'border-border/70 text-muted-foreground inline-flex items-center justify-center rounded-md border text-xs',
          fallbackClassName ?? className,
        )}
      >
        {fallbackLabel}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={loading}
      className={className}
      onError={() => setFailed(true)}
    />
  );
}
