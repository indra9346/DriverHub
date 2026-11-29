import React from 'react';
import { useLocation } from 'react-router-dom';
import { Phone } from 'lucide-react';
import { WhatsAppIcon } from './WhatsAppIcon';
import { useLanguage } from '../../services/i18n';
import { SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY, supportWhatsAppUrl } from '../../lib/supportContact';

// Full-screen chat pages, where the buttons would sit over the conversation.
const HIDDEN_ON_PATHS = ['/driver/messages', '/employer/messages'];

/**
 * WhatsApp and Call buttons fixed to the right edge of the screen, so help is
 * one tap away on every page. On a laptop the label slides out on hover.
 */
export const ContactSideRail: React.FC = () => {
  const { t, lang } = useLanguage();
  const location = useLocation();
  if (HIDDEN_ON_PATHS.some(path => location.pathname.startsWith(path))) return null;

  const greeting = lang === 'kn' ? 'ನಮಸ್ಕಾರ DriverHub, ನನಗೆ ಸಹಾಯ ಬೇಕು.' : 'Hello DriverHub, I need help.';
  const labelClass =
    'pointer-events-none hidden lg:block mr-2 whitespace-nowrap rounded-full bg-[#08233F] px-3 py-1.5 text-xs font-bold text-white shadow-lg ' +
    'opacity-0 translate-x-2 transition-all duration-200 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0';

  // Phones: round buttons in the bottom-left corner, above the bottom menu
  // (the assistant sits bottom-right). Laptops: tabs on the right edge.
  const buttonShape =
    'flex h-11 w-11 lg:h-12 lg:w-12 items-center justify-center rounded-full lg:rounded-l-2xl lg:rounded-r-none border border-white/80 lg:border-r-0 transition-transform duration-200 lg:group-hover:-translate-x-1';

  return (
    <nav
      aria-label={t('Contact DriverHub')}
      className="dh-contact-rail fixed z-30 flex flex-col gap-2 print:hidden left-3 bottom-[calc(6.5rem+env(safe-area-inset-bottom))] items-start lg:left-auto lg:right-0 lg:bottom-auto lg:top-1/2 lg:-translate-y-1/2 lg:items-end"
    >
      <a
        href={supportWhatsAppUrl(greeting)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${t('Chat on WhatsApp')} ${SUPPORT_PHONE_DISPLAY}`}
        className="group flex items-center rounded-full lg:rounded-l-2xl focus:outline-none"
      >
        <span className={labelClass}>{t('Chat on WhatsApp')}</span>
        <span className={`${buttonShape} bg-[#25D366] text-white shadow-[0_6px_18px_rgba(37,211,102,0.45)] group-focus-visible:ring-4 group-focus-visible:ring-emerald-300`}>
          <WhatsAppIcon className="h-6 w-6" />
        </span>
      </a>
      <a
        href={`tel:${SUPPORT_PHONE}`}
        aria-label={`${t('Call us')} ${SUPPORT_PHONE_DISPLAY}`}
        className="group flex items-center rounded-full lg:rounded-l-2xl focus:outline-none"
      >
        <span className={labelClass}>{t('Call us')} {SUPPORT_PHONE_DISPLAY}</span>
        <span className={`${buttonShape} bg-[#08233F] text-amber-400 shadow-[0_6px_18px_rgba(8,35,63,0.4)] group-focus-visible:ring-4 group-focus-visible:ring-amber-300`}>
          <Phone className="h-5 w-5" />
        </span>
      </a>
    </nav>
  );
};
