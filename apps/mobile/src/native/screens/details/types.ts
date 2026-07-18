export type DetailViewState =
  | { readonly status: 'ready' }
  | { readonly status: 'loading'; readonly message?: string }
  | { readonly status: 'empty'; readonly title?: string; readonly message?: string; readonly actionLabel?: string }
  | { readonly status: 'denied'; readonly title?: string; readonly message?: string; readonly actionLabel?: string }
  | { readonly status: 'offline'; readonly title?: string; readonly message?: string; readonly actionLabel?: string }
  | { readonly status: 'error'; readonly title?: string; readonly message?: string; readonly actionLabel?: string };

export interface DetailField {
  readonly label: string;
  readonly value: string;
  readonly tone?: 'default' | 'primary' | 'success' | 'warning' | 'critical';
}

export interface DetailTimelineItem {
  readonly id: string;
  readonly timestamp: string;
  readonly title: string;
  readonly description?: string;
  readonly muted?: boolean;
}

export interface DetailCapture {
  readonly id: string;
  readonly label: string;
  readonly timestamp: string;
  readonly imageUri?: string;
  readonly imageAccessibilityLabel: string;
  readonly metadata?: string;
}
