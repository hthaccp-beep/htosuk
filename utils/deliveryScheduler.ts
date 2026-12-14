/**
 * Delivery Scheduler & Cutoff Clock Engine (Issue 9)
 *
 * Implements:
 * - Accurate supplier-specific and branch-specific delivery rules and cutoff times.
 * - Timezone-aware calculation for London ('Europe/London', accounting for GMT and BST).
 * - Lead time calculation, Sunday exclusions, and UK Bank Holiday blackout calendars.
 * - Live countdown calculations, cutoff status warnings (Approaching, Urgent, Passed).
 * - Validation of requested delivery dates to prevent placing orders for invalid or missed dates.
 */

import type { DeliverySlot, DeliverySlotRule, DeliverySlotSettings, Supplier } from '../types.ts';

export const UK_BANK_HOLIDAYS = new Set([
  // 2025
  '2025-01-01',
  '2025-04-18',
  '2025-04-21',
  '2025-05-05',
  '2025-05-26',
  '2025-08-25',
  '2025-12-25',
  '2025-12-26',
  // 2026
  '2026-01-01',
  '2026-04-03',
  '2026-04-06',
  '2026-05-04',
  '2026-05-25',
  '2026-08-31',
  '2026-12-25',
  '2026-12-28',
  // 2027
  '2027-01-01',
  '2027-03-26',
  '2027-03-29',
  '2027-05-03',
  '2027-05-31',
  '2027-08-30',
  '2027-12-27',
  '2027-12-28',
]);

export interface ParsedSupplierSchedule {
  cutoffHour: number; // 0-23 (22 for 10pm, 17 for 5pm, 23 for 23:59)
  cutoffMinute: number; // 0-59
  leadDays: number; // 1 for next-day, 2 for 2-day lead
  allowedDeliveryDays: number[]; // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
  description: string;
}

export interface LondonDateTime {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: number; // 0=Sun, 1=Mon..6=Sat
  dateStr: string; // YYYY-MM-DD
  timeStr: string; // HH:mm
}

/**
 * Returns current date and time components strictly in 'Europe/London' timezone (handling GMT and BST).
 */
export function getLondonDateTime(baseDate: Date = new Date()): LondonDateTime {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    weekday: 'short',
  });

  const parts = formatter.formatToParts(baseDate);
  const findPart = (type: string) => parts.find((p) => p.type === type)?.value || '0';

  const year = parseInt(findPart('year'), 10);
  const month = parseInt(findPart('month'), 10);
  const day = parseInt(findPart('day'), 10);
  const hour = parseInt(findPart('hour'), 10);
  const minute = parseInt(findPart('minute'), 10);
  const second = parseInt(findPart('second'), 10);

  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

  // Accurate day of week for the London date
  const londonDateObj = new Date(Date.UTC(year, month - 1, day));
  const dayOfWeek = londonDateObj.getUTCDay();

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dayOfWeek,
    dateStr,
    timeStr,
  };
}

/**
 * Parses delivery schedule specifications for a supplier and optional branch.
 */
