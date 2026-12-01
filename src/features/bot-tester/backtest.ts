/** Historical research only. No account, network or order execution dependencies. */
import { comparePrices, validPrice } from './market-prices';
import type { IndicatorReader } from './indicators';
export type HistoricalTick = Readonly<{ epoch: number; digit: number; price?: string }>;
export type DigitContract = Readonly<{ type: 'over' | 'under' | 'match' | 'differs' | 'even' | 'odd' | 'rise' | 'fall'; barrier: number }>;
/** Parity contracts use a canonical internal barrier of zero; it is never sent to Deriv. */
export const isParityContract = (contract: DigitContract) => contract.type === 'even' || contract.type === 'odd';
export const isDirectionalContract = (contract: DigitContract) => contract.type === 'rise' || contract.type === 'fall';
export const isBarrierlessContract = (contract: DigitContract) => isParityContract(contract) || isDirectionalContract(contract);
export const validDigitContract = (contract: DigitContract): boolean => {
    const { type, barrier } = contract;
    return ['over', 'under', 'match', 'differs', 'even', 'odd', 'rise', 'fall'].includes(type) &&
        Number.isInteger(barrier) && barrier >= 0 && barrier <= 9 &&
        !(type === 'over' && barrier === 9) && !(type === 'under' && barrier === 0) &&
        (!isBarrierlessContract(contract) || barrier === 0);
};
export const digitContractLabel = (contract: DigitContract): string =>
    isDirectionalContract(contract) ? (contract.type === 'rise' ? 'Rise' : 'Fall') : 'Digit ' + contract.type + (isParityContract(contract) ? '' : ' ' + contract.barrier);
export const digitContractKeyLabel = (key: string): string => {
    const [type, barrier] = key.split(':');
    return ['even', 'odd', 'rise', 'fall'].includes(type) ? type : type + ' ' + barrier;
};
export function digitContractWins(contract: DigitContract, digit: number): boolean {
    switch (contract.type) {
        case 'over': return digit > contract.barrier;
        case 'under': return digit < contract.barrier;
        case 'match': return digit === contract.barrier;
        case 'differs': return digit !== contract.barrier;
        case 'even': return digit % 2 === 0;
        case 'odd': return digit % 2 === 1;
        default: throw new Error('Directional contracts require full historical prices');
    }
}
export type StrategyContext = Readonly<{
    previousTick: HistoricalTick;
    indicatorValues?: readonly (number | undefined)[];
    lastWon: boolean | null;
    completed: number;
    balanceCents: number;
    profitCents: number;
    variables: Map<string, number>;
    cycleValues: Map<string, number>;
}>;
export type HistoricalOrder = DigitContract & Readonly<{ stakeCents?: number }>;
export type HistoricalStrategy = (context: StrategyContext) => HistoricalOrder | null;

export const strictOver2: HistoricalStrategy = () => ({ type: 'over', barrier: 2 });

export type BacktestConfig = Readonly<{
    startingBalanceCents: number;
    stakeCents: number;
    maxTrades: number;
    maxLossCents: number;
    /** Explicit scenario quote, inclusive of stake, AFTER all customer trading costs. */
    payoutCents: (contract: DigitContract, actualStakeCents: number) => number;
    dynamicStake?: boolean;
    /** Fixed contract duration in observed ticks, independent of purchase delay. */
    durationTicks?: number;
    /** Directional settlement uses the next observed tick as entry spot. */
    directionalEntry?: boolean;
    /** Extra market ticks between decision and modeled purchase, then the configured duration to settle. */
    purchaseDelayTicks?: number;
    /** Market ticks to wait after settlement before evaluating the next decision. */
    settlementCooldownTicks?: number;
    /** Optional full settlement journal. Off by default for low-memory batch runs. */
    captureJournal?: boolean;
    markupCents?: (contract: DigitContract, actualStakeCents: number) => number;
    prepareHistory?: (ticks: readonly HistoricalTick[]) => IndicatorReader;
    initialize?: (context: StrategyContext) => void;
    continueAfterSettlement?: (context: StrategyContext) => boolean;
}>;

