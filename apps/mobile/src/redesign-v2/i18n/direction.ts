const reversed: Record<string, string> = {
  back: 'forward', forward: 'back', 'arrow-back': 'arrow-forward', 'arrow-forward': 'arrow-back',
  'chevron-left': 'chevron-right', 'chevron-right': 'chevron-left',
};

// Native RTL already mirrors row order. Only navigation glyphs need their semantic direction changed.
export function directionalIconName(name: string, isRTL: boolean): string {
  return isRTL ? reversed[name] ?? name : name;
}
