/**
 * Job search that understands how drivers actually type and speak:
 * "truck driver jobs in Bangalore", "lorry", "HMV", Kannada words such as
 * "ಬೆಂಗಳೂರಿನಲ್ಲಿ ಲಾರಿ ಡ್ರೈವರ್ ಕೆಲಸ", a PIN code or "salary 25000".
 */
import { ALL_INDIAN_STATES, POPULAR_INDIAN_LOCATIONS } from '../data/indiaLocations';

// ---------------------------------------------------------------------------
// Kannada words -> the English words used in job listings ('' = filler, dropped)
// A word matches when it starts with the given stem, so case endings such as
// ಬೆಂಗಳೂರಿನಲ್ಲಿ ("in Bengaluru") or ಚಾಲಕರು ("drivers") are understood.
// ---------------------------------------------------------------------------
const KANNADA_STEMS: Array<[string, string]> = ([
  // roles and vehicles
  ['ಚಾಲಕ', 'driver'], ['ಡ್ರೈವರ', 'driver'], ['ಡ್ರೈವಿಂಗ', 'driving'], ['ಟ್ರಕ', 'truck'], ['ಲಾರಿ', 'truck'],
  ['ಬಸ್', 'bus'], ['ಕ್ಯಾಬ', 'cab'], ['ಟ್ಯಾಕ್ಸ', 'taxi'], ['ಡೆಲಿವರ', 'delivery'], ['ಬೈಕ', 'bike'],
  ['ಟೆಂಪ', 'tempo'], ['ಟ್ರೇಲರ', 'trailer'], ['ಟ್ರೈಲರ', 'trailer'], ['ಕಂಟೇನರ', 'container'], ['ಟ್ಯಾಂಕರ', 'tanker'],
  ['ಟಿಪ್ಪರ', 'tipper'], ['ಆಂಬುಲೆನ್ಸ', 'ambulance'], ['ಜೆಸಿಬಿ', 'jcb'], ['ಕ್ರೇನ', 'crane'], ['ಫೋರ್ಕ', 'forklift'],
  ['ವ್ಯಾನ', 'van'], ['ಆಟೋ', 'auto'], ['ಆಟೊ', 'auto'], ['ಶಾಲಾ', 'school'], ['ಶಾಲೆ', 'school'], ['ಸ್ಕೂಲ', 'school'],
  ['ಪರ್ಸನಲ', 'personal'], ['ವೈಯಕ್ತಿಕ', 'personal'], ['ಖಾಸಗಿ', 'personal'], ['ಹೆವಿ', 'heavy'], ['ಭಾರೀ', 'heavy'],
  ['ಭಾರಿ', 'heavy'], ['ರಾತ್ರಿ', 'night'], ['ಕೊರಿಯರ', 'courier'], ['ಕಾರು', 'car'], ['ಕಾರ್', 'car'],
  ['ಎಚ್‌ಎಂವಿ', 'hmv'], ['ಹೆಚ್‌ಎಂವಿ', 'hmv'], ['ಎಲ್‌ಎಂವಿ', 'lmv'],
  // places
  ['ಬೆಂಗಳೂರ', 'bengaluru'], ['ಬ್ಯಾಂಗಲೋರ', 'bengaluru'], ['ಮೈಸೂರ', 'mysuru'], ['ಮಂಗಳೂರ', 'mangaluru'],
  ['ಹುಬ್ಬಳ್ಳ', 'hubballi'], ['ಧಾರವಾಡ', 'dharwad'], ['ಬೆಳಗಾವ', 'belagavi'], ['ಕಲಬುರಗ', 'kalaburagi'], ['ಗುಲ್ಬರ್ಗ', 'kalaburagi'],
  ['ತುಮಕೂರ', 'tumakuru'], ['ಕೋಲಾರ', 'kolar'], ['ಶಿವಮೊಗ್ಗ', 'shivamogga'], ['ದಾವಣಗೆರ', 'davanagere'], ['ಬಳ್ಳಾರ', 'ballari'],
  ['ಹಾಸನ', 'hassan'], ['ಮಂಡ್ಯ', 'mandya'], ['ಉಡುಪ', 'udupi'], ['ಚಿಕ್ಕಮಗಳೂರ', 'chikkamagaluru'],
  ['ಚಿಕ್ಕಬಳ್ಳಾಪುರ', 'chikkaballapur'], ['ಚಿತ್ರದುರ್ಗ', 'chitradurga'], ['ರಾಯಚೂರ', 'raichur'], ['ಬೀದರ', 'bidar'],
  ['ವಿಜಯಪುರ', 'vijayapura'], ['ಹೊಸಪೇಟ', 'hosapete'], ['ರಾಮನಗರ', 'ramanagara'], ['ಹೊಸೂರ', 'hosur'],
  ['ಚೆನ್ನೈ', 'chennai'], ['ಹೈದರಾಬಾದ', 'hyderabad'], ['ಮುಂಬೈ', 'mumbai'], ['ದೆಹಲ', 'delhi'], ['ಪುಣೆ', 'pune'],
  ['ಕರ್ನಾಟಕ', 'karnataka'], ['ತಮಿಳುನಾಡ', 'tamil nadu'], ['ಆಂಧ್ರ', 'andhra pradesh'], ['ತೆಲಂಗಾಣ', 'telangana'],
  ['ಕೇರಳ', 'kerala'], ['ಮಹಾರಾಷ್ಟ್ರ', 'maharashtra'], ['ಗೋವಾ', 'goa'],
  // numbers and salary words
  ['ಸಾವಿರ', 'thousand'], ['ಸಂಬಳ', 'salary'], ['ವೇತನ', 'salary'], ['ರೂಪಾಯ', 'rupees'], ['ಮೇಲ', 'above'],
  // filler: "job", "want", "find", "show", "near", "please" ...
  ['ಕೆಲಸ', ''], ['ಉದ್ಯೋಗ', ''], ['ಹುದ್ದೆ', ''], ['ಬೇಕ', ''], ['ನನಗ', ''], ['ನನ್ನ', ''], ['ಹುಡುಕ', ''],
  ['ತೋರಿಸ', ''], ['ಹತ್ತಿರ', ''], ['ಇರುವ', ''], ['ಇದೆ', ''], ['ಇವೆ', ''], ['ಯಾವ', ''], ['ದಯವಿಟ್ಟು', ''], ['ಗೆ', '']
] as Array<[string, string]>).sort((a, b) => b[0].length - a[0].length);

