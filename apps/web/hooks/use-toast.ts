import * as React from 'react';
import { ToastActionElement, type ToastProps } from '@/types/toast';

type ToasterToast = ToastProps & {
  id: string;
  title?: React.ReactNode;
  description?: React.ReactNode;
  action?: ToastActionElement;
  variant?: 'default' | 'destructive';
};
type ToastOptions = Omit<ToasterToast, 'id'>;

const TOAST_LIMIT = 5;
const TOAST_REMOVE_DELAY = 1000;

type ActionType =
  | { type: 'ADD_TOAST'; toast: ToasterToast }
  | { type: 'UPDATE_TOAST'; toast: Partial<ToasterToast> & { id: string } }
  | { type: 'DISMISS_TOAST'; toastId?: string }
  | { type: 'REMOVE_TOAST'; toastId?: string };

function reducer(state: ToasterToast[], action: ActionType) {
  switch (action.type) {
    case 'ADD_TOAST':
      return [action.toast, ...state].slice(0, TOAST_LIMIT);
    case 'UPDATE_TOAST':
      return state.map((toast) =>
        toast.id === action.toast.id ? { ...toast, ...action.toast } : toast,
      );
    case 'DISMISS_TOAST':
      return state.map((toast) =>
        action.toastId && toast.id !== action.toastId ? toast : { ...toast, open: false },
      );
    case 'REMOVE_TOAST':
      return state.filter((toast) => toast.id !== action.toastId);
  }
}

const toastTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

const listeners = new Set<(state: ToasterToast[]) => void>();
let memoryState: ToasterToast[] = [];

function dispatch(action: ActionType) {
  memoryState = reducer(memoryState, action);
  listeners.forEach((listener) => listener(memoryState));
}

export function toast(props: ToastOptions) {
  const id = Math.random().toString(36).slice(2);

  dispatch({
    type: 'ADD_TOAST',
    toast: {
      id,
      ...props,
    },
  });

  return {
    id,
    dismiss: () => dismiss(id),
    update: (toastProps: ToastOptions) =>
      dispatch({ type: 'UPDATE_TOAST', toast: { ...toastProps, id } }),
  };
}

export function useToast() {
  const [state, setState] = React.useState<ToasterToast[]>(memoryState);

  React.useEffect(() => {
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);

  return {
    toasts: state,
    toast,
    dismiss,
    remove,
  };
}

function dismiss(toastId?: string) {
  dispatch({ type: 'DISMISS_TOAST', toastId });

  if (toastId) {
    const timeout = setTimeout(() => {
      dispatch({ type: 'REMOVE_TOAST', toastId });
    }, TOAST_REMOVE_DELAY);
    toastTimeouts.set(toastId, timeout);
  }
}

function remove(toastId?: string) {
  dispatch({ type: 'REMOVE_TOAST', toastId });
  if (toastId) {
    const timeout = toastTimeouts.get(toastId);
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}