export function resolveSupplierSchedule(
  supplier?: Supplier | null,
  branchId?: string
): ParsedSupplierSchedule {
  if (!supplier) {
    return {
      cutoffHour: 22,
      cutoffMinute: 0,
      leadDays: 1,
      allowedDeliveryDays: [1, 2, 3, 4, 5, 6], // Mon-Sat
      description: 'Standard Order Cutoff: 10:00 PM',
    };
  }

  // Branch-specific override or default
  const scheduleText =
    (branchId && supplier.deliverySchedules?.[branchId]) ||
    supplier.deliverySchedules?.['default'] ||
    '';

  const textLower = scheduleText.toLowerCase();

  // 1. Explicit deliveryRules on the supplier if configured
  let allowedDeliveryDays: number[] = [1, 2, 3, 4, 5, 6]; // Default Mon-Sat
  if (branchId && supplier.deliveryRules?.[branchId]?.length) {
    allowedDeliveryDays = [...supplier.deliveryRules[branchId]];
  } else if (supplier.deliveryRules?.['default']?.length) {
    allowedDeliveryDays = [...supplier.deliveryRules['default']];
  } else if (textLower.includes('mon/wed/fri') || textLower.includes('monday/wednesday/friday')) {
    allowedDeliveryDays = [1, 3, 5]; // Mon, Wed, Fri
  } else if (textLower.includes('mon-fri') || textLower.includes('weekday')) {
    allowedDeliveryDays = [1, 2, 3, 4, 5];
  }

  // 2. Cutoff time resolution
  let cutoffHour = 22; // Default 10pm
  let cutoffMinute = 0;
  let leadDays = 1;

  if (textLower.includes('5pm') || textLower.includes('17:00')) {
    cutoffHour = 17;
    cutoffMinute = 0;
  } else if (textLower.includes('10pm') || textLower.includes('22:00')) {
    cutoffHour = 22;
    cutoffMinute = 0;
  } else if (textLower.includes('midnight') || textLower.includes('23:59')) {
    cutoffHour = 23;
    cutoffMinute = 59;
  } else if (textLower.includes('4pm') || textLower.includes('16:00')) {
    cutoffHour = 16;
    cutoffMinute = 0;
  }

  // 3. Lead time resolution
  if (textLower.includes('2-3 days') || textLower.includes('2 days')) {
    leadDays = 2;
  }

  return {
    cutoffHour,
    cutoffMinute,
    leadDays,
    allowedDeliveryDays,
    description: scheduleText || `Order by ${formatCutoffTime(cutoffHour, cutoffMinute)}`,
  };
}

