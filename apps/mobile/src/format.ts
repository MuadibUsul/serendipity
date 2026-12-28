// Formatting for display. Amounts are integers in minor units (CONTRIBUTING.md).

const SYMBOLS: Readonly<Record<string, string>> = { USD: "$", CAD: "CA$", CNY: "¥" };

export type PhoneRegion = "NA" | "CN";

export function formatMoney(amountMinor: number, currency: string): string {
  const major = (amountMinor / 100).toFixed(2);
  const symbol = SYMBOLS[currency];
  return symbol === undefined ? `${major} ${currency}` : `${symbol}${major}`;
}

/**
 * Normalizes a dialed phone input for North America NANP (`+1`, default:
 * formatting 10-digit `[2-9]xx[2-9]xxxxxx` or `1` + 10 digits into `+1...`)
 * or mainland China (`+86`, keeping bare 11-digit `1xxxxxxxxxx` or explicit `+86...`).
 */
export function normalizeDialedPhone(rawInput: string, region: PhoneRegion = "NA"): string {
  const compact = rawInput.trim().replace(/[\s()-]/g, "");
  if (compact === "") return "";
  if (compact.startsWith("+")) return compact;
  if (region === "NA") {
    const nanp11 = /^1([2-9]\d{2}[2-9]\d{6})$/.exec(compact);
    if (nanp11?.[1] !== undefined) return `+1${nanp11[1]}`;
    if (/^[2-9]\d{2}[2-9]\d{6}$/.test(compact)) return `+1${compact}`;
    return `+1${compact}`;
  }
  const cnPrefixed = /^(?:0086|86)(1[3-9]\d{9})$/.exec(compact);
  if (cnPrefixed?.[1] !== undefined) return cnPrefixed[1];
  return compact;
}

/**
 * Masks a North American (`+14155552671` / `4155552671`) or mainland China
 * (`13800000000` / `+8613800000000`) number: enough to recognize, not to read out.
 */
export function maskPhone(phone: string): string {
  const compact = phone.trim().replace(/[\s()-]/g, "");
  const e164Na = /^\+1(\d{10})$/.exec(compact);
  if (e164Na?.[1] !== undefined) {
    const n = e164Na[1];
    return `+1 (${n.slice(0, 3)}) ***-${n.slice(6)}`;
  }
  if (/^\d{10}$/.test(compact)) {
    return `(${compact.slice(0, 3)}) ***-${compact.slice(6)}`;
  }
  const e164Cn = /^\+86(1\d{10})$/.exec(compact);
  if (e164Cn?.[1] !== undefined) {
    const n = e164Cn[1];
    return `+86 ${n.slice(0, 3)}****${n.slice(7)}`;
  }
  if (/^\d{11}$/.test(compact)) {
    return `${compact.slice(0, 3)}****${compact.slice(7)}`;
  }
  return phone;
}

/** A UTC instant shown as local date and time in `timeZone`, in American English. */
export function formatDateTime(isoUtc: string, timeZone: string): string {
  const { day, time } = dateParts(isoUtc, timeZone);
  return `${day} · ${time}`;
}

/** The local day ("Sat, Nov 21") and time ("3:00 PM") of a UTC instant in `timeZone`. */
export function dateParts(isoUtc: string, timeZone: string): { day: string; time: string } {
  const at = new Date(isoUtc);
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(at);
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(at);
  return { day, time };
}

/** Local minute-of-day (`0..1439`) in `timeZone`, or `null` if invalid. */
export function localMinuteOfDay(isoUtc: string, timeZone: string): number | null {
  const ms = Date.parse(isoUtc);
  if (!Number.isFinite(ms)) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  const minute = Number(parts.find((p) => p.type === "minute")?.value);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return (hour % 24) * 60 + minute;
}

/**
 * Verifies whether a date slot falls strictly within the 10:00–21:30 Safe-Time Law
 * (`start >= 600` [10:00], `start <= 1200` [20:00], and `end <= 1290` [21:30]).
 */
export function isWithinSafeDateHours(
  startsAtIso: string,
  endsAtIso: string | null | undefined,
  timeZone: string,
): boolean {
  const startMin = localMinuteOfDay(startsAtIso, timeZone);
  if (startMin === null || startMin < 600 || startMin > 1200) return false;
  if (endsAtIso === undefined || endsAtIso === null || endsAtIso.trim() === "") {
    return startMin + 60 <= 1290;
  }
  const endMin = localMinuteOfDay(endsAtIso, timeZone);
  if (endMin === null) return false;
  return endMin > startMin && endMin <= 1290;
}

/** Formats a local time window such as "3:00 PM – 4:00 PM · 60 min". */
export function formatTimeRangeSummary(
  startsAtIso: string,
  endsAtIso: string | null | undefined,
  timeZone: string,
): string | null {
  if (endsAtIso === undefined || endsAtIso === null || endsAtIso.trim() === "") return null;
  const startMs = Date.parse(startsAtIso);
  const endMs = Date.parse(endsAtIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  const startTime = dateParts(startsAtIso, timeZone).time;
  const endTime = dateParts(endsAtIso, timeZone).time;
  const durationMinutes = Math.round((endMs - startMs) / 60_000);
  return `${startTime} – ${endTime} · ${String(durationMinutes)} min`;
}

/** The local calendar date (YYYY-MM-DD) of an instant in `timeZone`. */
function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/** Whole calendar days from `now` to the instant, both in `timeZone`; negative once past. */
export function daysUntil(isoUtc: string, timeZone: string, now: Date): number {
  const DAY = 24 * 60 * 60 * 1000;
  const from = Date.parse(`${localDate(now, timeZone)}T00:00:00Z`);
  const to = Date.parse(`${localDate(new Date(isoUtc), timeZone)}T00:00:00Z`);
  return Math.round((to - from) / DAY);
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** A calendar date ("2026-11-08") in concise English, without the year: "Nov 8". */
export function formatDay(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (match === null) return isoDate;
  const monthIdx = Number(match[2]) - 1;
  const month = SHORT_MONTHS[monthIdx];
  if (month === undefined) return isoDate;
  return `${month} ${String(Number(match[3]))}`;
}

/**
 * Formats remaining time until `targetIsoUtc` relative to `now` in concise English.
 */
export function formatRemainingTime(targetIsoUtc: string, now: Date): string | null {
  const targetMs = Date.parse(targetIsoUtc);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - now.getTime();
  if (diffMs <= 0) return "Closed";
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) return "Under 1m left";
  if (totalMinutes < 60) return `${String(totalMinutes)}m left`;
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    return remMinutes > 0
      ? `${String(totalHours)}h ${String(remMinutes)}m left`
      : `${String(totalHours)}h left`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${String(days)}d ${String(remHours)}h left` : `${String(days)}d left`;
}

/** Computes the 72-hour post-date private feedback deadline ISO timestamp from `endsAtIso`. */
export function feedbackDeadlineIso(endsAtIso: string): string | null {
  const ms = Date.parse(endsAtIso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + 72 * 60 * 60 * 1000).toISOString();
}
