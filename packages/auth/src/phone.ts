/**
 * Phone numbers in E.164 for China mainland (`+86`) and North America NANP (`+1`).
 *
 * - China mainland mobile: 11 digits `1[3-9]\d{9}` (accepted bare, or with `+86`, `86`, `0086`).
 * - North America NANP (US / Canada): 10 digits `[2-9]\d{2}[2-9]\d{6}` excluding `N11`
 *   service codes (accepted bare 10-digit, parenthesized `(415) 555-2671`, `1-415-555-2671`,
 *   `1 (415) 555-2671`, or `+1...`).
 * - Note: an unprefixed 11-digit `1[3-9]\d{9}` without `+1` or US `(NPA)` / `1-NPA-...`
 *   punctuation is unambiguously treated as a China mainland mobile number so `131...`
 *   China Unicom numbers never collide with `1 + 312...` Chicago numbers.
 */

const CN_MOBILE = /^1[3-9]\d{9}$/;
const NANP_NATIONAL = /^(?!\d11)[2-9]\d{2}(?!\d11)[2-9]\d{2}\d{4}$/;
const EXPLICIT_US_11 =
  /^(?:1[\s.-]*\(\d{3}\)[\s.-]*\d{3}[\s.-]*\d{4}|1-\d{3}-\d{3}-\d{4}|1\s+\d{3}\s+\d{3}\s+\d{4})$/;

export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (!/^\+?[\d\s().-]+$/.test(trimmed)) return null;

  const compact = trimmed.replace(/[\s().-]/g, "");

  if (compact.startsWith("+1")) {
    const nanp = compact.slice(2);
    return NANP_NATIONAL.test(nanp) ? `+1${nanp}` : null;
  }

  if (compact.startsWith("+86") || compact.startsWith("0086")) {
    const prefixLen = compact.startsWith("+86") ? 3 : 4;
    const cn = compact.slice(prefixLen);
    return CN_MOBILE.test(cn) ? `+86${cn}` : null;
  }

  if (compact.startsWith("+")) return null;

  if (compact.length === 13 && compact.startsWith("86")) {
    const cn = compact.slice(2);
    return CN_MOBILE.test(cn) ? `+86${cn}` : null;
  }

  if (compact.length === 10) {
    return NANP_NATIONAL.test(compact) ? `+1${compact}` : null;
  }

  if (compact.length === 11) {
    if (EXPLICIT_US_11.test(trimmed)) {
      const nanp = compact.slice(1);
      return NANP_NATIONAL.test(nanp) ? `+1${nanp}` : null;
    }
    return CN_MOBILE.test(compact) ? `+86${compact}` : null;
  }

  return null;
}
