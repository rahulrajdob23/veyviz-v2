'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Circle } from 'lucide-react';

type PTZDirection = 'up' | 'down' | 'left' | 'right' | 'zoom-in' | 'zoom-out';

type PTZPadProps = {
  onMove?: (direction: PTZDirection) => void;
  onStop?: () => void;
};

export function PTZPad({ onMove, onStop }: PTZPadProps) {
  const handlePress = (direction: PTZDirection) => () => {
    onMove?.(direction);
  };

  const handleRelease = () => onStop?.();

  const buttonProps = {
    variant: 'secondary' as const,
    size: 'icon' as const,
    className: 'h-9 w-9 rounded-full shadow-sm',
    onMouseLeave: handleRelease,
    onMouseUp: handleRelease,
    onTouchEnd: handleRelease,
  };

  return (
    <div className="text-muted-foreground grid w-max grid-cols-3 gap-2">
      <div />
      <Button
        {...buttonProps}
        aria-label="Pan up"
        onMouseDown={handlePress('up')}
        onTouchStart={handlePress('up')}
      >
        <ChevronUp className="h-4 w-4" />
      </Button>
      <div />
      <Button
        {...buttonProps}
        aria-label="Pan left"
        onMouseDown={handlePress('left')}
        onTouchStart={handlePress('left')}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <Button
        {...buttonProps}
        variant="default"
        aria-label="Center"
        onClick={() => {
          onStop?.();
        }}
      >
        <Circle className="h-4 w-4" />
      </Button>
      <Button
        {...buttonProps}
        aria-label="Pan right"
        onMouseDown={handlePress('right')}
        onTouchStart={handlePress('right')}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
      <div />
      <Button
        {...buttonProps}
        aria-label="Pan down"
        onMouseDown={handlePress('down')}
        onTouchStart={handlePress('down')}
      >
        <ChevronDown className="h-4 w-4" />
      </Button>
      <div className="flex flex-col gap-2">
        <Button
          {...buttonProps}
          aria-label="Zoom in"
          onMouseDown={handlePress('zoom-in')}
          onTouchStart={handlePress('zoom-in')}
        >
          +
        </Button>
        <Button
          {...buttonProps}
          aria-label="Zoom out"
          onMouseDown={handlePress('zoom-out')}
          onTouchStart={handlePress('zoom-out')}
        >
          -
        </Button>
      </div>
    </div>
  );
}
