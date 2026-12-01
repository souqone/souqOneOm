/**
 * Pure Arabic & Latin text normalizer for content moderation (D-B31 / D-B32).
 *
 * Exact normalization steps (applied in order):
 * 1. Lowercase
 * 2. Strip Arabic tashkeel (U+064B–U+065F, U+0670)
 * 3. Strip tatweel (U+0640) and zero-width / bidi invisible chars
 * 4. Unify Arabic letters: أ إ آ ٱ => ا, ى => ي, ة => ه, ؤ => و, ئ => ي
 * 5. Convert Eastern Arabic / Extended Arabic-Indic digits => Latin digits
 * 6. Map leetspeak substitutions: 0=>o, 1=>i, 3=>e, @=>a, $=>s
 * 7. Collapse any character repeated more than twice (3+) to ONE occurrence
 */

const TASHKEEL_RE = /[\u064B-\u065F\u0670]/g;
const TATWEEL_AND_ZERO_WIDTH_RE = /[\u0640\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;
const ALEF_RE = /[أإآٱ]/g;
const EASTERN_DIGITS_MAP: Readonly<Record<string, string>> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};
const EASTERN_DIGITS_RE = /[٠-٩۰-۹]/g;
const LEET_MAP: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '@': 'a',
  $: 's',
};
const LEET_RE = /[013@$]/g;
const REPEAT_MORE_THAN_TWICE_RE = /(.)\1{2,}/gu;

export function normalizeArabicText(input: string): string {
  if (!input || typeof input !== 'string') {
    return '';
  }

  return input
    .toLowerCase()
    .replace(TASHKEEL_RE, '')
    .replace(TATWEEL_AND_ZERO_WIDTH_RE, '')
    .replace(ALEF_RE, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(EASTERN_DIGITS_RE, (ch) => EASTERN_DIGITS_MAP[ch] ?? ch)
    .replace(LEET_RE, (ch) => LEET_MAP[ch] ?? ch)
    .replace(REPEAT_MORE_THAN_TWICE_RE, '$1')
    .trim();
}
