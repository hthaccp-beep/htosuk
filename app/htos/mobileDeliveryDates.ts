import type {Supplier} from '../../types.ts';
import {deliveryOptions,branchClosedReason} from '../../utils/deliveryScheduler.ts';

/** The phone picker presents only dates accepted by the shared submission rules (any open AM or PM time counts). */
export function mobileDeliveryDates(supplier: Supplier, branchId: string, now = new Date(), branch?: {name?: string; closedDates?: string[]; openingHours?: {closed?: boolean}[]} | null) {
  const dates: {value: string; label: string}[] = [];
  for (const option of deliveryOptions(supplier, branchId, now)) {
    if (dates.some(d => d.value === option.date) || branchClosedReason(branch, option.date)) continue;
    dates.push({value: option.date, label: option.label.split(' · ')[0]});
  }
  return dates;
}
