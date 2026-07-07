'use client';

/* eslint-disable @next/next/no-img-element */

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

type AlertSnapshotImageProps = {
  src?: string;
  alt: string;
  fallbackVideoSrc?: string;
  className?: string;
  fallbackClassName?: string;
  fallbackLabel?: string;
  videoClassName?: string;
  videoControls?: boolean;
  width?: number;
  height?: number;
  loading?: 'eager' | 'lazy';
};

export function AlertSnapshotImage({
  src,
  alt,
  fallbackVideoSrc,
  className,
  fallbackClassName,
  fallbackLabel = 'No image',
  videoClassName,
  videoControls = false,
  width,
  height,
  loading = 'lazy',
}: AlertSnapshotImageProps) {
  const [failed, setFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    setVideoFailed(false);
  }, [src, fallbackVideoSrc]);

  if ((!src || failed) && fallbackVideoSrc && !videoFailed) {
    return (
      <video
        src={fallbackVideoSrc}
        aria-label={alt}
        className={videoClassName ?? className}
        controls={videoControls}
        muted={!videoControls}
        playsInline
        preload="metadata"
        onError={() => setVideoFailed(true)}
      />
    );
  }

  if (!src || failed) {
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
