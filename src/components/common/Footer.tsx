import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Phone, Mail, MapPin, Award, Heart } from 'lucide-react';
import { Logo } from './Logo';
import { InstallAppButton } from './InstallAppButton';
import { SocialLinks } from './SocialLinks';
import { useLanguage } from '../../services/i18n';
import { WhatsAppIcon } from './WhatsAppIcon';
import {
  OFFICE_ADDRESS, OFFICE_MAP_URL, SUPPORT_EMAIL, SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY, supportWhatsAppUrl
} from '../../lib/supportContact';

export const Footer: React.FC = () => {
  const { t } = useLanguage();
  const [logoFailed, setLogoFailed] = useState(false);

  return (
    <footer className="bg-[#051626] text-slate-300 border-t border-slate-800/90 pt-16 pb-12 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-10 pb-12 border-b border-slate-800/80">
          {/* Brand Col */}
          <div className="lg:col-span-2 space-y-4">
            <Logo variant="dark" size="lg" showTagline={true} />
            <p className="text-xs sm:text-sm text-slate-400 max-w-sm leading-relaxed">
              {t('Connecting verified commercial and personal drivers directly with top logistics fleets, corporate employers, and private vehicle owners. Direct hiring, verified licenses, zero agency cuts.')}
            </p>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <div className="flex items-center gap-1.5 text-xs text-amber-400 bg-amber-400/10 border border-amber-400/20 px-3 py-1.5 rounded-full font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" /> {t('License verification available')}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-emerald-400 bg-emerald-400/10 border border-emerald-400/20 px-3 py-1.5 rounded-full font-semibold">
                <Award className="w-3.5 h-3.5" /> {t('Direct Employer Hiring')}
              </div>
            </div>

            <div className="max-w-sm pt-2">
              <InstallAppButton variant="dark" />
            </div>
          </div>

          {/* Category links */}
          <div>
            <h4 className="text-xs font-bold text-white uppercase tracking-wider mb-4 font-display">
              {t('Driver Categories')}
            </h4>
            <ul className="space-y-0 sm:space-y-2.5 text-xs">
              <li>
                <Link to="/jobs?category=HMV" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('Heavy Truck (HMV)')}
                </Link>
              </li>
              <li>
                <Link to="/jobs?category=LMV" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('Personal & Sedan Chauffeur')}
                </Link>
              </li>
              <li>
                <Link to="/jobs?category=Cab+Driver" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('App-based Cab Driver')}
                </Link>
              </li>
              <li>
                <Link to="/jobs?category=Delivery+Driver" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('Hyperlocal Delivery Pilot')}
                </Link>
              </li>
              <li>
                <Link to="/jobs?category=Bus+Driver" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('School & Staff Bus Driver')}
                </Link>
              </li>
              <li>
                <Link to="/jobs?category=Trailer+Driver" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('40ft Container Trailer Driver')}
                </Link>
              </li>
            </ul>
          </div>

          {/* Quick links */}
          <div>
            <h4 className="text-xs font-bold text-white uppercase tracking-wider mb-4 font-display">
              {t('Recruitment Portals')}
            </h4>
            <ul className="space-y-0 sm:space-y-2.5 text-xs">
              <li>
                <Link to="/jobs" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('Search All Vacancies')}
                </Link>
              </li>
              <li>
                <Link to="/companies" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('Verified Companies')}
                </Link>
              </li>
              <li>
                <Link to="/employer/post-job" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('Post Driver Vacancy')}
                </Link>
              </li>
              <li>
                <Link to="/register?role=driver" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('Join as a Candidate')}
                </Link>
              </li>
              <li>
                <Link to="/login?role=employer" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('Employer Sign In')}
                </Link>
              </li>
              <li>
                <Link to="/safety" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('About Safety & Welfare')}
                </Link>
              </li>
              <li>
                <Link to="/blogs" className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-amber-400 transition-colors">
                  {t('Blogs & Guides')}
                </Link>
              </li>
            </ul>
          </div>

          {/* Contact Col */}
          <div>
            <h4 className="text-xs font-bold text-white uppercase tracking-wider mb-4 font-display">
              {t('Support Desk')}
            </h4>
            <div className="space-y-3 text-xs text-slate-400">
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <a
                  href={OFFICE_MAP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-words min-w-0 leading-relaxed hover:text-white transition-colors"
                >
                  {OFFICE_ADDRESS}
                </a>
              </div>
              <div className="flex items-center gap-2.5">
                <Phone className="w-4 h-4 text-amber-400 shrink-0" />
                <a href={`tel:${SUPPORT_PHONE}`} className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-white transition-colors break-all">
                  {SUPPORT_PHONE_DISPLAY}
                </a>
              </div>
              <div className="flex items-center gap-2.5">
                <WhatsAppIcon className="w-4 h-4 text-emerald-400 shrink-0" />
                <a
                  href={supportWhatsAppUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-white transition-colors"
                >
                  {t('Chat on WhatsApp')}
                </a>
              </div>
              <div className="flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-amber-400 shrink-0" />
                <a href={`mailto:${SUPPORT_EMAIL}`} className="inline-flex items-center min-h-[40px] sm:min-h-0 hover:text-white transition-colors break-all">
                  {SUPPORT_EMAIL}
                </a>
              </div>
              <div className="pt-2">
                <span className="text-[11px] text-slate-500 block">Mon - Sat: 9:00 AM - 7:00 PM IST</span>
              </div>
            </div>

            <h4 className="text-xs font-bold text-white uppercase tracking-wider mt-6 mb-3 font-display">
              {t('Follow Us')}
            </h4>
            <SocialLinks />
          </div>
        </div>

        {/* Bottom copyright & attribution */}
        <div className="pt-8 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-500 gap-4">
          <p>© {new Date().getFullYear()} Driver Hub Inc. {t('All rights reserved.')}</p>
          <div className="flex items-center flex-wrap justify-center gap-x-5 gap-y-0 text-xs">
            <Link to="/privacy" className="inline-flex items-center min-h-[40px] hover:text-slate-400">{t('Privacy Policy')}</Link>
            <Link to="/terms" className="inline-flex items-center min-h-[40px] hover:text-slate-400">{t('Terms of Service')}</Link>
            <Link to="/safety" className="inline-flex items-center min-h-[40px] hover:text-slate-400">{t('Driver Welfare')}</Link>
          </div>
        </div>

        {/* Developer Attribution */}
        <div className="mt-8 pt-6 border-t border-slate-800/60 flex items-center justify-center">
          <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-2.5 text-xs sm:text-sm text-slate-300 text-center">
            <span className="font-medium tracking-wide text-slate-300">
              Designed &amp; Developed with
            </span>
            <span
              className="relative inline-flex items-center justify-center px-0.5 align-middle select-none"
              aria-label="love"
              role="img"
            >
              <Heart
                className="w-4 h-4 shrink-0 inline-block text-red-600 animate-cardiac-heartbeat"
                fill="currentColor"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              {/* Sequential Falling Blood Drops (Releases after DUB-DUB) */}
              <span
                className="absolute left-1/2 top-[12px] -translate-x-1/2 pointer-events-none animate-blood-drop-1"
                aria-hidden="true"
              >
                <svg
                  width="7"
                  height="10"
                  viewBox="0 0 10 14"
                  fill="none"
                  className="drop-shadow-[0_1px_2px_rgba(153,27,27,0.6)]"
                >
                  <defs>
                    <linearGradient id="blood-drop-grad-1" x1="50%" y1="0%" x2="50%" y2="100%">
                      <stop offset="0%" stopColor="#ef4444" />
                      <stop offset="65%" stopColor="#b91c1c" />
                      <stop offset="100%" stopColor="#7f1d1d" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M5,0 C5,0 0.5,6.5 0.5,9.5 C0.5,12 2.5,13.8 5,13.8 C7.5,13.8 9.5,12 9.5,9.5 C9.5,6.5 5,0 5,0 Z"
                    fill="url(#blood-drop-grad-1)"
                  />
                  <ellipse
                    cx="3.5"
                    cy="7.5"
                    rx="1.1"
                    ry="2.2"
                    fill="#ffffff"
                    opacity="0.65"
                    transform="rotate(-15 3.5 7.5)"
                  />
                </svg>
              </span>
              <span
                className="absolute left-1/2 top-[12px] -translate-x-1/2 pointer-events-none animate-blood-drop-2"
                aria-hidden="true"
              >
                <svg
                  width="6"
                  height="9"
                  viewBox="0 0 10 14"
                  fill="none"
                  className="drop-shadow-[0_1px_2px_rgba(153,27,27,0.6)]"
                >
                  <defs>
                    <linearGradient id="blood-drop-grad-2" x1="50%" y1="0%" x2="50%" y2="100%">
                      <stop offset="0%" stopColor="#f43f5e" />
                      <stop offset="65%" stopColor="#be123c" />
                      <stop offset="100%" stopColor="#881337" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M5,0 C5,0 0.5,6.5 0.5,9.5 C0.5,12 2.5,13.8 5,13.8 C7.5,13.8 9.5,12 9.5,9.5 C9.5,6.5 5,0 5,0 Z"
                    fill="url(#blood-drop-grad-2)"
                  />
                  <ellipse
                    cx="3.5"
                    cy="7.5"
                    rx="1.1"
                    ry="2.2"
                    fill="#ffffff"
                    opacity="0.65"
                    transform="rotate(-15 3.5 7.5)"
                  />
                </svg>
              </span>
            </span>
            <span className="font-medium tracking-wide text-slate-300">
              by
            </span>
            <a
              href="https://webhostingbaba.com/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Hosting Baba official website (opens in a new tab)"
              title="Visit Hosting Baba — https://webhostingbaba.com/"
              className="inline-flex items-center bg-[#111110] hover:bg-[#1b1b19] px-2.5 py-1 rounded-lg border border-slate-700/90 hover:border-amber-400/60 shadow-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              {!logoFailed ? (
                <img
                  src="/hosting-baba-logo.png"
                  alt="Hosting Baba"
                  onError={() => setLogoFailed(true)}
                  className="h-6 sm:h-7 w-auto object-contain select-none"
                />
              ) : (
                <span className="font-extrabold text-white text-xs sm:text-sm tracking-wide px-1.5 py-0.5">
                  Hosting Baba
                </span>
              )}
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
};
