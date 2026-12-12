// "Get the app": which store buttons to show (links are in data/appLinks.ts).
import { useEffect, useState } from 'react';

let installedThisVisit = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

if (typeof window !== 'undefined') {
  // Stops Chrome offering the browser (home-screen) version next to the store app.
  window.addEventListener('beforeinstallprompt', event => event.preventDefault());
  window.addEventListener('appinstalled', () => {
    installedThisVisit = true;
    notify();
  });
}

const isRunningAsApp = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isIosDevice = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const isAndroidDevice = () => /android/i.test(navigator.userAgent);

export function useInstallApp() {
  const [, rerender] = useState(0);
  useEffect(() => {
    const listener = () => rerender(count => count + 1);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);

  return {
    isInstalled: installedThisVisit || isRunningAsApp(),
    // A phone sees only its own store; computers see both.
    showGooglePlay: !isIosDevice(),
    showAppStore: !isAndroidDevice()
  };
}

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Service worker not registered:', error));
  });
}
