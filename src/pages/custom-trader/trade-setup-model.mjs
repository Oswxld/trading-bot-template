import { contracts, needsDigit, pairs, validDigit } from './rules.mjs';

export const CONTRACT_ORDER = Object.freeze(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','DIGITEVEN','DIGITODD']);
export function setupDigitAllowed(type, digit, alternate = 'none') {
    return Object.hasOwn(contracts,type) && needsDigit(type) &&
        /^[0-9]$/.test(String(digit)) && validDigit(type,digit) &&
        (alternate === 'none' || validDigit(pairs[type],digit));
}
export function setupDigitHint(type, alternate = 'none') {
    if (type === 'DIGITOVER' || type === 'DIGITUNDER') {
        if (alternate !== 'none') return 'Alternation requires digits 1–8.';
        return type === 'DIGITOVER' ? 'Over: digits 0–8.' : 'Under: digits 1–9.';
    }
    return 'Choose any digit from 0–9.';
}
