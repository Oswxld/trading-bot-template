/** Normalized non-negative market prices, preserving Deriv's reported decimal precision. */
export function validPrice(value: unknown, digit?: number): value is string {
    return typeof value === 'string' && /^\d{1,20}(\.\d{1,12})?$/.test(value) &&
        (digit === undefined || Number(value[value.length - 1]) === digit);
}

/** Compare normalized decimal strings without floating-point rounding. */
export function comparePrices(a: string, b: string): number {
    if (!validPrice(a) || !validPrice(b)) throw new Error('Rise/Fall requires valid historical market prices');
    const [aWhole, aFraction = ''] = a.split('.');
    const [bWhole, bFraction = ''] = b.split('.');
    const left = aWhole.padStart(20, '0') + aFraction.padEnd(12, '0');
    const right = bWhole.padStart(20, '0') + bFraction.padEnd(12, '0');
    return left === right ? 0 : left > right ? 1 : -1;
}
