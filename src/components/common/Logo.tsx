import React from 'react';
import { Link } from 'react-router-dom';

interface LogoProps {
  variant?: 'light' | 'dark';
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showTagline?: boolean;
  clickable?: boolean;
  className?: string;
  /** Hide the tagline on very narrow phones so the header never overflows. */
  hideTaglineOnMobile?: boolean;
  /** Hide the tagline from 1024 to 1279 px, where the laptop header is tight. */
  hideTaglineOnLaptop?: boolean;
}

export const Logo: React.FC<LogoProps> = ({
  variant = 'light',
  size = 'md',
  showTagline = true,
  clickable = true,
  className = '',
  hideTaglineOnMobile = false,
  hideTaglineOnLaptop = false,
}) => {
  // Ranges that never overlap, so no breakpoint order can mix them up.
  const taglineVisibility = hideTaglineOnMobile && hideTaglineOnLaptop
    ? 'hidden min-[400px]:max-lg:block xl:block'
    : hideTaglineOnMobile
      ? 'hidden min-[400px]:block'
      : hideTaglineOnLaptop
        ? 'lg:max-xl:hidden'
        : '';
  const sizeMap = {
    sm: { icon: 'w-7 h-7 rounded-lg', text: 'text-lg', tag: 'text-[9px]' },
    md: { icon: 'w-10 h-10 rounded-xl', text: 'text-xl', tag: 'text-[10px]' },
    lg: { icon: 'w-12 h-12 rounded-2xl', text: 'text-2xl', tag: 'text-xs' },
    xl: { icon: 'w-16 h-16 rounded-3xl', text: 'text-3xl', tag: 'text-sm' },
  };

  const currentSize = sizeMap[size];
  // The site header on narrow phones also carries Blogs, language, alerts and
  // the menu: the mark and name get a little smaller there so nothing overlaps.
  const compact = hideTaglineOnMobile && size === 'md';
  const iconClass = compact ? 'w-9 h-9 min-[400px]:w-10 min-[400px]:h-10 rounded-xl' : currentSize.icon;

  const content = (
    <div className={`inline-flex items-center ${compact ? 'gap-2 min-[400px]:gap-2.5' : 'gap-2.5'} select-none ${className}`}>
      {/* 4-Side Curved Clean Logo Icon (trimmed corner white background, curved edges) */}
      <div className={`relative overflow-hidden shrink-0 shadow-sm border border-slate-200/40 ${iconClass} transition-transform hover:scale-105 duration-200`}>
        <img
          src="/logo-icon.png"
          alt="Driver Hub"
          className="w-full h-full object-cover rounded-[inherit]"
          onError={(e) => {
            // Fallback inline stylized icon if image fails to load
            (e.target as HTMLElement).style.display = 'none';
          }}
        />
      </div>

      {/* Typography */}
      <div className="flex flex-col leading-none">
        <div className={`flex items-center tracking-tight font-extrabold font-display whitespace-nowrap ${compact ? 'text-[15px] min-[400px]:text-base' : ''}`}>
          <span className={variant === 'dark' ? 'text-white' : 'text-[#08233F]'}>
            DRIVER
          </span>
          <span className="text-amber-500 ml-1">
            HUB
          </span>
        </div>
        {showTagline && (
          <span className={`font-semibold tracking-wide mt-0.5 ${taglineVisibility} ${variant === 'dark' ? 'text-slate-300' : 'text-slate-500'} ${currentSize.tag}`}>
            Professional Recruitment Network
          </span>
        )}
      </div>
    </div>
  );

  if (clickable) {
    return (
      <Link to="/" aria-label="Driver Hub home" className="inline-block hover:opacity-95 transition-opacity">
        {content}
      </Link>
    );
  }

  return content;
};
