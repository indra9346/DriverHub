import React from 'react';
import { useLanguage } from '../../services/i18n';
import { useInstallApp } from '../../services/installApp';
import { APP_STORE_URL, GOOGLE_PLAY_URL } from '../../data/appLinks';

const GooglePlayIcon = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" aria-hidden="true">
    <path fill="#00D2FF" d="M3.6 1.8 13.8 12 3.6 22.2c-.4-.2-.6-.6-.6-1.1V2.9c0-.5.2-.9.6-1.1Z" />
    <path fill="#00F076" d="M17.2 8.6 13.8 12 3.6 1.8c.4-.2.9-.2 1.3.1l12.3 6.7Z" />
    <path fill="#FF3A44" d="M17.2 15.4 4.9 22.1c-.4.3-.9.3-1.3.1L13.8 12l3.4 3.4Z" />
    <path fill="#FFC900" d="M21 10.7c1 .6 1 2 0 2.6l-3.8 2.1L13.8 12l3.4-3.4L21 10.7Z" />
  </svg>
);

const AppleIcon = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" fill="currentColor" aria-hidden="true">
    <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09ZM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25Z" />
  </svg>
);

// "Get the Driver Hub app" card: Google Play on Android, App Store on iPhone,
// both on computers. Hidden when the site already runs as an installed app.
export const InstallAppButton: React.FC<{ variant?: 'light' | 'dark' }> = ({ variant = 'light' }) => {
  const { t } = useLanguage();
  const { isInstalled, showGooglePlay, showAppStore } = useInstallApp();

  if (isInstalled) return null;

  const dark = variant === 'dark';
  const stores = [
    { show: showGooglePlay, href: GOOGLE_PLAY_URL, name: 'Google Play', label: t('Get it on'), Icon: GooglePlayIcon },
    { show: showAppStore, href: APP_STORE_URL, name: 'App Store', label: t('Download on the'), Icon: AppleIcon }
  ].filter(store => store.show);

  return (
    <div className={`p-3 rounded-2xl border ${
      dark ? 'bg-white/5 border-slate-700/80' : 'bg-amber-50 border-amber-200'
    }`}>
      <div className="flex items-center gap-3">
        <img src="/logo-192.png" alt="" className="w-11 h-11 rounded-xl shrink-0" />
        <div className="min-w-0 flex-1">
          <p className={`text-xs font-extrabold ${dark ? 'text-white' : 'text-slate-900'}`}>{t('Get the Driver Hub app')}</p>
          <p className={`text-[11px] leading-snug mt-0.5 ${dark ? 'text-slate-400' : 'text-slate-600'}`}>
            {t('Free on Google Play and the App Store.')}
          </p>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        {stores.map(({ href, name, label, Icon }) => (
          <a
            key={name}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${t('Download App')} - ${name}`}
            className={`flex-1 min-w-0 inline-flex items-center justify-center gap-2 min-h-[48px] px-2 rounded-xl bg-[#08233F] hover:bg-[#051626] text-white border transition-colors ${
              dark ? 'border-slate-500' : 'border-[#08233F]'
            }`}
          >
            <Icon />
            <span className="text-left leading-tight whitespace-nowrap">
              <span className="block text-[10px] text-slate-300">{label}</span>
              <span className="block text-sm font-bold">{name}</span>
            </span>
          </a>
        ))}
      </div>
    </div>
  );
};
