import { AgentOSMobileError } from './common.js';

export interface MobileLayout {
  locale: string;
  theme: 'light' | 'dark';
  width: number;
  height: number;
  capsule: { x: number; y: number; width: number; height: number };
  safeArea: { top: number; right: number; bottom: number; left: number };
}

export class SystemModule {
  getLanguage(): string {
    return (typeof document !== 'undefined' && document.documentElement.lang)
      || (typeof navigator !== 'undefined' && navigator.language)
      || 'zh-CN';
  }

  /** Read a fresh snapshot after host attribute, inset, or viewport changes. */
  getLayout(): MobileLayout {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      throw new AgentOSMobileError('webview_unavailable');
    }
    const root = document.documentElement;
    const css = window.getComputedStyle(root);
    const read = (key: string) => parseFloat(css.getPropertyValue('--agentos-' + key)) || 0;
    const theme = root.dataset.theme || (window.matchMedia?.('(prefers-color-scheme:dark)').matches
      ? 'dark' : 'light');
    return {
      locale: this.getLanguage(),
      theme: theme === 'dark' ? 'dark' : 'light',
      width: window.innerWidth, height: window.innerHeight,
      capsule: {
        x: read('capsule-x'), y: read('capsule-y'),
        width: read('capsule-width'), height: read('capsule-height')
      },
      safeArea: {
        top: read('safe-top'), right: read('safe-right'),
        bottom: read('safe-bottom'), left: read('safe-left')
      }
    };
  }
}
