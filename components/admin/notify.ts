import {useAppStore} from '../../store';

/** In-app message for Settings screens, instead of a browser pop-up (Orders flow study, 9.76). */
export function notify(message: string, type: 'error' | 'success' | 'info' | 'warning' = 'error'): void {
  useAppStore.getState().showToast(type, message, undefined, type === 'error' ? 9000 : 6000);
}
