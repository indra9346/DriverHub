import React, { useEffect, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { useLanguage } from '../../services/i18n';
import { isVoiceInputSupported, useVoiceInput, VOICE_ERROR_TEXT } from '../../lib/speech';

interface VoiceInputButtonProps {
  /** Called once with the finished sentence. */
  onText: (text: string) => void;
  /** Accessible name, e.g. "Speak to search jobs". */
  label?: string;
  /** 'ghost' sits inside an input; 'solid' is a stand-alone round button. */
  variant?: 'ghost' | 'solid';
  /** Where the "Listening…" bubble opens. */
  bubble?: 'below' | 'above';
  /** Bubble edge that lines up with the button. */
  align?: 'right' | 'left';
  /** Example shown while listening (defaults to a job search example). */
  hint?: string;
  className?: string;
}

/**
 * Microphone button for voice typing in English (en-IN) or Kannada (kn-IN),
 * following the site language. Renders nothing where the browser cannot do it.
 */
export const VoiceInputButton: React.FC<VoiceInputButtonProps> = ({
  onText,
  label,
  variant = 'ghost',
  bubble = 'below',
  align = 'right',
  hint,
  className = ''
}) => {
  const { lang, t } = useLanguage();
  const [supported] = useState(isVoiceInputSupported);
  const { listening, interim, error, start, stop, clearError } = useVoiceInput(lang, onText);

  // Problems disappear on their own after a few seconds.
  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(clearError, 5000);
    return () => window.clearTimeout(timer);
  }, [error, clearError]);

  if (!supported) return null;

  const name = listening ? t('Stop listening') : (label || t('Speak instead of typing'));
  const base = variant === 'solid'
    ? 'w-11 h-11 rounded-full shadow-md'
    : 'w-10 h-10 rounded-xl';
  const colours = listening
    ? 'bg-rose-600 text-white ring-4 ring-rose-200 animate-pulse'
    : variant === 'solid'
      ? 'bg-amber-400 text-[#08233F] hover:bg-amber-300'
      : 'text-slate-500 hover:text-[#08233F] hover:bg-amber-50';

  return (
    <span className={`relative inline-flex shrink-0 ${className}`}>
      <button
        type="button"
        onClick={() => (listening ? stop() : start())}
        aria-label={name}
        aria-pressed={listening}
        title={name}
        className={`inline-flex items-center justify-center transition-colors cursor-pointer ${base} ${colours}`}
      >
        {listening ? <Square className="w-3.5 h-3.5 fill-current" /> : <Mic className={variant === 'solid' ? 'w-5 h-5' : 'w-4 h-4'} />}
      </button>
      {(listening || error) && (
        <span
          role="status"
          aria-live="polite"
          className={`absolute z-[70] w-60 max-w-[calc(100vw-2rem)] rounded-xl px-3 py-2 text-[11px] leading-snug shadow-xl text-left ${
            bubble === 'above' ? 'bottom-full mb-2' : 'top-full mt-2'
          } ${align === 'right' ? 'right-0' : 'left-0'} ${
            error && !listening ? 'bg-rose-50 text-rose-800 border border-rose-200' : 'bg-[#08233F] text-white'
          }`}
        >
          {listening ? (
            <>
              <span className="flex items-center gap-1.5 font-bold text-amber-300">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                {lang === 'kn' ? 'ಕೇಳುತ್ತಿದೆ… ಈಗ ಮಾತನಾಡಿ' : 'Listening… speak now'}
              </span>
              <span className="block mt-1 text-slate-200 break-words">
                {interim || hint || (lang === 'kn' ? 'ಉದಾ: "ಬೆಂಗಳೂರಿನಲ್ಲಿ ಟ್ರಕ್ ಡ್ರೈವರ್ ಕೆಲಸ"' : 'e.g. "Truck driver jobs in Bengaluru"')}
              </span>
            </>
          ) : error ? (
            VOICE_ERROR_TEXT[error][lang]
          ) : null}
        </span>
      )}
    </span>
  );
};
