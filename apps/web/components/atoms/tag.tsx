import { Badge, type BadgeProps } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import * as React from 'react';

export interface TagProps extends BadgeProps {
  icon?: React.ReactNode;
}

export function Tag({ icon, className, children, variant = 'secondary', ...props }: TagProps) {
  return (
    <Badge
      variant={variant}
      className={cn('flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs', className)}
      {...props}
    >
      {icon}
      {children}
    </Badge>
  );
}