/** "Fri 11 Dec" for a yyyy-mm-dd date. */
export function friendlyDay(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? dateStr : d.toLocaleDateString('en-GB', {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'});
}

export function formatCutoffTime(hour: number, minute: number): string {
  if (hour === 23 && minute >= 55) return 'Midnight (23:59)';
  // 24-hour clock, the same style as the cut-off countdown (flow study 9.76).
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export interface CutoffStatus {
  cutoffPassedToday: boolean;
  minutesRemainingToday: number;
  cutoffTimeDisplay: string;
  urgency: 'NORMAL' | 'APPROACHING' | 'URGENT' | 'PASSED';
  badgeText: string;
  nextValidDeliveryDate: string;
  nextValidDeliveryLabel: string;
}

/**
 * Calculates live cutoff status and countdown for a supplier and branch at a given time.
 */
export function getCutoffStatus(
  supplier?: Supplier | null,
  branchId?: string,
  now: Date = new Date()
): CutoffStatus {
  const schedule = resolveSupplierSchedule(supplier, branchId);
  const londonNow = getLondonDateTime(now);

  const cutoffMinutesSinceMidnight = schedule.cutoffHour * 60 + schedule.cutoffMinute;
  const currentMinutesSinceMidnight = londonNow.hour * 60 + londonNow.minute;

  const minutesRemaining = cutoffMinutesSinceMidnight - currentMinutesSinceMidnight;
  const cutoffPassedToday = minutesRemaining <= 0;

  let urgency: CutoffStatus['urgency'] = 'NORMAL';
  let badgeText = '';

  const cutoffTimeDisplay = formatCutoffTime(schedule.cutoffHour, schedule.cutoffMinute);

  if (cutoffPassedToday) {
    urgency = 'PASSED';
    badgeText = `Cutoff passed (${cutoffTimeDisplay})`;
  } else if (minutesRemaining <= 30) {
    urgency = 'URGENT';
    const mins = Math.max(1, minutesRemaining);
    badgeText = `🚨 Urgent: ${mins}m left for cutoff (${cutoffTimeDisplay})!`;
  } else if (minutesRemaining <= 120) {
    urgency = 'APPROACHING';
    const hrs = Math.floor(minutesRemaining / 60);
    const mins = minutesRemaining % 60;
    const timeText = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
    badgeText = `⚠️ Cutoff approaching: ${timeText} remaining (${cutoffTimeDisplay})`;
  } else {
    urgency = 'NORMAL';
    const hrs = Math.floor(minutesRemaining / 60);
    const mins = minutesRemaining % 60;
    badgeText = `Cutoff today at ${cutoffTimeDisplay} (${hrs}h ${mins}m left)`;
  }

  const nextValid = getNextAvailableDeliveryDate(supplier, branchId, now);

  return {
    cutoffPassedToday,
    minutesRemainingToday: Math.max(0, minutesRemaining),
    cutoffTimeDisplay,
    urgency,
    badgeText,
    nextValidDeliveryDate: nextValid.dateStr,
    nextValidDeliveryLabel: nextValid.dayLabel,
  };
}

/**
 * Calculates the earliest possible valid delivery date, factoring in cutoff time,
 * supplier lead time, allowed days of week, and UK Bank Holidays.
 */
export function getNextAvailableDeliveryDate(
  supplier?: Supplier | null,
  branchId?: string,
  now: Date = new Date()
): { dateStr: string; dayLabel: string } {
  const schedule = resolveSupplierSchedule(supplier, branchId);
  const londonNow = getLondonDateTime(now);

  const cutoffMinutes = schedule.cutoffHour * 60 + schedule.cutoffMinute;
  const currentMinutes = londonNow.hour * 60 + londonNow.minute;
  const cutoffPassedToday = currentMinutes >= cutoffMinutes;

  // If cutoff has passed today, we must add an extra day
  const effectiveLeadDays = cutoffPassedToday ? schedule.leadDays + 1 : schedule.leadDays;

  // Search forward from candidate date until a valid day is found
  let candidateDate = new Date(Date.UTC(londonNow.year, londonNow.month - 1, londonNow.day));
  candidateDate.setUTCDate(candidateDate.getUTCDate() + effectiveLeadDays);

  const allowedSet = new Set(schedule.allowedDeliveryDays);

  // Maximum forward search: 14 days to prevent infinite loops
  for (let i = 0; i < 14; i++) {
    const y = candidateDate.getUTCFullYear();
    const m = String(candidateDate.getUTCMonth() + 1).padStart(2, '0');
    const d = String(candidateDate.getUTCDate()).padStart(2, '0');
    const dateStr = `${y}-${m}-${d}`;
    const dayOfWeek = candidateDate.getUTCDay(); // 0=Sun..6=Sat

    const isAllowedDay = allowedSet.has(dayOfWeek);
    const isBankHoliday = UK_BANK_HOLIDAYS.has(dateStr);

    if (isAllowedDay && !isBankHoliday) {
      const dayLabel = candidateDate.toLocaleDateString('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      });
      return { dateStr, dayLabel };
    }

    // Advance 1 day
    candidateDate.setUTCDate(candidateDate.getUTCDate() + 1);
  }

  // Fallback
  const fallbackStr = candidateDate.toISOString().split('T')[0];
  return { dateStr: fallbackStr, dayLabel: fallbackStr };
}

/** Calendar bounds in the workspace timezone, including across daylight-saving changes. */
export function deliveryDateBounds(now: Date = new Date()) {
  const london = getLondonDateTime(now);
  const at = (days: number) => new Date(Date.UTC(london.year, london.month - 1, london.day + days)).toISOString().slice(0, 10);
  return { min: at(1), max: at(7) };
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  warning?: string;
}

/**
 * Validates a candidate delivery date against supplier cutoff, lead time,
 * allowed delivery days, and blackout dates.
 */
export function validateDeliveryDate(
  deliveryDateStr: string,
  supplier?: Supplier | null,
  branchId?: string,
  now: Date = new Date(),
  slot?: DeliverySlot | null
): ValidationResult {
  // Suppliers with AM/PM delivery times use their own cut-offs; others keep the older single cut-off below.
  if (resolveDeliverySlots(supplier, branchId).length) return validateSlotDelivery(deliveryDateStr, supplier!, branchId, now, slot);
  if (!deliveryDateStr) {
    return { valid: false, error: 'Delivery date is required.' };
  }

  const schedule = resolveSupplierSchedule(supplier, branchId);
  const londonNow = getLondonDateTime(now);

  const targetParts = deliveryDateStr.split('-').map((p) => parseInt(p, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDateStr) || targetParts.length !== 3 || targetParts.some(isNaN)) {
    return { valid: false, error: 'Invalid delivery date format (expected YYYY-MM-DD).' };
  }

  const [tYear, tMonth, tDay] = targetParts;
  const targetDateUtc = new Date(Date.UTC(tYear, tMonth - 1, tDay));
  if (targetDateUtc.toISOString().slice(0, 10) !== deliveryDateStr) return { valid: false, error: 'Choose a valid calendar date.' };
  const todayUtc = new Date(Date.UTC(londonNow.year, londonNow.month - 1, londonNow.day));

  const diffTime = targetDateUtc.getTime() - todayUtc.getTime();
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

  // 1. Past Date check
  if (diffDays < 0) {
    return { valid: false, error: 'Delivery date cannot be in the past.' };
  }

  // 2. Same-Day check (unless leadDays == 0, which is not supported for warehouse wholesale)
  if (diffDays === 0) {
    return {
      valid: false,
      error: 'Same-day delivery is not supported. Please select tomorrow or later.',
    };
  }

  if (diffDays > 7) return { valid: false, error: 'Delivery must be within the next 7 days. Please choose a date no more than one week ahead.' };

  // 3. Bank Holiday / Blackout Date check
  if (UK_BANK_HOLIDAYS.has(deliveryDateStr)) {
    return {
      valid: false,
      error: `No deliveries on ${friendlyDay(deliveryDateStr)} (UK Bank Holiday or supplier closed). Earliest available delivery is ${getNextAvailableDeliveryDate(supplier, branchId, now).dayLabel}.`,
    };
  }

  // 4. Allowed Delivery Days of the Week
  const targetDayOfWeek = targetDateUtc.getUTCDay(); // 0=Sun..6=Sat
  const allowedSet = new Set(schedule.allowedDeliveryDays);

  if (!allowedSet.has(targetDayOfWeek)) {
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const targetDayName = dayNames[targetDayOfWeek];
    return {
      valid: false,
      error: `${supplier?.name || 'Supplier'} does not deliver on ${targetDayName}s. Earliest available delivery is ${getNextAvailableDeliveryDate(supplier, branchId, now).dayLabel}.`,
    };
  }

  // 5. Cutoff and Lead Time Validation
  const cutoffMinutes = schedule.cutoffHour * 60 + schedule.cutoffMinute;
  const currentMinutes = londonNow.hour * 60 + londonNow.minute;
  const cutoffPassedToday = currentMinutes >= cutoffMinutes;

  const minRequiredDays = cutoffPassedToday ? schedule.leadDays + 1 : schedule.leadDays;

  if (diffDays < minRequiredDays) {
    const cutoffTimeStr = formatCutoffTime(schedule.cutoffHour, schedule.cutoffMinute);
    const nextAvail = getNextAvailableDeliveryDate(supplier, branchId, now);
    return {
      valid: false,
      error: `Ordering for delivery on ${friendlyDay(deliveryDateStr)} closed at today's ${cutoffTimeStr} cut-off. Earliest available delivery is ${nextAvail.dayLabel}.`,
    };
  }

  return { valid: true };
}

// ---------------------------------------------------------------------------
// AM / PM delivery times with their own cut-offs (owner, 10 Dec 2026)
// ---------------------------------------------------------------------------

export const DELIVERY_SLOTS: DeliverySlot[] = ['AM', 'PM'];
export const deliverySlotNames: Record<DeliverySlot, string> = { AM: 'Morning (AM)', PM: 'Afternoon (PM)' };

export interface ResolvedDeliverySlot extends DeliverySlotRule { slot: DeliverySlot; }

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isDeliverySlot = (value: unknown): value is DeliverySlot => value === 'AM' || value === 'PM';
const minutesOf = (time: string) => { const m = TIME.exec(time); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

/** The branch's own delivery times when it has them, otherwise the supplier default. Only switched-on, complete slots count. */
export function resolveDeliverySlots(supplier?: Supplier | null, branchId?: string): ResolvedDeliverySlot[] {
  const all = supplier?.deliverySlots;
  if (!all) return [];
  const own = branchId ? all[branchId] : undefined;
  const ownOn = !!own && DELIVERY_SLOTS.some(slot => own[slot]?.enabled);
  // Owner, 10 Dec 2026: AM delivery applies at every branch; a branch entry with nothing switched on means "no PM here".
  const settings: DeliverySlotSettings | undefined = !own ? all.default : ownOn ? { ...all.default, ...own } : { AM: all.default?.AM };
  if (!settings) return [];
  return DELIVERY_SLOTS.flatMap(slot => {
    const rule = settings[slot];
    if (!rule?.enabled || minutesOf(rule.cutoff) == null) return [];
    const daysBefore = Math.max(0, Math.min(6, Math.floor(Number(rule.daysBefore) || 0)));
    return [{ slot, enabled: true, cutoff: rule.cutoff, daysBefore }];
  });
}

const addDays = (dateStr: string, days: number) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
const dayName = (dateStr: string) => new Date(`${dateStr}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** When ordering closes for this delivery: a London date and HH:mm. */
export function slotDeadline(deliveryDateStr: string, rule: Pick<DeliverySlotRule, 'cutoff' | 'daysBefore'>) {
  return { date: addDays(deliveryDateStr, -rule.daysBefore), time: rule.cutoff };
}

/** Minutes until a London date/time, negative once it has passed. */
function minutesUntil(deadline: { date: string; time: string }, now: Date) {
  const london = getLondonDateTime(now);
  const [y, m, d] = deadline.date.split('-').map(Number);
  const days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(london.year, london.month - 1, london.day)) / 86400000);
  return days * 1440 + (minutesOf(deadline.time) ?? 0) - (london.hour * 60 + london.minute);
}

/** Describes when a slot closes, in plain words: "11:00 the same day", "23:59 the day before". */
export function describeSlotCutoff(rule: Pick<DeliverySlotRule, 'cutoff' | 'daysBefore'>) {
  const when = rule.daysBefore === 0 ? 'the same day' : rule.daysBefore === 1 ? 'the day before' : `${rule.daysBefore} days before`;
  return `${rule.cutoff} ${when}`;
}

/** What HTOS will actually use for this supplier and branch, in one line (shown under the settings). */
export function describeDeliveryRules(supplier?: Supplier | null, branchId?: string) {
  const slots = resolveDeliverySlots(supplier, branchId);
  if (slots.length) return slots.map(s => `${deliverySlotNames[s.slot]} delivery: order by ${describeSlotCutoff(s)}`).join(' · ');
  const legacy = resolveSupplierSchedule(supplier, branchId);
  return `One delivery time: order by ${formatCutoffTime(legacy.cutoffHour, legacy.cutoffMinute)} for delivery ${legacy.leadDays === 1 ? 'the next day' : `${legacy.leadDays} days later`}. Same-day delivery is not offered.`;
}

function calendarCheck(deliveryDateStr: string, supplier: Supplier, branchId: string | undefined, now: Date): ValidationResult & { diffDays?: number } {
  if (!deliveryDateStr) return { valid: false, error: 'Delivery date is required.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDateStr)) return { valid: false, error: 'Invalid delivery date format (expected YYYY-MM-DD).' };
  const [y, m, d] = deliveryDateStr.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1, d));
  if (target.toISOString().slice(0, 10) !== deliveryDateStr) return { valid: false, error: 'Choose a valid calendar date.' };
  const london = getLondonDateTime(now);
  const diffDays = Math.round((target.getTime() - Date.UTC(london.year, london.month - 1, london.day)) / 86400000);
  if (diffDays < 0) return { valid: false, error: 'Delivery date cannot be in the past.' };
  if (diffDays > 7) return { valid: false, error: 'Delivery must be within the next 7 days. Please choose a date no more than one week ahead.' };
  if (UK_BANK_HOLIDAYS.has(deliveryDateStr)) return { valid: false, error: `Selected date (${deliveryDateStr}) is a UK Bank Holiday / Supplier Blackout Date. Deliveries are closed.` };
  const allowed = resolveSupplierSchedule(supplier, branchId).allowedDeliveryDays;
  const dow = target.getUTCDay();
  if (!allowed.includes(dow)) {
    const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    return { valid: false, error: `${supplier.name || 'Supplier'} does not deliver on ${names[dow]}s. Allowed delivery days: ${allowed.map(n => names[n]).join(', ')}.` };
  }
  return { valid: true, diffDays };
}

/** The AM/PM times still open for a delivery date (empty when the date itself is not allowed). */
export function openDeliverySlots(deliveryDateStr: string, supplier?: Supplier | null, branchId?: string, now: Date = new Date()): ResolvedDeliverySlot[] {
  if (!supplier) return [];
  if (!calendarCheck(deliveryDateStr, supplier, branchId, now).valid) return [];
  return resolveDeliverySlots(supplier, branchId).filter(rule => minutesUntil(slotDeadline(deliveryDateStr, rule), now) > 0);
}

function validateSlotDelivery(deliveryDateStr: string, supplier: Supplier, branchId: string | undefined, now: Date, slot?: DeliverySlot | null): ValidationResult {
  const calendar = calendarCheck(deliveryDateStr, supplier, branchId, now);
  if (!calendar.valid) return { valid: false, error: calendar.error };
  const slots = resolveDeliverySlots(supplier, branchId);
  const open = slots.filter(rule => minutesUntil(slotDeadline(deliveryDateStr, rule), now) > 0);
  const next = nextDeliveryOption(supplier, branchId, now);
  const nextText = next ? ` The earliest you can order now is ${next.label}.` : '';
  if (slot) {
    const rule = slots.find(r => r.slot === slot);
    if (!rule) return { valid: false, error: `${supplier.name || 'This supplier'} has no ${deliverySlotNames[slot]} delivery. Choose another delivery time.` };
    if (!open.includes(rule)) {
      const deadline = slotDeadline(deliveryDateStr, rule);
      return { valid: false, error: `Ordering for ${deliverySlotNames[slot]} delivery on ${dayName(deliveryDateStr)} closed at ${deadline.time} on ${dayName(deadline.date)}.${nextText}` };
    }
    return { valid: true };
  }
  if (!open.length) return { valid: false, error: `Ordering for delivery on ${dayName(deliveryDateStr)} has closed.${nextText}` };
  return { valid: true };
}

export interface DeliveryOption { date: string; slot?: DeliverySlot; label: string; deadline: { date: string; time: string }; minutesLeft: number; }

/** Every delivery that can still be ordered in the next 7 days, soonest first. Older suppliers give one option per date with no slot. */
export function deliveryOptions(supplier?: Supplier | null, branchId?: string, now: Date = new Date()): DeliveryOption[] {
  if (!supplier) return [];
  const london = getLondonDateTime(now);
  const slots = resolveDeliverySlots(supplier, branchId);
  const options: DeliveryOption[] = [];
  for (let i = 0; i <= 7; i++) {
    const date = addDays(london.dateStr, i);
    const label = i === 0 ? `Today, ${dayName(date)}` : i === 1 ? `Tomorrow, ${dayName(date)}` : dayName(date);
    if (slots.length) {
      for (const rule of openDeliverySlots(date, supplier, branchId, now)) {
        const deadline = slotDeadline(date, rule);
        options.push({ date, slot: rule.slot, label: `${label} · ${deliverySlotNames[rule.slot]}`, deadline, minutesLeft: minutesUntil(deadline, now) });
      }
    } else if (validateDeliveryDate(date, supplier, branchId, now).valid) {
      const legacy = resolveSupplierSchedule(supplier, branchId);
      const deadline = { date: addDays(date, -legacy.leadDays), time: `${String(legacy.cutoffHour).padStart(2, '0')}:${String(legacy.cutoffMinute).padStart(2, '0')}` };
      options.push({ date, label, deadline, minutesLeft: minutesUntil(deadline, now) });
    }
  }
  return options;
}

export function nextDeliveryOption(supplier?: Supplier | null, branchId?: string, now: Date = new Date()) {
  return deliveryOptions(supplier, branchId, now)[0] || null;
}

const duration = (minutes: number) => {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${m}m` : `${m}m`;
};

export interface CutoffCountdown { text: string; urgency: 'NORMAL' | 'APPROACHING' | 'URGENT' | 'PASSED'; minutesLeft: number;
  /** The same facts in pieces, so the screen can say them in the person's language. */
  parts?: { left: string; time: string; when: 'today' | 'tomorrow' | 'day'; day: string; thisDelivery: boolean };
}

/** Countdown for one chosen delivery, or for the soonest one when no date is chosen yet. */
export function cutoffCountdown(supplier?: Supplier | null, branchId?: string, dateStr?: string, slot?: DeliverySlot | null, now: Date = new Date()): CutoffCountdown | null {
  if (!supplier) return null;
  const options = deliveryOptions(supplier, branchId, now);
  const chosen = dateStr ? options.find(o => o.date === dateStr && (o.slot || null) === (slot || null)) : options[0];
  if (!chosen) {
    if (!dateStr) return null;
    return { text: 'Ordering for this delivery has closed. Choose another delivery.', urgency: 'PASSED', minutesLeft: 0 };
  }
  const london = getLondonDateTime(now);
  const at = chosen.deadline.date === london.dateStr ? `${chosen.deadline.time} today` : chosen.deadline.date === addDays(london.dateStr, 1) ? `${chosen.deadline.time} tomorrow` : `${chosen.deadline.time} on ${dayName(chosen.deadline.date)}`;
  const what = dateStr ? 'this delivery' : /^(Today|Tomorrow)\b/.test(chosen.label) ? chosen.label.charAt(0).toLowerCase() + chosen.label.slice(1) : chosen.label;
  const minutesLeft = Math.max(1, chosen.minutesLeft);
  const urgency = minutesLeft <= 30 ? 'URGENT' : minutesLeft <= 120 ? 'APPROACHING' : 'NORMAL';
  const when = chosen.deadline.date === london.dateStr ? 'today' : chosen.deadline.date === addDays(london.dateStr, 1) ? 'tomorrow' : 'day';
  return { text: `Order within ${duration(minutesLeft)} for ${what} (cut-off ${at}).`, urgency, minutesLeft, parts: { left: duration(minutesLeft), time: chosen.deadline.time, when, day: dayName(chosen.deadline.date), thisDelivery: !!dateStr } };
}

/** "10 Dec 2026 · PM" style text for emails, messages and lists. */
export function withDeliverySlot(dateText: string, slot?: DeliverySlot | null, long = false) {
  return isDeliverySlot(slot) ? `${dateText} · ${long ? deliverySlotNames[slot] : slot}` : dateText;
}

/** Reads "Morning ... 23:59" and "Afternoon ... 11:00" from a delivery note, so it can be turned into real cut-offs in one click. */
export function slotsFromNote(note?: string): DeliverySlotSettings | null {
  const time = (words: string) => new RegExp(`(?:${words})[^0-9]{0,30}([01]?\\d|2[0-3])[:.]([0-5]\\d)`, 'i').exec(note || '');
  const am = time('morning|\\bam\\b'), pm = time('afternoon|\\bpm\\b');
  if (!am && !pm) return null;
  const hhmm = (m: RegExpExecArray) => `${m[1].padStart(2, '0')}:${m[2]}`;
  return {
    AM: am ? {enabled: true, cutoff: hhmm(am), daysBefore: 1} : {enabled: false, cutoff: '22:00', daysBefore: 1},
    PM: pm ? {enabled: true, cutoff: hhmm(pm), daysBefore: 0} : {enabled: false, cutoff: '11:00', daysBefore: 0},
  };
}


// ---------------------------------------------------------------------------
// Branch closed days (owner, 14 Dec 2026): a delivery cannot be booked for a day the branch is closed.
// Reuses the branch's own "Closed on these dates" and the days marked Closed in its opening hours
// (Settings › Branches › Days & departments), which until now only HACCP read.
// ---------------------------------------------------------------------------
type BranchDays = { name?: string; closedDates?: string[]; openingHours?: { closed?: boolean }[] } | null | undefined;

/** Why the branch cannot take a delivery on this date, or '' when it can. */
export function branchClosedReason(branch: BranchDays, deliveryDateStr: string): string {
  if (!branch || !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDateStr || '')) return '';
  const name = branch.name || 'This branch';
  const fix = 'Choose another date, or change the closed days in Settings › Branches › Days & departments.';
  if (Array.isArray(branch.closedDates) && branch.closedDates.includes(deliveryDateStr)) return `${name} is closed on ${friendlyDay(deliveryDateStr)}, so no delivery can be booked for that day. ${fix}`;
  const day = new Date(deliveryDateStr + 'T12:00:00Z').getUTCDay();
  if (Array.isArray(branch.openingHours) && branch.openingHours.length === 7 && branch.openingHours[day]?.closed === true) {
    const dayNames = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
    return `${name} is closed on ${dayNames[day]}, so no delivery can be booked for that day. ${fix}`;
  }
  return '';
}

/** The supplier's rules first, then the branch's closed days. Screens and the server both use this one check. */
export function validateBranchDelivery(deliveryDateStr: string, supplier: Supplier | null | undefined, branch: (BranchDays & { id?: string }), now: Date = new Date(), slot?: DeliverySlot | null): ValidationResult {
  const result = validateDeliveryDate(deliveryDateStr, supplier, branch?.id, now, slot);
  if (!result.valid) return result;
  const closed = branchClosedReason(branch, deliveryDateStr);
  return closed ? { valid: false, error: closed } : result;
}
