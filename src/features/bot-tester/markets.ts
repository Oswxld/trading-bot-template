/** Fixed-cadence Volatility markets supported by the historical digit replay.
 * Availability of particular contracts is checked by actual public quote requests.
 */
export const TESTER_MARKETS = {
    R_10: { name: 'Volatility 10', interval: 2 },
    R_25: { name: 'Volatility 25', interval: 2 },
    R_50: { name: 'Volatility 50', interval: 2 },
    R_75: { name: 'Volatility 75', interval: 2 },
    R_100: { name: 'Volatility 100', interval: 2 },
    '1HZ10V': { name: 'Volatility 10 (1s)', interval: 1 },
    '1HZ25V': { name: 'Volatility 25 (1s)', interval: 1 },
    '1HZ50V': { name: 'Volatility 50 (1s)', interval: 1 },
    '1HZ75V': { name: 'Volatility 75 (1s)', interval: 1 },
    '1HZ100V': { name: 'Volatility 100 (1s)', interval: 1 },
    '1HZ150V': { name: 'Volatility 150 (1s)', interval: 1 },
    '1HZ200V': { name: 'Volatility 200 (1s)', interval: 1 },
    '1HZ250V': { name: 'Volatility 250 (1s)', interval: 1 },
} as const;

export type TesterSymbol = keyof typeof TESTER_MARKETS;
export const isTesterSymbol = (value: unknown): value is TesterSymbol =>
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(TESTER_MARKETS, value);
export const marketName = (symbol: TesterSymbol) => TESTER_MARKETS[symbol].name;
export const tickInterval = (symbol: TesterSymbol) => TESTER_MARKETS[symbol].interval;