export type BalancePoint = Readonly<{ trade: number; balanceCents: number }>;

export type JournalTrade = Readonly<{
    trade: number;
    entryEpoch: number;
    purchaseEpoch: number;
    purchaseDigit: number;
    settlementEpoch: number;
    entrySpotEpoch?: number;
    entrySpotPrice?: string;
    settlementPrice?: string;
    entryDigit: number;
    settlementDigit: number;
    contract: string;
    stakeCents: number;
    quotedPayoutCents: number;
    receivedCents: number;
    won: boolean;
    profitCents: number;
    balanceCents: number;
}>;

export type ContractPerformance = {
    trades: number;
    wins: number;
    losses: number;
    turnoverCents: number;
    profitCents: number;
};

export type BacktestResult = {
    journal: JournalTrade[];
    contractPerformance: Record<string, ContractPerformance>;
    grossProfitCents: number;
    grossLossCents: number;
    profitFactor: number | null;
    averageProfitCents: number | null;
    maxDrawdownRatio: number;
    longestWinStreak: number;
    firstEntryEpoch: number | null;
    elapsedSeconds: number | null;
    durationTicks: number;
    purchaseDelayTicks: number;
    settlementCooldownTicks: number;
    balanceHistory: BalancePoint[];
    contractCounts: Record<string, number>;
    contractTurnoverCents: Record<string, number>;
    estimatedMarkupCents: number;
    largestStakeCents: number;
    lowestBalanceCents: number;
    highestBalanceCents: number;
    completed: number;
    wins: number;
    losses: number;
    winRate: number | null;
    closingBalanceCents: number;
    profitCents: number;
    turnoverCents: number;
    maxDrawdownCents: number;
    longestLossStreak: number;
    stopReason: 'trade_limit' | 'insufficient_balance' | 'loss_limit' | 'history_exhausted' | 'strategy_stop';
    lastSettlementEpoch: number | null;
};

