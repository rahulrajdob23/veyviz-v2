'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { Copy, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

type CopyButtonProps = {
  text: string;
  label?: string;
  className?: string;
  disabled?: boolean;
};

export function CopyButton({ text, label, className, disabled = false }: CopyButtonProps) {
  const t = useTranslations('common.copyButton');
  const [copied, setCopied] = React.useState(false);

  const handleCopy = React.useCallback(async () => {
    if (disabled) {
      return;
    }

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast({ title: t('copiedToast') });
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error('[CopyButton] Failed to copy text', error);
      toast({
        title: t('failedToast'),
        variant: 'destructive',
      });
    }
  }, [text, disabled, t]);

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleCopy}
      disabled={disabled}
      className={cn('gap-2', className)}
    >
      {copied ? (
        <Check className="h-4 w-4 text-emerald-600" aria-hidden />
      ) : (
        <Copy className="h-4 w-4" aria-hidden />
      )}
      {copied ? t('copied') : (label ?? t('label'))}
    </Button>
  );
}
