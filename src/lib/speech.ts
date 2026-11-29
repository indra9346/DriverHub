/**
 * Voice typing with the browser's built-in speech recognition (Chrome, Edge,
 * Android Chrome, Safari). Nothing is recorded or stored by DriverHub: the
 * browser turns speech into text. Browsers without it (e.g. Firefox, some
 * in-app browsers) get no mic button at all.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

interface RecognitionAlternative { transcript: string }
interface RecognitionResult { isFinal: boolean; length: number; [index: number]: RecognitionAlternative }
interface RecognitionEvent { resultIndex: number; results: { length: number; [index: number]: RecognitionResult } }
interface RecognitionErrorEvent { error: string }
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}
type RecognitionConstructor = new () => Recognition;

function getRecognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function isVoiceInputSupported(): boolean {
  return Boolean(getRecognitionConstructor()) && (typeof window === 'undefined' || window.isSecureContext !== false);
}

/** Add dictated words to what is already typed, with one space between. */
export function appendSpokenText(current: string, spoken: string): string {
  const addition = spoken.trim();
  if (!addition) return current;
  const before = current.replace(/\s+$/, '');
  if (!before) return addition.charAt(0).toUpperCase() + addition.slice(1);
  return `${before} ${addition}`;
}

export type VoiceInputError = 'not-allowed' | 'no-speech' | 'no-microphone' | 'network' | 'language' | 'failed';

/** Short, plain messages for each problem (English / Kannada). */
export const VOICE_ERROR_TEXT: Record<VoiceInputError, { en: string; kn: string }> = {
  'not-allowed': {
    en: 'Allow the microphone for this website, then tap the mic again.',
    kn: 'ಈ ವೆಬ್‌ಸೈಟ್‌ಗೆ ಮೈಕ್ರೊಫೋನ್ ಅನುಮತಿ ನೀಡಿ, ನಂತರ ಮತ್ತೆ ಮೈಕ್ ಒತ್ತಿ.'
  },
  'no-speech': {
    en: 'We did not hear anything. Tap the mic and speak again.',
    kn: 'ಏನೂ ಕೇಳಿಸಲಿಲ್ಲ. ಮೈಕ್ ಒತ್ತಿ ಮತ್ತೆ ಮಾತನಾಡಿ.'
  },
  'no-microphone': {
    en: 'No microphone was found on this device.',
    kn: 'ಈ ಸಾಧನದಲ್ಲಿ ಮೈಕ್ರೊಫೋನ್ ಕಂಡುಬಂದಿಲ್ಲ.'
  },
  network: {
    en: 'Voice typing needs an internet connection. Please try again.',
    kn: 'ಧ್ವನಿ ಟೈಪಿಂಗ್‌ಗೆ ಇಂಟರ್ನೆಟ್ ಸಂಪರ್ಕ ಬೇಕು. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.'
  },
  language: {
    en: 'Kannada voice typing is not available in this browser. Switch to English or type instead.',
    kn: 'ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಕನ್ನಡ ಧ್ವನಿ ಟೈಪಿಂಗ್ ಲಭ್ಯವಿಲ್ಲ. English ಆಯ್ಕೆ ಮಾಡಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.'
  },
  failed: {
    en: 'Voice typing could not start. Please type instead.',
    kn: 'ಧ್ವನಿ ಟೈಪಿಂಗ್ ಪ್ರಾರಂಭವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಟೈಪ್ ಮಾಡಿ.'
  }
};

function toVoiceError(code: string): VoiceInputError | null {
  switch (code) {
    case 'aborted': return null;
    case 'not-allowed':
    case 'service-not-allowed': return 'not-allowed';
    case 'no-speech': return 'no-speech';
    case 'audio-capture': return 'no-microphone';
    case 'network': return 'network';
    case 'language-not-supported': return 'language';
    default: return 'failed';
  }
}

/**
 * Listen once and hand the finished sentence to `onFinal`. Words appear in
 * `interim` while the person is still speaking.
 */
export function useVoiceInput(language: 'en' | 'kn', onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<VoiceInputError | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  const stop = useCallback(() => {
    recognitionRef.current?.stop();
  }, []);

  const start = useCallback(() => {
    const Recognition = getRecognitionConstructor();
    if (!Recognition) {
      setError('failed');
      return;
    }
    recognitionRef.current?.abort();
    const recognition = new Recognition();
    recognition.lang = language === 'kn' ? 'kn-IN' : 'en-IN';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      let finalText = '';
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result[0]?.transcript || '';
        if (result.isFinal) finalText += transcript;
        else interimText += transcript;
      }
      setInterim(interimText.trim());
      if (finalText.trim()) onFinalRef.current(finalText.trim());
    };
    recognition.onerror = (event) => {
      const mapped = toVoiceError(event.error);
      if (mapped) setError(mapped);
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      setListening(false);
      setInterim('');
    };
    try {
      recognition.start();
      recognitionRef.current = recognition;
      setError(null);
      setInterim('');
      setListening(true);
    } catch {
      setError('failed');
      setListening(false);
    }
  }, [language]);

  // Stop listening when the component goes away or the language changes.
  useEffect(() => () => recognitionRef.current?.abort(), [language]);

  return { listening, interim, error, start, stop, clearError: () => setError(null) };
}