const positiveInteger = (value: number) => Number.isSafeInteger(value) && value > 0;
export function backtest(ticks: readonly HistoricalTick[], config: BacktestConfig, strategy: HistoricalStrategy): BacktestResult {
    const { startingBalanceCents, stakeCents, maxTrades, maxLossCents, durationTicks = 1, directionalEntry = false, purchaseDelayTicks = 0, settlementCooldownTicks = 0 } = config;
    if (!Number.isSafeInteger(durationTicks) || durationTicks < 1 || durationTicks > 10) throw new Error('Contract duration must be 1 to 10 whole ticks');
    if (![purchaseDelayTicks, settlementCooldownTicks].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 100)) {
        throw new Error('Execution delays must be whole ticks between 0 and 100');
    }
    if (![startingBalanceCents, stakeCents, maxTrades, maxLossCents].every(positiveInteger) ||
        maxLossCents > startingBalanceCents || maxTrades > 1_000_000 ||
        !Number.isSafeInteger(stakeCents * maxTrades)) {
        throw new Error('Invalid backtest configuration');
    }
    for (let i = 0; i < ticks.length; i++) {
        const tick = ticks[i];
        if (directionalEntry && !validPrice(tick.price, tick.digit)) throw new Error('Rise/Fall requires complete historical prices. Download fresh Deriv history.');
        if (!positiveInteger(tick.epoch) || !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 ||
            (i > 0 && tick.epoch <= ticks[i - 1].epoch)) {
            throw new Error('Ticks must be valid and strictly chronological');
        }
    }
    let balance = startingBalanceCents;
    let peak = balance;
    let lowest = balance;
    const stride = Math.max(1, Math.ceil(Math.min(maxTrades, Math.max(0, ticks.length - 1)) / 1000));
    const balanceHistory: BalancePoint[] = [{ trade: 0, balanceCents: balance }];
    let maxDrawdownCents = 0;
    let completed = 0;
    let turnoverCents = 0;
    let estimatedMarkupCents = 0;
    let largestStakeCents = 0;
    const contractTurnoverCents: Record<string, number> = {};
    const contractCounts: Record<string, number> = {};
    const contractPerformance: Record<string, ContractPerformance> = {};
    const journal: JournalTrade[] = [];
    let grossProfitCents = 0;
    let grossLossCents = 0;
    let maxDrawdownRatio = 0;
    let winStreak = 0;
    let longestWinStreak = 0;
    let firstEntryEpoch: number | null = null;
    let wins = 0;
    let lossStreak = 0;
    let longestLossStreak = 0;
    let lastWon: boolean | null = null;
    let lastSettlementEpoch: number | null = null;
    const readIndicators = config.prepareHistory?.(ticks);
    const variables = new Map<string, number>();
    const cycleValues = new Map<string, number>();
    if (ticks.length && config.initialize) config.initialize({
        previousTick: { ...ticks[0] }, lastWon: null, completed: 0, balanceCents: balance, profitCents: 0, variables, cycleValues,
    });
    let stopReason: BacktestResult['stopReason'] = 'history_exhausted';
    // Freeze the decision at its observed tick. No strategy calls while a contract is pending.
    // The contract settles on the last tick of its configured duration after modeled purchase.
    for (let i = 1; i < ticks.length; i++) {
        if (completed >= maxTrades) { stopReason = 'trade_limit'; break; }
        if (i + purchaseDelayTicks + durationTicks - 1 + Number(directionalEntry) >= ticks.length) break; // No complete contract fits in this window.
        const decisionTick = ticks[i - 1];
        const contract = strategy({ previousTick: { ...decisionTick }, indicatorValues: readIndicators?.(decisionTick.epoch), lastWon, completed, balanceCents: balance, profitCents: balance - startingBalanceCents, variables, cycleValues });
        if (contract === null) continue;
        if (isDirectionalContract(contract) !== directionalEntry) throw new Error('Contract family does not match configured settlement model');
        if (!validDigitContract(contract)) throw new Error('Unsupported digit contract');
        const actualStake = contract.stakeCents ?? stakeCents;
        if (!positiveInteger(actualStake)) throw new Error('Invalid proposed stake');
        if (!config.dynamicStake && actualStake !== stakeCents) throw new Error('Unexpected variable stake');
        if (balance < actualStake) { stopReason = 'insufficient_balance'; break; }
        if (actualStake > maxLossCents - (startingBalanceCents - balance)) { stopReason = 'loss_limit'; break; }
        const payout = config.payoutCents(contract, actualStake);
        if (!positiveInteger(payout) || payout <= actualStake) throw new Error('Invalid net payout quote');
        const markup = config.markupCents?.(contract, actualStake) ?? 0;
        if (!Number.isSafeInteger(markup) || markup < 0) throw new Error('Invalid estimated markup');
        if (!Number.isSafeInteger(turnoverCents + actualStake) || !Number.isSafeInteger(estimatedMarkupCents + markup)) throw new Error('Totals exceeded safe integer precision');
        const purchaseTick = ticks[i - 1 + purchaseDelayTicks];
        const entrySpot = directionalEntry ? ticks[i + purchaseDelayTicks] : undefined;
        i += purchaseDelayTicks + durationTicks - 1 + Number(directionalEntry);
        const digit = ticks[i].digit;
        lastWon = entrySpot ? (contract.type === 'rise' ? comparePrices(ticks[i].price!, entrySpot.price!) > 0 : comparePrices(ticks[i].price!, entrySpot.price!) < 0) : digitContractWins(contract, digit);
        const tradeProfit = lastWon ? payout - actualStake : -actualStake;
        balance += tradeProfit;
        if (!Number.isSafeInteger(balance)) throw new Error('Balance exceeded safe integer precision');
        completed++;
        const key = contract.type + ':' + contract.barrier;
        contractCounts[key] = (contractCounts[key] ?? 0) + 1;
        turnoverCents += actualStake;
        estimatedMarkupCents += markup;
        largestStakeCents = Math.max(largestStakeCents, actualStake);
        contractTurnoverCents[key] = (contractTurnoverCents[key] ?? 0) + actualStake;
        lastSettlementEpoch = ticks[i].epoch;
        firstEntryEpoch ??= decisionTick.epoch;
        const performance = contractPerformance[key] ??= { trades: 0, wins: 0, losses: 0, turnoverCents: 0, profitCents: 0 };
        performance.trades++;
        performance.turnoverCents += actualStake;
        performance.profitCents += tradeProfit;
        if (lastWon) {
            wins++; performance.wins++; lossStreak = 0;
            winStreak++; longestWinStreak = Math.max(longestWinStreak, winStreak);
            grossProfitCents += tradeProfit;
        } else {
            performance.losses++; winStreak = 0;
            lossStreak++; longestLossStreak = Math.max(longestLossStreak, lossStreak);
            grossLossCents += actualStake;
        }
        if (![grossProfitCents, grossLossCents, performance.profitCents].every(Number.isSafeInteger)) throw new Error('Performance totals exceeded safe integer precision');
        if (config.captureJournal) journal.push({
            trade: completed, entryEpoch: decisionTick.epoch, purchaseEpoch: purchaseTick.epoch, purchaseDigit: purchaseTick.digit,
            settlementEpoch: ticks[i].epoch, entryDigit: decisionTick.digit, settlementDigit: digit, contract: key,
            ...(entrySpot ? { entrySpotEpoch: entrySpot.epoch, entrySpotPrice: entrySpot.price, settlementPrice: ticks[i].price } : {}),
            stakeCents: actualStake, quotedPayoutCents: payout, receivedCents: lastWon ? payout : 0,
            won: lastWon, profitCents: tradeProfit, balanceCents: balance,
        });
        peak = Math.max(peak, balance);
        lowest = Math.min(lowest, balance);
        if (completed % stride === 0) balanceHistory.push({ trade: completed, balanceCents: balance });
        maxDrawdownCents = Math.max(maxDrawdownCents, peak - balance);
        maxDrawdownRatio = Math.max(maxDrawdownRatio, (peak - balance) / peak);
        if (config.continueAfterSettlement && !config.continueAfterSettlement({
            previousTick: { ...ticks[i] }, lastWon, completed, balanceCents: balance, profitCents: balance - startingBalanceCents, variables, cycleValues,
        })) { stopReason = 'strategy_stop'; break; }
        i += settlementCooldownTicks;
    }
    if (stopReason === 'history_exhausted') {
        if (completed >= maxTrades) stopReason = 'trade_limit';
        else if (!config.dynamicStake && balance < stakeCents) stopReason = 'insufficient_balance';
        else if (!config.dynamicStake && startingBalanceCents - balance + stakeCents > maxLossCents) stopReason = 'loss_limit';
    }
    if (balanceHistory[balanceHistory.length - 1].trade !== completed) {
        balanceHistory.push({ trade: completed, balanceCents: balance });
    }
    return {
        journal, contractPerformance, grossProfitCents, grossLossCents,
        profitFactor: grossLossCents > 0 ? grossProfitCents / grossLossCents : null,
        averageProfitCents: completed ? (balance - startingBalanceCents) / completed : null,
        maxDrawdownRatio, longestWinStreak, firstEntryEpoch, durationTicks, purchaseDelayTicks, settlementCooldownTicks,
        elapsedSeconds: firstEntryEpoch !== null && lastSettlementEpoch !== null ? lastSettlementEpoch - firstEntryEpoch : null,
        balanceHistory, contractCounts, contractTurnoverCents, estimatedMarkupCents, largestStakeCents, lowestBalanceCents: lowest, highestBalanceCents: peak,
        completed, wins, losses: completed - wins, winRate: completed ? wins / completed : null,
        closingBalanceCents: balance, profitCents: balance - startingBalanceCents,
        turnoverCents, maxDrawdownCents, longestLossStreak,
        stopReason, lastSettlementEpoch,
    };
}
