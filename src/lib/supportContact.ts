/** DriverHub's public support line, for tel: links and on-screen display. */
export const SUPPORT_PHONE = '+917411032056';
export const SUPPORT_PHONE_DISPLAY = '+91 74110 32056';

/** WhatsApp chat with the same support number (digits only, as wa.me expects). */
export const SUPPORT_WHATSAPP_NUMBER = '917411032056';
const DEFAULT_WHATSAPP_MESSAGE = 'Hello DriverHub, I need help.';

/** A wa.me link that opens WhatsApp (app or web) with a ready message. */
export function supportWhatsAppUrl(message: string = DEFAULT_WHATSAPP_MESSAGE): string {
  return `https://wa.me/${SUPPORT_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}

/**
 * Support mailbox. driverhub.in has no mail server (no MX record), so mail to
 * an @driverhub.in address would bounce; the office's working inbox is used.
 */
export const SUPPORT_EMAIL = 'support@jobhunterr.com';

/** The office (3rd floor, confirmed by the team; jobhunterr.com/contact says 2nd). */
export const OFFICE_ADDRESS =
  '51, 3rd Floor, 1st A Cross Chord Road, WOC, above Nammura Upachara Hotel, 3rd Stage 4th Block, Basaveshwar Nagar, Bengaluru, Karnataka 560079';

/** Parts of the same address for structured data (schema.org PostalAddress). */
export const OFFICE_ADDRESS_PARTS = {
  streetAddress: '51, 3rd Floor, 1st A Cross Chord Road, WOC, above Nammura Upachara Hotel, 3rd Stage 4th Block, Basaveshwar Nagar',
  addressLocality: 'Bengaluru',
  addressRegion: 'Karnataka',
  postalCode: '560079',
  addressCountry: 'IN',
} as const;

/** The office's Google Maps place (JOBHUNTERR.COM, Basaveshwar Nagar). */
export const OFFICE_MAP_URL = 'https://maps.google.com/?cid=8890545992080717631';
export const OFFICE_MAP_EMBED_URL =
  'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3887.624302626601!2d77.53707227454694!3d12.995864714346927!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x3bae3d43276e1219%3A0x7b619079c53e773f!2sJOBHUNTERR.COM!5e0!3m2!1sen!2sin!4v1762860054722!5m2!1sen!2sin';

/** Support desk hours. */
export const SUPPORT_HOURS_EN = 'Monday - Saturday, 9:00 AM - 7:00 PM IST';
export const SUPPORT_HOURS_KN = 'ಸೋಮವಾರ - ಶನಿವಾರ, ಬೆಳಿಗ್ಗೆ 9:00 - ಸಂಜೆ 7:00 IST';
