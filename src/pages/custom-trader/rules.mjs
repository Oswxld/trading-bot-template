export const contracts = {
    DIGITEVEN: 'Even', DIGITODD: 'Odd', DIGITOVER: 'Over', DIGITUNDER: 'Under',
    DIGITMATCH: 'Matches', DIGITDIFF: 'Differs',
};
export const pairs = {
    DIGITEVEN: 'DIGITODD', DIGITODD: 'DIGITEVEN', DIGITOVER: 'DIGITUNDER',
    DIGITUNDER: 'DIGITOVER', DIGITMATCH: 'DIGITDIFF', DIGITDIFF: 'DIGITMATCH',
};
export const needsDigit = type => !['DIGITEVEN', 'DIGITODD'].includes(type);
export const validDigit = (type, digit) => !needsDigit(type) || (
    digit !== '' && Number.isInteger(Number(digit)) &&
    Number(digit) >= (type === 'DIGITUNDER' ? 1 : 0) &&
    Number(digit) <= (type === 'DIGITOVER' ? 8 : 9)
);
export const initialLane = config => ({
    type: config.type, normalType: config.type, stake: Number(config.stake), recovering: false, attempts: 0, cycle: 0,
});
// Recovery temporarily overrides the contract, not the normal alternation state.
export const resetRecoveryLane = (config, lane) => {
    const normalType = lane.normalType || config.type;
    return { ...initialLane(config), type: normalType, normalType };
};
const round = value => Number(value.toFixed(8));

export function settleLane(config, lane, profit) {
    const loss = profit < 0;
    const next = { ...lane, normalType: lane.normalType || (lane.recovering ? config.type : lane.type) };
    // A loss in ordinary trading flips the paired contract. Wins retain it.
    // Recovery trades do not change this independent normal-trade sequence.
    if (!lane.recovering && config.alternate === 'loss' && loss) {
        next.normalType = pairs[next.normalType];
        next.type = next.normalType;
    }
    if (lane.recovering || (config.recovery && loss)) next.cycle = round(lane.cycle + profit);

    if (config.recovery && (lane.recovering || loss)) {
        if (lane.recovering && !loss && profit > 0 &&
            (config.exit === 'win' || next.cycle >= 0)) return { lane: resetRecoveryLane(config, next) };
        next.recovering = true;
        next.type = config.recoveryType;
        if (lane.recovering) next.attempts++;
        if (next.attempts >= Number(config.attempts)) {
            if (config.recoveryLimit === 'reset') return { lane: resetRecoveryLane(config, next) };
            return { lane: next, stop: config.recoveryLimit === 'pause' ? 'Recovery paused' : 'Recovery attempt limit reached' };
        }
    }

    const base = Number(config.stake);
    if (config.method === 'martingale') {
        if (loss) next.stake = round(lane.stake * Number(next.recovering && config.recoveryMultiplier
            ? config.recoveryMultiplier : config.multiplier));
        else if (!next.recovering) next.stake = base;
    } else if (config.method === 'dalembert') {
        next.stake = round(Math.max(base, lane.stake + (loss ? 1 : -1) * Number(config.step)));
    } else if (config.method === 'paroli') {
        next.stake = profit > 0 ? round(lane.stake * Number(config.multiplier)) : base;
    }
    // Keep sizing compatible with the configured stake's decimal precision (at least cents).
    const decimals = Math.min(8, Math.max(2, String(config.stake).split('.')[1]?.length || 0));
    next.stake = Number(next.stake.toFixed(decimals));
    return { lane: next };
}

export const initialMetrics = { pnl: 0, peak: 0, drawdown: 0, maxDrawdown: 0, trail: null, settled: 0 };
export function recordResult(previous, config, profit) {
    const pnl = round(previous.pnl + profit);
    const peak = Math.max(previous.peak, pnl);
    const drawdown = round(peak - pnl);
    const trail = config.trailing && peak >= Number(config.activation) ? round(peak - Number(config.drop)) : null;
    const stop = config.take && pnl >= Number(config.take) ? 'Take profit reached'
        : config.loss && pnl <= -Number(config.loss) ? 'Stop loss reached'
        : trail !== null && pnl <= trail ? 'Trailing profit stop reached' : '';
    return { pnl, peak, drawdown, maxDrawdown: Math.max(previous.maxDrawdown, drawdown),
        trail, settled: previous.settled + 1, stop };
}
