import { localeTag } from './i18n';

/* Integer minor units on the wire, formatted for display only. */
export const digits = (cur: string) => new Intl.NumberFormat('en', { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits ?? 2;
export const money = (minor: number, cur: string) => new Intl.NumberFormat(localeTag(), { style: 'currency', currency: cur }).format(minor / 10 ** digits(cur));