const KANNADA_LETTER = /[ಀ-೿]/;

/** Kannada words become their English job-listing words; unknown Kannada words are dropped. */
export function translateKannadaWords(text: string): string {
  if (!KANNADA_LETTER.test(text)) return text;
  return text
    .split(/\s+/)
    .map(word => {
      if (!KANNADA_LETTER.test(word)) return word;
      const clean = word.replace(/[.,!?।"'()]/g, '');
      const hit = KANNADA_STEMS.find(([stem]) => clean.startsWith(stem));
      return hit ? hit[1] : '';
    })
    .filter(Boolean)
    .join(' ');
}

// ---------------------------------------------------------------------------
// Keyword matching
// ---------------------------------------------------------------------------
const STOPWORDS = new Set([
  'job', 'jobs', 'vacancy', 'vacancies', 'opening', 'openings', 'hiring', 'work', 'works', 'naukri', 'kelasa',
  'want', 'wanted', 'need', 'needed', 'required', 'require', 'looking', 'search', 'find', 'show', 'get', 'give',
  'i', 'me', 'my', 'a', 'an', 'the', 'for', 'in', 'at', 'near', 'nearby', 'around', 'from', 'to', 'of', 'on',
  'with', 'and', 'or', 'any', 'all', 'some', 'please', 'available', 'new', 'latest', 'today', 'now', 'is', 'are',
  'salary', 'pay', 'rupees', 'rs', 'thousand', 'above', 'more', 'than', 'minimum', 'per', 'month', 'monthly',
  // "delivery boy", "driver staff": the role word carries the meaning
  'boy', 'boys', 'man', 'men', 'person', 'staff', 'partner'
]);

/** Words that mean the same thing in driver job listings. */
const SYNONYMS: Record<string, string[]> = {
  truck: ['truck', 'lorry', 'hmv', 'trailer', 'tipper', 'container', 'tanker'],
  lorry: ['lorry', 'truck', 'hmv'],
  heavy: ['heavy', 'hmv'],
  hmv: ['hmv', 'heavy'],
  lmv: ['lmv', 'light motor'],
  light: ['light', 'lmv'],
  car: ['car', 'lmv', 'cab', 'sedan', 'suv', 'personal', 'chauffeur'],
  cab: ['cab', 'taxi', 'car'],
  taxi: ['taxi', 'cab'],
  personal: ['personal', 'chauffeur', 'private', 'family'],
  private: ['private', 'personal'],
  chauffeur: ['chauffeur', 'personal'],
  delivery: ['delivery', 'courier', 'mcwg', 'bike'],
  courier: ['courier', 'delivery'],
  bike: ['bike', 'two wheeler', 'two-wheeler', 'mcwg', 'delivery'],
  tempo: ['tempo', 'mini truck', 'pickup', 'lcv'],
  trailer: ['trailer', 'container', 'hmv'],
  container: ['container', 'trailer'],
  driving: ['driving', 'driver'],
  drivers: ['driver'],
  bengaluru: ['bengaluru', 'bangalore'],
  bangalore: ['bangalore', 'bengaluru'],
  mysuru: ['mysuru', 'mysore'],
  mysore: ['mysore', 'mysuru'],
  mangaluru: ['mangaluru', 'mangalore'],
  mangalore: ['mangalore', 'mangaluru'],
  hubballi: ['hubballi', 'hubli'],
  hubli: ['hubli', 'hubballi'],
  belagavi: ['belagavi', 'belgaum'],
  belgaum: ['belgaum', 'belagavi'],
  kalaburagi: ['kalaburagi', 'gulbarga'],
  tumakuru: ['tumakuru', 'tumkur'],
  shivamogga: ['shivamogga', 'shimoga'],
  shimoga: ['shimoga', 'shivamogga']
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordCache = new Map<string, RegExp>();
/** Whole word (or its plural): "car" matches "car" and "cars", not "cargo". */
function containsWord(haystack: string, word: string): boolean {
  let pattern = wordCache.get(word);
  if (!pattern) {
    pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(word)}(e?s)?(?=[^a-z0-9]|$)`);
    wordCache.set(word, pattern);
  }
  return pattern.test(haystack);
}

function alternativesFor(token: string): string[] {
  if (SYNONYMS[token]) return SYNONYMS[token];
  if (token.length > 3 && token.endsWith('s')) {
    const singular = token.slice(0, -1);
    return SYNONYMS[singular] || [singular];
  }
  return [token];
}

/** The meaningful words of a search (English, after Kannada is translated). */
export function searchTokens(query: string): string[] {
  return translateKannadaWords(query)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(token => token.length > 1 && !STOPWORDS.has(token) && !/^\d+$/.test(token));
}

export interface SearchableJob {
  title?: string;
  companyName?: string;
  description?: string;
  category?: string;
  city?: string;
  district?: string;
  state?: string;
  location?: string;
  vehicleType?: string;
  requiredSkills?: string[];
  employmentType?: string;
  workingHours?: string;
  routeType?: string;
}

function jobText(job: SearchableJob): string {
  return [
    job.title, job.companyName, job.description, job.category, job.city, job.district, job.state, job.location,
    job.vehicleType, (job.requiredSkills || []).join(' '), job.employmentType, job.workingHours, job.routeType
  ].filter(Boolean).join(' | ').toLowerCase();
}

/**
 * True when the job fits the search: the whole phrase appears, or every
 * meaningful word (or a word meaning the same) appears somewhere in the job.
 */
export function jobMatchesQuery(job: SearchableJob, query: string): boolean {
  const phrase = query.trim().toLowerCase();
  if (!phrase) return true;
  const text = jobText(job);
  if (text.includes(phrase)) return true;
  const tokens = searchTokens(query);
  if (!tokens.length) return true;
  return tokens.every(token => alternativesFor(token).some(word => containsWord(text, word)));
}

// ---------------------------------------------------------------------------
// Spoken searches: "truck driver jobs in Bangalore salary above 25000"
// ---------------------------------------------------------------------------
interface Place { name: string; city: string; state: string }

const PLACE_ALIASES: Array<[string, string, string]> = [
  ['bangalore', 'Bengaluru', 'Karnataka'], ['banglore', 'Bengaluru', 'Karnataka'], ['bengaluru', 'Bengaluru', 'Karnataka'],
  ['mysore', 'Mysuru', 'Karnataka'], ['mangalore', 'Mangaluru', 'Karnataka'], ['hubli', 'Hubballi-Dharwad', 'Karnataka'],
  ['hubballi', 'Hubballi-Dharwad', 'Karnataka'], ['dharwad', 'Hubballi-Dharwad', 'Karnataka'], ['belgaum', 'Belagavi', 'Karnataka'],
  ['gulbarga', 'Kalaburagi', 'Karnataka'], ['tumkur', 'Tumakuru', 'Karnataka'], ['shivamogga', 'Shimoga', 'Karnataka'],
  ['davangere', 'Davanagere', 'Karnataka'], ['bellary', 'Ballari', 'Karnataka'], ['hospet', 'Hosapete', 'Karnataka'],
  ['bijapur', 'Vijayapura', 'Karnataka'], ['vijayapura', 'Vijayapura', 'Karnataka'], ['mandya', 'Mandya', 'Karnataka'],
  ['chitradurga', 'Chitradurga', 'Karnataka'], ['ramanagara', 'Ramanagara', 'Karnataka'], ['chikmagalur', 'Chikkamagaluru', 'Karnataka'],
  ['chikkamagaluru', 'Chikkamagaluru', 'Karnataka'],
  ['bombay', 'Mumbai', 'Maharashtra'], ['madras', 'Chennai', 'Tamil Nadu'], ['calcutta', 'Kolkata', 'West Bengal'],
  ['new delhi', 'Delhi NCR', 'Delhi NCR'], ['delhi', 'Delhi NCR', 'Delhi NCR'], ['gurgaon', 'Gurugram', 'Haryana'],
  ['cochin', 'Kochi', 'Kerala'], ['trivandrum', 'Thiruvananthapuram', 'Kerala'], ['vizag', 'Visakhapatnam', 'Andhra Pradesh'],
  ['pondicherry', 'Puducherry', 'Puducherry']
];

let placeIndex: Place[] | null = null;
function places(): Place[] {
  if (placeIndex) return placeIndex;
  const list: Place[] = [];
  const add = (name: string, city: string, state: string) => {
    const key = name.trim().toLowerCase();
    if (key.length > 2) list.push({ name: key, city, state });
  };
  for (const [name, city, state] of PLACE_ALIASES) add(name, city, state);
  for (const entry of ALL_INDIAN_STATES) {
    for (const city of entry.majorCities) {
      add(city, city, entry.state);
      if (city.includes('-')) city.split('-').forEach(part => add(part, city, entry.state));
    }
  }
  for (const entry of POPULAR_INDIAN_LOCATIONS) add(entry.city, entry.city, entry.state);
  for (const entry of ALL_INDIAN_STATES) add(entry.state, '', entry.state);
  placeIndex = list.sort((a, b) => b.name.length - a.name.length);
  return placeIndex;
}

export interface SpokenJobSearch {
  /** What to put in the keyword box ("truck driver"). */
  keyword: string;
  city?: string;
  state?: string;
  pincode?: string;
  minSalary?: number;
}

const SALARY_WORDS = /\b(salary|pay|rupees|rs|thousand|above)\b|₹/;

/** Split a spoken (or typed) sentence into keyword, place, PIN and minimum salary. */
export function parseSpokenJobSearch(spoken: string): SpokenJobSearch {
  let text = ` ${translateKannadaWords(spoken).toLowerCase().replace(/[^a-z0-9₹,\s-]/g, ' ').replace(/\s+/g, ' ')} `;
  const result: SpokenJobSearch = { keyword: '' };

  const pin = text.match(/\s([1-9]\d{2}\s?\d{3})\s/);
  if (pin) {
    result.pincode = pin[1].replace(/\s/g, '');
    text = text.replace(pin[0], ' ');
  }

  if (SALARY_WORDS.test(text)) {
    const amount = text.match(/(\d{1,3}(?:,\d{3})+|\d+)\s*(thousand|k)?\b/);
    if (amount) {
      let value = Number(amount[1].replace(/,/g, ''));
      if (amount[2]) value *= 1000;
      if (value >= 3000 && value <= 300000) {
        result.minSalary = value;
        text = text.replace(amount[0], ' ');
      }
    }
  }

  for (const place of places()) {
    // "in", "near" etc. left behind are filler words and dropped below.
    const pattern = new RegExp(`\\s${escapeRegExp(place.name)}\\s`);
    if (pattern.test(text)) {
      if (place.city) result.city = place.city;
      result.state = place.state;
      text = text.replace(pattern, ' ');
      break;
    }
  }

  result.keyword = text
    .split(/[^a-z0-9-]+/)
    .filter(word => word.length > 1 && !STOPWORDS.has(word) && !/^\d+$/.test(word))
    .join(' ')
    .trim();
  return result;
}
