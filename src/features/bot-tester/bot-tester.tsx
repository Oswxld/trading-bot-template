import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './bot-tester.scss';
import { PublicMarketDataClient } from '@/features/digit-analyzer/services/public-market-data-client';
import { collectHistory, marketName, tickInterval } from './collect-history';
import { TESTER_MARKETS, isTesterSymbol } from './markets';
import { fetchCurrentQuotes } from './current-quotes';
import { saveDownloadedHistory, loadSavedHistory, clearSavedHistory } from './history-cache';
import TradeJournal from './trade-journal';
import { validateChronologicalHoldout } from './holdout-validation';
import type { HoldoutReport } from './holdout-validation';
import { compareStrategies, validateComparisonBot, MAX_COMPARISON_BOTS } from './strategy-comparison';
import type { ComparisonBot, StrategyComparisonRow } from './strategy-comparison';
import { compareTradingCosts } from './cost-comparison';
import type { CostComparison } from './cost-comparison';
import MultiSessionReport from './multi-session-report';
import { backtestSessions } from './multi-session';
import type { MultiSessionResult } from './multi-session';
import { useStore } from '@/hooks/useStore';
import { compileWorkspace } from './workspace-strategy';
import type { WorkspaceStrategy, TesterCurrency, TesterSymbol } from './workspace-strategy';
import { scenarioQuote, scaledScenarioQuote } from './scenario-pricing';
import { validPrice } from './market-prices';
import { backtest, strictOver2, digitContractLabel, digitContractKeyLabel, isDirectionalContract } from './backtest';
import type { BacktestResult, BacktestConfig, HistoricalTick, DigitContract } from './backtest';

const formatMoney = (cents: number, currency: TesterCurrency) => new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'code' }).format(cents / 100);
const cents = (value: string) => /^\d+(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN;
const parseCsv = (source: string, symbol: TesterSymbol): HistoricalTick[] => {
    const lines = source.trim().split(/\r?\n/);
    const withPrice = lines[0]?.trim() === 'epoch,digit,price';
    if (!withPrice && lines[0]?.trim() !== 'epoch,digit') throw new Error('CSV header must be epoch,digit or epoch,digit,price');
    if (lines.length > 1_000_001) throw new Error('Maximum 1 million imported ticks');
    let previous = 0;
    return lines.slice(1).map((line, index) => {
        const match = (withPrice ? /^(\d+),([0-9]),(\d{1,20}(?:\.\d{1,12})?)$/ : /^(\d+),([0-9])$/).exec(line.trim());
        if (!match) throw new Error('Invalid CSV row ' + (index + 2));
        const epoch = Number(match[1]);
        if (!Number.isSafeInteger(epoch) || epoch < 1 || epoch > 9999999999 || (previous !== 0 && epoch !== previous + tickInterval(symbol))) {
            throw new Error('CSV must contain consecutive ' + tickInterval(symbol) + '-second timestamps at row ' + (index + 2));
        }
        previous = epoch;
        const digit = Number(match[2]);
        if (withPrice && !validPrice(match[3], digit)) throw new Error('Price and digit mismatch at row ' + (index + 2));
        return { epoch, digit, ...(withPrice ? { price: match[3] } : {}) };
    });
};

export default function BotTester() {
    const { client: account } = useStore();
    const [open, setOpen] = useState(false);
    const [workspaceBot, setWorkspaceBot] = useState<WorkspaceStrategy | null>(null);
    const [workspaceXml, setWorkspaceXml] = useState<string | null>(null);
    const [comparisonBots, setComparisonBots] = useState<ComparisonBot[]>([]);
    const [strategyComparison, setStrategyComparison] = useState<StrategyComparisonRow[] | null>(null);
    const [mode, setMode] = useState<'workspace' | 'baseline'>('workspace');
    const [baselineDuration, setBaselineDuration] = useState(1);
    const durationTicks = mode === 'workspace' ? workspaceBot?.durationTicks ?? 1 : baselineDuration;
    const [baselineSymbol, setBaselineSymbol] = useState<TesterSymbol>('1HZ100V');
    const [baselineCurrency, setBaselineCurrency] = useState<TesterCurrency>('USD');
    const currency = mode === 'workspace' ? workspaceBot?.currency ?? 'USD' : baselineCurrency;
    const money = (amount: number) => formatMoney(amount, currency);
    const symbol: TesterSymbol = mode === 'workspace' ? workspaceBot?.symbol ?? '1HZ100V' : baselineSymbol;
    const [dataSymbol, setDataSymbol] = useState<TesterSymbol | null>(null);
    const [workspaceError, setWorkspaceError] = useState('');
    const [ticks, setTicks] = useState<HistoricalTick[]>([]);
    const [source, setSource] = useState('');
    const matchingData = dataSymbol === symbol;
    const distribution = useMemo(() => {
        const counts = Array<number>(10).fill(0);
        for (const tick of ticks) counts[tick.digit]++;
        return counts;
    }, [ticks]);
    const [balance, setBalance] = useState('100');
    const [stake, setStake] = useState('1');
    const [payoutInputs, setPayoutInputs] = useState<Record<string, string>>({});
    const [quoteTime, setQuoteTime] = useState<string | null>(null);
    const [quoteLoading, setQuoteLoading] = useState(false);
    const [markup, setMarkup] = useState('3');
    const [compareCosts, setCompareCosts] = useState(false);
    const [costComparison, setCostComparison] = useState<CostComparison | null>(null);
    const [quotes, setQuotes] = useState<Record<string, ReturnType<typeof scenarioQuote>> | null>(null);
    const primaryContracts: readonly DigitContract[] = mode === 'workspace' && workspaceBot ? workspaceBot.contracts : [{ type: 'over', barrier: 2 }];
    const directionalEntry = primaryContracts.some(isDirectionalContract);
    const hasPrices = useMemo(() => ticks.length > 0 && ticks.every(tick => validPrice(tick.price, tick.digit)), [ticks]);
    const activeContracts = Array.from(new Map([...primaryContracts, ...comparisonBots.flatMap(item => item.bot.contracts)].map(contract => [contract.type + ':' + contract.barrier, contract])).values());
    const dynamicStake = mode === 'workspace' && !!workspaceBot?.dynamicStake;
    const dynamicPrediction = !comparisonBots.length && mode === 'workspace' && !!workspaceBot?.dynamicPrediction;
    const contractKey = (contract: DigitContract) => contract.type + ':' + contract.barrier;
    const [maxLoss, setMaxLoss] = useState('5');
    const [maxTrades, setMaxTrades] = useState('1000');
    const [purchaseDelay, setPurchaseDelay] = useState('0');
    const [settlementCooldown, setSettlementCooldown] = useState('0');
    const [result, setResult] = useState<BacktestResult | null>(null);
    const [runMode, setRunMode] = useState<'single' | 'multi'>('single');
    const [windowTicks, setWindowTicks] = useState('1000');
    const [validateHoldout, setValidateHoldout] = useState(false);
    const [holdoutPercent, setHoldoutPercent] = useState('30');
    const [holdoutReport, setHoldoutReport] = useState<HoldoutReport | null>(null);
    const [multiResult, setMultiResult] = useState<MultiSessionResult | null>(null);
    const [snapshot, setSnapshot] = useState<{ settings: Record<string, string>; workspaceXml: string | null; comparisonBots?: { name: string; xml: string }[] } | null>(null);
    const [busy, setBusy] = useState(false);
    const [historyCount, setHistoryCount] = useState(10000);
    const [loadedCount, setLoadedCount] = useState(0);
    const [cacheBusy, setCacheBusy] = useState(false);
    const [cacheStatus, setCacheStatus] = useState('');
    const [error, setError] = useState('');
    const dialog = useRef<HTMLDialogElement>(null);
    const client = useRef<PublicMarketDataClient | null>(null);
    const generation = useRef(0);
    const invalidate = () => { setHoldoutReport(null); setStrategyComparison(null); setCostComparison(null); setMultiResult(null); setResult(null); setQuotes(null); setSnapshot(null); setError(''); };

    useEffect(() => {
        if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
        return () => {
            generation.current++;
            client.current?.dispose();
            client.current = null;
        };
    }, [open]);

    const cancel = () => { generation.current++; client.current?.dispose(); client.current = null; setBusy(false); setQuoteLoading(false); setCacheBusy(false); setLoadedCount(0); };
    const close = () => { cancel(); setOpen(false); };
    const loadHistory = async () => {
        const ticket = ++generation.current;
        setBusy(true); invalidate(); setCacheStatus(''); setTicks([]); setSource(''); setDataSymbol(null);
        setLoadedCount(0);
        const connection = new PublicMarketDataClient();
        client.current = connection;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            await Promise.race([
                connection.connect(),
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error('Market data connection timed out')), 15000);
                }),
            ]);
            const history = await collectHistory(connection, historyCount, loaded => {
                if (ticket === generation.current) setLoadedCount(loaded);
            }, () => ticket !== generation.current, undefined, symbol, true);
            if (ticket !== generation.current) return;
            if (history.length < 2) throw new Error('Not enough historical ticks');
            setTicks(history);
            setDataSymbol(symbol);
            setSource('Deriv public history: ' + marketName(symbol));
            try {
                await saveDownloadedHistory(symbol, history);
                if (ticket === generation.current) setCacheStatus('Saved ' + history.length.toLocaleString() + ' ticks locally for reuse.');
            } catch (reason) {
                if (ticket === generation.current) setCacheStatus('Download usable, but local cache failed: ' + (reason instanceof Error ? reason.message : 'Storage unavailable'));
            }
        } catch (reason) {
            if (ticket === generation.current) setError(reason instanceof Error ? reason.message : 'History unavailable');
        } finally {
            clearTimeout(timer);
            connection.dispose();
            if (client.current === connection) client.current = null;
            if (ticket === generation.current) { setBusy(false); setLoadedCount(0); }
        }
    };
    const restoreHistory = async () => {
        const ticket = ++generation.current;
        setBusy(true); setCacheBusy(true); setCacheStatus('');
        try {
            const cached = await loadSavedHistory(symbol, historyCount);
            if (ticket !== generation.current) return;
            if (!cached) {
                setCacheStatus('No saved dataset for ' + marketName(symbol) + ' with ' + historyCount.toLocaleString() + ' ticks. Download it first.');
                return;
            }
            invalidate();
            setTicks(cached.ticks); setDataSymbol(symbol);
            setSource('Deriv public history (local cache): ' + marketName(symbol) + ' · saved ' + new Date(cached.savedAt).toISOString());
            setCacheStatus('Restored ' + cached.ticks.length.toLocaleString() + ' saved ticks. These are not newly downloaded ticks.');
        } catch (reason) {
            if (ticket === generation.current) setCacheStatus(reason instanceof Error ? reason.message : 'Local history unavailable');
        } finally {
            if (ticket === generation.current) { setBusy(false); setCacheBusy(false); }
        }
    };
    const clearHistoryCache = async () => {
        if (!window.confirm('Delete all saved Bot Tester history on this browser? The currently loaded dataset stays in memory.')) return;
        const ticket = ++generation.current;
        setBusy(true); setCacheBusy(true); setCacheStatus('');
        try {
            await clearSavedHistory();
            if (ticket === generation.current) setCacheStatus('All locally saved Bot Tester history cleared. Loaded ticks are unchanged.');
        } catch (reason) {
            if (ticket === generation.current) setCacheStatus(reason instanceof Error ? reason.message : 'Unable to clear cache');
        } finally {
            if (ticket === generation.current) { setBusy(false); setCacheBusy(false); }
        }
    };
    const importFile = async (file: File) => {
        const ticket = ++generation.current;
        invalidate(); setCacheStatus(''); setTicks([]); setSource(''); setDataSymbol(null); setBusy(true);
        try {
            if (file.size > 40_000_000) throw new Error('CSV exceeds 40 MB');
            const history = parseCsv(await file.text(), symbol);
            if (ticket !== generation.current) return;
            if (history.length < 2) throw new Error('At least two ticks are required');
            setTicks(history);
            setDataSymbol(symbol);
            setSource('Imported CSV: ' + file.name + ' (market and provenance unverified)');
        } catch (reason) {
            if (ticket === generation.current) setError(reason instanceof Error ? reason.message : 'Import failed');
        } finally {
            if (ticket === generation.current) setBusy(false);
        }
    };
    const exportCsv = () => {
        const blob = new Blob([hasPrices ? 'epoch,digit,price\n' : 'epoch,digit\n', ticks.map(tick => tick.epoch + ',' + tick.digit + (hasPrices ? ',' + tick.price : '')).join('\n'), '\n'], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = (source.startsWith('Deriv public history') ? 'deriv-history' : 'unverified-ticks') + '-' + (dataSymbol ?? symbol) + '-' + ticks.length + '.csv';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const captureWorkspace = () => {
        invalidate(); setComparisonBots([]); setWorkspaceError(''); setWorkspaceBot(null); setWorkspaceXml(null); setPayoutInputs({}); setQuoteTime(null);
        try {
            const blockly = window.Blockly;
            if (!blockly?.derivWorkspace) throw new Error('Load a bot into Bot Builder first');
            const xml = blockly.Xml.workspaceToDom(blockly.derivWorkspace);
            const compiled = compileWorkspace(xml, account.currency);
            setWorkspaceBot(compiled);
            setWorkspaceXml(new XMLSerializer().serializeToString(xml));
            setStake(compiled.stakeCents === null ? '1' : (compiled.stakeCents / 100).toFixed(2));
        } catch (reason) {
            setWorkspaceError(reason instanceof Error ? reason.message : 'Unable to read workspace');
        }
    };
    const openTester = () => { setMode('workspace'); captureWorkspace(); setOpen(true); };
    const referenceStake = mode === 'workspace' && workspaceBot ? (workspaceBot.stakeCents ?? 100) : cents(stake);
    const importComparisonBot = async (file: File) => {
        const ticket = ++generation.current;
        setBusy(true); setError('');
        try {
            if (comparisonBots.length >= MAX_COMPARISON_BOTS) throw new Error('Maximum four additional bots');
            if (file.size > 1000000) throw new Error('Bot XML exceeds 1 MB');
            const xml = await file.text();
            if (ticket !== generation.current) return;
            if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('XML document types and entities are not supported');
            const doc = new DOMParser().parseFromString(xml, 'application/xml');
            if (doc.getElementsByTagName('parsererror').length) throw new Error('Invalid bot XML');
            const bot = compileWorkspace(doc.documentElement, currency);
            validateComparisonBot(bot, symbol, currency, referenceStake, dynamicStake, durationTicks, directionalEntry);
            if (comparisonBots.some(item => item.xml === xml) || workspaceXml === xml) throw new Error('This bot is already selected');
            invalidate();
            setComparisonBots(previous => [...previous, { name: file.name, xml, bot }]);
            setPayoutInputs({}); setQuoteTime(null);
        } catch (reason) {
            if (ticket === generation.current) setError(reason instanceof Error ? reason.message : 'Bot import failed');
        } finally {
            if (ticket === generation.current) setBusy(false);
        }
    };
    const removeComparisonBot = (index: number) => {
        invalidate(); setComparisonBots(previous => previous.filter((_, i) => i !== index));
        setPayoutInputs({}); setQuoteTime(null);
    };
    const loadQuotes = async () => {
        const ticket = ++generation.current;
        invalidate(); setBusy(true); setQuoteLoading(true); setQuoteTime(null); setPayoutInputs({});
        const connection = new PublicMarketDataClient();
        client.current = connection;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            await Promise.race([
                connection.connect(),
                new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Deriv quote connection timed out')), 15000); }),
            ]);
            const prices = await fetchCurrentQuotes(connection, activeContracts, symbol, currency, referenceStake, () => ticket !== generation.current, undefined, durationTicks);
            if (ticket !== generation.current) return;
            setPayoutInputs(prices);
            setQuoteTime(new Date().toISOString());
            // Public quotes may already reflect provider pricing. Do not automatically deduct another fee.
            setMarkup('0');
            setCompareCosts(false);
        } catch (reason) {
            if (ticket === generation.current) setError(reason instanceof Error ? reason.message : 'Current quotes unavailable');
        } finally {
            clearTimeout(timer); connection.dispose();
            if (client.current === connection) client.current = null;
            if (ticket === generation.current) { setBusy(false); setQuoteLoading(false); }
        }
    };
    const missingContracts = activeContracts.filter(contract => !(payoutInputs[contractKey(contract)] ?? '').trim());
    const contractLabel = digitContractLabel;
    const setupIssue = (() => {
        if (busy) return quoteLoading ? 'Retrieving current Deriv payout quotes.' : cacheBusy ? 'Local history storage operation in progress.' : 'Wait for the historical data to finish loading.';
        if (mode === 'workspace' && !workspaceBot) return workspaceError || 'Load a supported bot and reload the workspace.';
        if (!matchingData || ticks.length < 2) return 'Download ' + marketName(symbol) + ' historical ticks first.';
        if ((workspaceBot?.prepareHistory && mode === 'workspace' || comparisonBots.some(item => item.bot.prepareHistory)) && !hasPrices) return 'Candle indicators require full historical prices. Download fresh Deriv history.';
        if (directionalEntry && !hasPrices) return 'Rise/Fall requires full historical prices. Download fresh Deriv history or import a price-bearing CSV.';
        if (!Number.isSafeInteger(referenceStake) || referenceStake < 1) return 'Enter a positive stake in ' + currency + '.';
        for (const item of comparisonBots) {
            try { validateComparisonBot(item.bot, symbol, currency, referenceStake, dynamicStake, durationTicks, directionalEntry); }
            catch (reason) { return item.name + ': ' + (reason instanceof Error ? reason.message : 'Incompatible comparison bot'); }
        }
        if (runMode === 'multi') {
            const size = Number(windowTicks), count = Math.floor(ticks.length / size);
            if (!Number.isSafeInteger(size) || size < 2 || count < 2 || count > 10000) return 'Choose a window size producing 2 to 10,000 complete sessions.';
        }
        if (validateHoldout) {
            const percent = Number(holdoutPercent);
            if (!/^\d+$/.test(holdoutPercent) || !Number.isInteger(percent) || percent < 10 || percent > 50) return 'Holdout percentage must be a whole number from 10 to 50.';
            const boundary = Math.floor(ticks.length * (100 - percent) / 100);
            const minimum = runMode === 'multi' ? 2 * Number(windowTicks) : 2;
            if (boundary < minimum || ticks.length - boundary < minimum) return 'Not enough historical ticks in both periods for the selected holdout and session window.';
        }
        if (!Number.isInteger(durationTicks) || durationTicks < 1 || durationTicks > 10) return 'Contract duration must be 1 to 10 whole ticks.';
        const availableWindow = runMode === 'multi' ? Number(windowTicks) : ticks.length;
        if (availableWindow <= durationTicks + Number(purchaseDelay) + Number(directionalEntry)) return 'Not enough ticks in the selected window for one complete delayed contract.';
        if (![purchaseDelay, settlementCooldown].every(value => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) <= 100)) return 'Execution delays must be whole ticks between 0 and 100.';
        const opening = cents(balance), limit = cents(maxLoss), trades = Number(maxTrades);
        if (!Number.isSafeInteger(opening) || opening < 1) return 'Enter a positive starting balance.';
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > opening) return 'Enter a positive session loss limit no greater than the starting balance.';
        if (!Number.isInteger(trades) || trades < 1 || trades > 1000000) return 'Maximum trades must be an integer between 1 and 1,000,000.';
        const markupBps = cents(markup);
        if (!Number.isInteger(markupBps) || markupBps < 0 || markupBps > 300) return 'Enter markup between 0% and 3%.';
        if (compareCosts && markupBps === 0) return 'Set additional scenario markup above 0% to compare against the reference quote, or disable cost comparison.';
        if ((!dynamicPrediction && missingContracts.length) || missingContracts.length === activeContracts.length) {
            return 'Enter gross winning payout for ' + missingContracts.map(contractLabel).join(', ') + ' in ' + currency + '.';
        }
        for (const contract of activeContracts) {
            const input = payoutInputs[contractKey(contract)]?.trim() ?? '';
            if (dynamicPrediction && !input) continue;
            const gross = cents(input);
            if (!Number.isSafeInteger(gross) || gross < 1) return contractLabel(contract) + ': "' + input + '" is not a valid positive payout. Enter a number with up to two decimal places, without currency symbols.';
            try { scenarioQuote(referenceStake, gross, markupBps); }
            catch {
                const net = gross - Math.round(gross * markupBps / 10000);
                return contractLabel(contract) + ': gross ' + money(gross) + ', net after modeled markup ' + money(net) + ', stake ' + money(referenceStake) + '. Net payout must exceed the stake.';
            }
        }
        return '';
    })();
    const run = () => {
        invalidate();
        try {
            if (mode === 'workspace' && !workspaceBot) throw new Error('Load a supported workspace strategy first');
            if (!matchingData) throw new Error('Load historical ticks for ' + marketName(symbol) + ' before running');
            if (setupIssue) throw new Error(setupIssue);
            const grossInputs: Record<string, number> = {};
            const markupBps = cents(markup);
            const pricing: Record<string, ReturnType<typeof scenarioQuote>> = {};
            for (const contract of activeContracts) {
                const key = contractKey(contract);
                const input = payoutInputs[key]?.trim() ?? '';
                if (dynamicPrediction && !input) continue;
                grossInputs[key] = cents(input);
                pricing[key] = scenarioQuote(referenceStake, grossInputs[key], markupBps);
            }
            if (!Object.keys(pricing).length) throw new Error('Enter at least one contract payout assumption');
            const priceFor = (contract: DigitContract, actualStake: number) => {
                const key = contractKey(contract);
                const price = pricing[key];
                if (!price) throw new Error('Missing payout assumption for ' + contractLabel(contract) + '. Enter its gross payout before rerunning. No partial financial results are reported.');
                return dynamicStake ? scaledScenarioQuote(actualStake, referenceStake, grossInputs[key], markupBps) : price;
            };
            const config: BacktestConfig = {
                startingBalanceCents: cents(balance),
                stakeCents: referenceStake,
                durationTicks,
                directionalEntry,
                dynamicStake,
                captureJournal: runMode === 'single',
                purchaseDelayTicks: Number(purchaseDelay),
                settlementCooldownTicks: Number(settlementCooldown),
                maxTrades: Number(maxTrades),
                maxLossCents: cents(maxLoss),
                payoutCents: (contract, actualStake) => priceFor(contract, actualStake).netPayoutCents,
                markupCents: (contract, actualStake) => priceFor(contract, actualStake).estimatedMarkupCents,
                prepareHistory: mode === 'workspace' ? workspaceBot?.prepareHistory : undefined,
                initialize: mode === 'workspace' ? workspaceBot?.initialize : undefined,
                continueAfterSettlement: mode === 'workspace' ? workspaceBot?.continueAfterSettlement : undefined,
            };
            const strategy = mode === 'workspace' && workspaceBot ? workspaceBot.strategy : strictOver2;
            const report = runMode === 'single' ? backtest(ticks, config, strategy) : null;
            const batch = runMode === 'multi' ? backtestSessions(ticks, config, strategy, Number(windowTicks)) : null;
            const comparison = compareCosts ? compareTradingCosts(ticks, config, strategy, grossInputs, markupBps, (report ?? batch)!, runMode === 'multi' ? Number(windowTicks) : undefined) : null;
            const validation = validateHoldout ? validateChronologicalHoldout(ticks, config, strategy, Number(holdoutPercent), runMode === 'multi' ? Number(windowTicks) : undefined) : null;
            const strategyRows = comparisonBots.length ? compareStrategies(ticks, config, (report ?? batch)!, mode === 'workspace' ? 'Current workspace' : 'Baseline Over 2', comparisonBots, symbol, currency, runMode === 'multi' ? Number(windowTicks) : undefined) : null;
            setSnapshot({ workspaceXml: mode === 'workspace' ? workspaceXml : null, comparisonBots: comparisonBots.map(({ name, xml }) => ({ name, xml })), settings: {
                'Test mode': runMode === 'multi' ? 'Disjoint fixed-window sessions' : 'Single session',
                ...(batch ? { 'Ticks per session window': String(batch.windowTicks), 'Complete sessions': String(batch.sessions.length), 'Excluded tail ticks': String(batch.excludedTailTicks) } : {}),
                'Strategy source': mode === 'workspace' ? 'Captured Bot Builder workspace' : 'Baseline: strict Over 2',
                'Market': marketName(symbol), 'Currency': currency,
                'Starting balance': money(cents(balance)),
                [dynamicStake ? 'Reference stake' : 'Fixed stake']: money(referenceStake),
                'Stake mode': dynamicStake ? 'Variable (scaled reference pricing)' : 'Fixed',
                'Loss limit': money(cents(maxLoss)), 'Trade cap': maxTrades,
                'Contract duration (ticks)': String(durationTicks),
                'Purchase delay (ticks)': purchaseDelay,
                'Post-settlement cooldown (ticks)': settlementCooldown,
                'Execution model': directionalEntry ? 'Modeled entry spot next observed tick after purchase; expiry duration ticks after entry spot; strict price comparison' : 'Frozen decision, delayed purchase, final tick settlement; sequential trades',
                'Full market prices': hasPrices ? 'Available' : 'Unavailable (digit-only dataset)',
                'Candle indicators': mode === 'workspace' && workspaceBot?.indicatorSpecs?.length ? JSON.stringify(workspaceBot.indicatorSpecs) : 'None for primary bot',
                'Candle model': 'Completed UTC-aligned candles only; no incomplete or future candles; each period/session warms up independently',
                'Additional modeled markup': markup + '%',
                'Holdout validation': validation ? validation.holdoutPercent + '% latest chronological ticks; primary bot only' : 'Disabled',
                ...(validation ? { 'Development ticks': String(validation.development.tickCount), 'Holdout ticks': String(validation.holdout.tickCount), 'Holdout start (UTC)': new Date(validation.holdout.firstEpoch * 1000).toISOString() } : {}),
                'Compared strategies': strategyRows ? String(strategyRows.length) : 'Disabled',
                'Cost comparison': comparison ? 'Reference quote versus ' + markup + '% additional modeled payout deduction' : 'Disabled',
                'Pricing source': quoteTime ? 'Current Deriv quotes at ' + quoteTime : 'Manual scenario assumptions',
                'Dataset': source, 'Ticks': ticks.length.toLocaleString(),
                'Dataset start (UTC)': new Date(ticks[0].epoch * 1000).toISOString(),
                'Dataset end (UTC)': new Date(ticks[ticks.length - 1].epoch * 1000).toISOString(),
                ...Object.fromEntries(Object.entries(grossInputs).map(([key, value]) => ['Gross reference payout ' + key, money(value)])),
            } });
            setResult(report);
            setMultiResult(batch);
            setCostComparison(comparison);
            setStrategyComparison(strategyRows);
            setHoldoutReport(validation);
            setQuotes(pricing);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Backtest failed');
        }
    };
    const exportSnapshot = () => {
        if (!snapshot) return;
        const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'bot-tester-configuration.json';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const fields = [
        ['Starting balance (' + currency + ')', balance, setBalance],
        [(dynamicStake ? 'Reference stake for pricing' : 'Fixed stake') + ' (' + currency + ')', stake, setStake],
        ['Additional scenario markup (%)', markup, setMarkup],
        ['Session loss limit (' + currency + ')', maxLoss, setMaxLoss],
        [runMode === 'multi' ? 'Maximum trades per session' : 'Maximum trades', maxTrades, setMaxTrades],
    ] as const;
    return <>
        <button type='button' className='toolbar__btn' onClick={openTester}>Test Bot</button>
        {open && createPortal(
            <dialog ref={dialog} className='bot-tester' aria-labelledby='bt-title' onClose={close} onCancel={close}>
                <div className='bt-shell'>
                    <header className='bt-header'>
                        <div><p className='bt-eyebrow'>Research workspace</p><h2 id='bt-title'>Bot Tester</h2><p className='bt-muted'>{marketName(symbol)} · {directionalEntry ? 'Rise/Fall' : 'Digit contracts'}</p></div>
                        <div className='bt-header-actions'><span className='bt-badge'>Virtual funds only</span><button type='button' aria-label='Close bot tester' onClick={close}>Close ×</button></div>
                    </header>
                    <div className='bt-body'>
                        <aside className='bt-config' aria-label='Test configuration'>
                            <section className='bt-card'>
                                <h3><span className='bt-step'>1</span>Strategy</h3>
                                <label className='bt-field'>Bot source <select value={mode} disabled={busy} onChange={e => {
                                    const selected = e.target.value === 'workspace' ? 'workspace' : 'baseline';
                                    setMode(selected); invalidate(); setComparisonBots([]); setPayoutInputs({}); setQuoteTime(null);
                                    if (selected === 'workspace') captureWorkspace(); else setStake('1');
                                }}><option value='workspace'>Current Bot Builder workspace</option><option value='baseline'>Baseline: strict Over 2</option></select></label>
                                {mode === 'workspace' && <>
                                    <button type='button' disabled={busy} onClick={captureWorkspace}>Reload workspace</button>
                                    {workspaceBot?.indicatorSpecs?.length ? <p className='bt-muted'>Candle analysis: {workspaceBot.indicatorSpecs.map(spec => spec.kind.toUpperCase() + ' (' + spec.interval + 's)').join(', ')}. Requires full market prices and enough complete candles in every session; trading waits for all indicators to warm up.</p> : null}
                                    {workspaceBot && <p className='bt-muted'>Loaded: {marketName(workspaceBot.symbol)} · {workspaceBot.dynamicPrediction ? 'Variable prediction' : workspaceBot.contracts.map(digitContractLabel).join(' / ')} · {workspaceBot.stakeCents === null ? 'Variable stake' : money(workspaceBot.stakeCents) + ' stake'} · {workspaceBot.durationTicks} tick(s)</p>}
                                    {workspaceError && <p className='bt-error' role='alert'>{workspaceError}</p>}
                                    <p className='bt-muted'>Import XML bots in Bot Builder first, then reload the workspace here. Supported: 1–10 tick digit contracts and strict Rise/Fall with supported numeric variables and conditions. Supports completed-candle SMA, EMA, RSI, Bollinger Bands and legacy last MACD array value. Other indicator blocks and Allow Equals remain unsupported.</p>
                                </>}
                            </section>
                            <section className='bt-card'>
                                <h3><span className='bt-step'>2</span>Market data</h3>
                                <div className='bt-data'><strong>{ticks.length.toLocaleString()} <span style={{fontSize:12}}>ticks</span></strong><p className='bt-muted'>{source || 'No dataset loaded'}</p>{ticks.length > 1 && <p className='bt-muted'>Up to {Math.floor((ticks.length - 1) / (durationTicks + Number(directionalEntry))).toLocaleString()} settlements at zero delay</p>}</div>
                                {ticks.length > 0 && !matchingData && <p className='bt-error' role='alert'>Dataset belongs to a different market. Download or import {marketName(symbol)} ticks.</p>}
                                <label className='bt-field'>History size <select disabled={busy} value={historyCount} onChange={e => setHistoryCount(Number(e.target.value))}>
                                    {[1000, 10000, 100000, 1000000].map(count => <option key={count} value={count}>{count.toLocaleString()} ticks</option>)}
                                </select></label>
                                <button type='button' disabled={busy} onClick={() => void loadHistory()}>Download Deriv history</button>
                                <div className='bt-actions'><button type='button' disabled={busy} onClick={() => void restoreHistory()}>Load saved history</button><button type='button' disabled={busy} onClick={() => void clearHistoryCache()}>Clear saved history</button></div>
                                <p className='bt-muted'>Completed direct downloads are saved locally by market and tick count. Choose the same history size to restore it after refreshing. Download again for fresh data.</p>
                                {cacheStatus && <p className='bt-muted' role='status'>{cacheStatus}</p>}
                                {cacheBusy && <p className='bt-muted' role='status'>Working with local history storage…</p>}
                                <div className='bt-actions'>
                                    <label className='bt-file'>Import CSV<input aria-label='Import historical tick CSV' type='file' accept='.csv,text/csv' disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void importFile(file); }} /></label>
                                    <button type='button' disabled={busy || ticks.length < 2} onClick={exportCsv}>Export CSV</button>
                                </div>
                                <p className='bt-muted'>Download actual {marketName(symbol)} ticks directly from Deriv, or import a previously exported dataset. CSV format: epoch,digit,price or legacy epoch,digit. {hasPrices ? 'Full prices available.' : 'Digit-only history cannot test Rise/Fall.'}</p>
                                {busy && !quoteLoading && !cacheBusy && <><progress className='bt-progress' value={loadedCount} max={historyCount}/><p role='status' className='bt-muted'>Loading data… {loadedCount.toLocaleString()} / {historyCount.toLocaleString()}</p><button type='button' onClick={cancel}>Cancel</button></>}
                            </section>
                            <section className='bt-card'>
                                <h3><span className='bt-step'>3</span>Simulation settings</h3>
                                <label className='bt-field'>Test mode<select value={runMode} disabled={busy} onChange={e => { setRunMode(e.target.value === 'multi' ? 'multi' : 'single'); invalidate(); }}><option value='single'>Single session</option><option value='multi'>Multiple sessions</option></select></label>
                                {runMode === 'multi' && <><label className='bt-field'>Ticks per session window<input inputMode='numeric' value={windowTicks} disabled={busy} onChange={e => { setWindowTicks(e.target.value); invalidate(); }}/></label><p className='bt-muted'>{Number.isSafeInteger(Number(windowTicks)) && Number(windowTicks) >= 2 ? Math.floor(ticks.length / Number(windowTicks)).toLocaleString() : '—'} complete chronological windows. Starting balance, variables, loss limit and trade cap reset each session. Internal bot rules still apply.</p></>}
                                <label className='bt-field'>Contract duration (ticks)<select value={durationTicks} disabled={busy || mode === 'workspace'} onChange={e => { setBaselineDuration(Number(e.target.value)); setComparisonBots([]); setPayoutInputs({}); setQuoteTime(null); invalidate(); }}>{Array.from({ length: 10 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></label>
                                <p className='bt-muted'>Workspace mode uses the bot's fixed tick duration. The API may reject durations unavailable for a given contract or market.</p>
                                <div className='bt-fields'>
                                    <label className='bt-field'>Purchase delay (ticks)<input type='number' min='0' max='100' step='1' value={purchaseDelay} disabled={busy} onChange={e => { setPurchaseDelay(e.target.value); invalidate(); }}/></label>
                                    <label className='bt-field'>Post-settlement cooldown (ticks)<input type='number' min='0' max='100' step='1' value={settlementCooldown} disabled={busy} onChange={e => { setSettlementCooldown(e.target.value); invalidate(); }}/></label>
                                </div>
                                <p className='bt-muted'>Zero delays reproduce the original replay. One tick on this market is normally {tickInterval(symbol)} second(s). The original decision is frozen until modeled purchase. {directionalEntry ? 'Rise/Fall uses the next tick as entry spot and compares price after the duration; timing is a replay assumption.' : 'Digits settle on the final tick of the configured duration.'} These are deterministic latency scenarios, not measured live execution times.</p>
                                <label className='bt-field'>Market<select value={symbol} disabled={busy || mode === 'workspace'} onChange={e => { if (isTesterSymbol(e.target.value)) { setBaselineSymbol(e.target.value); setComparisonBots([]); setPayoutInputs({}); setQuoteTime(null); invalidate(); } }}>{Object.entries(TESTER_MARKETS).map(([code, market]) => <option key={code} value={code}>{market.name}</option>)}</select></label>
                                <p className='bt-muted'>Workspace mode follows the bot market. Quote and history availability depends on Deriv; unavailable contracts are reported rather than substituted.</p>
                                <label className='bt-field'>Account currency<select value={currency} disabled={busy || mode === 'workspace'} onChange={e => { setBaselineCurrency(e.target.value === 'AUD' ? 'AUD' : 'USD'); setComparisonBots([]); setPayoutInputs({}); setQuoteTime(null); invalidate(); }}><option value='USD'>USD — US dollar</option><option value='AUD'>AUD — Australian dollar</option></select></label>
                                <p className='bt-muted'>{mode === 'workspace' ? 'Currency follows the current account used by the Bot Builder.' : 'Choose the denomination for the baseline.'} All monetary inputs and results use this currency; no conversion is applied.</p>
                                <div className='bt-fields'>{fields.map(([label, value, setter]) => <label className='bt-field' key={label}>{label}
                                    <input inputMode='decimal' disabled={busy || (mode === 'workspace' && (label.startsWith('Fixed stake') || label.startsWith('Reference stake for pricing')))} value={value} onChange={e => { setter(e.target.value); if (label.startsWith('Fixed stake') || label.startsWith('Reference stake for pricing')) { setComparisonBots([]); setPayoutInputs({}); setQuoteTime(null); } invalidate(); }} />
                                </label>)}</div>
                                <label className='bt-actions'><input type='checkbox' checked={compareCosts} disabled={busy} onChange={e => { setCompareCosts(e.target.checked); invalidate(); }}/> Compare customer returns against 0% additional markup</label>
                                <p className='bt-muted'>Optional: rerun with the same history and risk settings using the reference payouts without an extra modeled deduction. Reference quotes may already include trading costs.</p>
                                <h4>Chronological holdout validation (optional)</h4>
                                <label className='bt-actions'><input type='checkbox' checked={validateHoldout} disabled={busy} onChange={e => { setValidateHoldout(e.target.checked); invalidate(); }}/> Evaluate earlier and later historical periods separately</label>
                                {validateHoldout && <label className='bt-field'>Latest ticks reserved for holdout (%)<input type='number' min='10' max='50' step='1' value={holdoutPercent} disabled={busy} onChange={e => { setHoldoutPercent(e.target.value); invalidate(); }}/></label>}
                                <p className='bt-muted'>Primary bot only. Fix the bot and its settings before inspecting the later period. This split does not train or optimize a strategy and cannot establish that the holdout was previously unseen. Repeated tuning against it invalidates its out-of-sample role.</p>
                                <h4>Strategy comparison (optional)</h4>
                                <p className='bt-muted'>Compare the primary bot with up to four additional XML bots using the same history, currency, settlement family, duration, stake mode, pricing and external risk settings. Each bot retains its own internal rules.</p>
                                <label className='bt-file'>Add comparison bot XML<input aria-label='Add comparison bot XML' type='file' accept='.xml,text/xml,application/xml' disabled={busy || comparisonBots.length >= MAX_COMPARISON_BOTS || (mode === 'workspace' && !workspaceBot)} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void importComparisonBot(file); }}/></label>
                                {comparisonBots.map((item, index) => <div key={index} className='bt-card-header'><span>{item.name}</span><button type='button' disabled={busy} onClick={() => removeComparisonBot(index)}>Remove</button></div>)}
                                {comparisonBots.length > 0 && <p className='bt-muted'>Fetch payouts again for all required contracts. Full trade journal remains available for the primary bot only.</p>}
                                <h4>Payout references · required</h4>
                                <button type='button' disabled={busy || (mode === 'workspace' && !workspaceBot) || !Number.isSafeInteger(referenceStake) || referenceStake < 1} onClick={() => void loadQuotes()}>{quoteLoading ? 'Retrieving prices…' : 'Fetch current Deriv payouts'}</button>
                                {quoteLoading && <button type='button' onClick={cancel}>Cancel quote request</button>}
                                {quoteTime && <p className='bt-muted' role='status'>Current Deriv reference quotes retrieved {quoteTime}. Additional markup reset to 0% to avoid automatically double-counting fees.</p>}
                                <p className='bt-muted'>Fetch current quotes or manually enter full winning payouts (stake included). Tick history does not contain historical contract prices. Additional scenario markup is hypothetical, not a verified commission. {dynamicStake ? 'Use a 1 ' + currency + ' reference stake; proportional scaling is assumed.' : ''} {dynamicPrediction ? 'Fill the contracts used by the bot; missing required prices stop the test.' : ''}</p>
                                <div className='bt-fields'>{activeContracts.map(contract => {
                                    const key = contractKey(contract);
                                    return <label className='bt-field' key={key}>{contractLabel(contract)} ({currency})
                                        <input inputMode='decimal' disabled={busy} placeholder={'Gross payout (' + currency + ')'} value={payoutInputs[key] ?? ''} onChange={e => {
                                            const value = e.target.value;
                                            setPayoutInputs(previous => ({ ...previous, [key]: value })); setQuoteTime(null); invalidate();
                                        }}/>
                                    </label>;
                                })}</div>
                            </section>
                        </aside>
                        <main className='bt-results' aria-label='Historical test results'>
                            <div className='bt-card-header'><div><p className='bt-eyebrow'>Performance overview</p><h3>Historical simulation</h3></div><span className='bt-badge'>{result || multiResult ? 'Test complete' : setupIssue ? 'Setup required' : 'Ready to run'}</span></div>
                            {error && <p role='alert' className='bt-error'>{error}</p>}
                            {multiResult ? <MultiSessionReport report={multiResult} currency={currency}/> : <div className='bt-metrics'>
                                <Metric label='Closing balance' value={result ? money(result.closingBalanceCents) : '—'}/>
                                <Metric label='Net profit / loss' value={result ? money(result.profitCents) : '—'} tone={result ? result.profitCents >= 0 ? 'positive' : 'negative' : undefined}/>
                                <Metric label='Win rate' value={result?.winRate != null ? (result.winRate * 100).toFixed(2) + '%' : '—'}/>
                                <Metric label='Completed trades' value={result ? result.completed.toLocaleString() : '—'}/>
                                <Metric label='Maximum drawdown' value={result ? money(result.maxDrawdownCents) : '—'}/>
                                <Metric label='Estimated markup' value={result ? money(result.estimatedMarkupCents) : '—'}/>
                            </div>}
                            {result ? <>
                                <section className='bt-card'><div className='bt-card-header'><h3>Equity curve</h3><span className='bt-badge'>{result.stopReason.replace(/_/g, ' ')}</span></div><BalanceChart result={result} currency={currency}/></section>
                                <section className='bt-card' aria-live='polite'><h3>Session statistics</h3><dl className='bt-detail'>
                                    {[
                                        ['Wins / losses', result.wins + ' / ' + result.losses],
                                        ['Turnover', money(result.turnoverCents)],
                                        ['Largest stake', money(result.largestStakeCents)],
                                        ['Highest balance', money(result.highestBalanceCents)],
                                        ['Lowest balance', money(result.lowestBalanceCents)],
                                        ['Longest loss streak', String(result.longestLossStreak)],
                                        ['Longest win streak', String(result.longestWinStreak)],
                                        ['Gross trading profit', money(result.grossProfitCents)],
                                        ['Gross trading loss', money(result.grossLossCents)],
                                        ['Profit factor', result.profitFactor === null ? (result.grossProfitCents > 0 ? '∞ (no losses)' : '—') : result.profitFactor.toFixed(3)],
                                        ['Average P/L per trade', result.averageProfitCents === null ? '—' : (result.averageProfitCents / 100).toFixed(4) + ' ' + currency],
                                        ['Maximum drawdown (%)', (result.maxDrawdownRatio * 100).toFixed(2) + '%'],
                                        ['Simulated elapsed time', result.elapsedSeconds === null ? '—' : formatDuration(result.elapsedSeconds)],
                                        ['Contract duration', result.durationTicks + ' ticks'],
                                        ['Purchase delay', result.purchaseDelayTicks + ' ticks'],
                                        ['Post-settlement cooldown', result.settlementCooldownTicks + ' ticks'],
                                        ['First decision (UTC)', result.firstEntryEpoch === null ? '—' : new Date(result.firstEntryEpoch * 1000).toISOString()],
                                        ['Stop reason', result.stopReason.replace(/_/g, ' ')],
                                        ['Last settlement (UTC)', result.lastSettlementEpoch === null ? '—' : new Date(result.lastSettlementEpoch * 1000).toISOString()],
                                    ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                                </dl></section>
                                {quotes && <section className='bt-card'><h3>Contract breakdown</h3><div className='bt-table'><table><thead><tr><th>Contract</th><th>Trades</th><th>Wins</th><th>Losses</th><th>Win rate</th><th>P/L</th><th>Turnover</th><th>{dynamicStake ? 'Reference net payout' : 'Net payout'}</th><th>Break-even*</th></tr></thead><tbody>
                                    {Object.entries(quotes).map(([key, quote]) => <tr key={key}><td>{digitContractKeyLabel(key)}</td><td>{result.contractCounts[key] ?? 0}</td><td>{result.contractPerformance[key]?.wins ?? 0}</td><td>{result.contractPerformance[key]?.losses ?? 0}</td><td>{result.contractPerformance[key]?.trades ? (100 * result.contractPerformance[key].wins / result.contractPerformance[key].trades).toFixed(2) + '%' : '—'}</td><td>{money(result.contractPerformance[key]?.profitCents ?? 0)}</td><td>{money(result.contractTurnoverCents[key] ?? 0)}</td><td>{money(quote.netPayoutCents)}</td><td>{(quote.breakEvenProbability * 100).toFixed(2)}%</td></tr>)}
                                </tbody></table></div><p className='bt-muted'>*Scenario-based break-even rate{dynamicStake ? ' at the 1 ' + currency + ' reference stake' : ''}.</p></section>}
                                <TradeJournal rows={result.journal} currency={currency}/>
                            </> : multiResult ? null : <section className='bt-card bt-empty'><h3>Equity curve</h3><p className='bt-muted'>{setupIssue || 'Configuration ready. Run a test to see the virtual account balance over time.'}</p>{(!matchingData || ticks.length < 2) && <button type='button' disabled={busy} onClick={() => void loadHistory()}>Download Deriv history</button>}</section>}
                            {holdoutReport && <HoldoutValidationReport report={holdoutReport} currency={currency}/>}
                            {strategyComparison && <StrategyComparisonReport rows={strategyComparison} currency={currency}/>}
                            {costComparison && <CostComparisonReport comparison={costComparison} currency={currency}/>}
                            {snapshot && <section className='bt-card'><div className='bt-card-header'><h3>Test configuration snapshot</h3><button type='button' onClick={exportSnapshot}>Export configuration</button></div><dl className='bt-detail'>{Object.entries(snapshot.settings).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl><p className='bt-muted'>Captured at run time; the export includes the captured bot XML when applicable. Prices are reference estimates.</p></section>}
                            {matchingData && ticks.length > 1 && <section className='bt-card'><div className='bt-card-header'><h3>Digit distribution</h3><span className='bt-badge'>Over 2 frequency: {(100 * distribution.slice(3).reduce((a,b) => a+b,0) / ticks.length).toFixed(2)}%</span></div>
                                <div className='bt-distribution' role='img' aria-label={'Digit counts: ' + distribution.map((count,digit) => digit + ': ' + count).join(', ')}>
                                    {distribution.map((count,digit) => <div className='bt-bar' key={digit}><span>{(100*count/ticks.length).toFixed(1)}%</span><div className='bt-bar-track'><div className='bt-bar-fill' style={{ height: (100 * count / Math.max(1,...distribution)) + '%' }}/></div><strong>{digit}</strong></div>)}
                                </div>
                                <p className='bt-muted'>{new Date(ticks[0].epoch * 1000).toISOString()} – {new Date(ticks[ticks.length-1].epoch * 1000).toISOString()}. Observed frequencies are not trade win rates or predictions.</p>
                            </section>}
                            <p className='bt-muted'>Historical replay uses virtual funds, configurable modeled delays and contract-specific settlement assumptions. Financial results use {quoteTime ? 'current Deriv reference quotes' : 'manual scenario quotes'} and optional additional modeled markup, not historical contract pricing or actual paid commissions. Imported CSV provenance is not verified. Direct downloads and locally restored copies of those downloads are identified separately from imported CSV.</p>
                        </main>
                    </div>
                    <footer className='bt-footer'><div role='status' style={{minWidth:0}}><p className='bt-muted'>{ticks.length.toLocaleString()} ticks loaded · No live orders</p><p className={setupIssue || error ? 'bt-error' : 'bt-muted'}>{error || setupIssue || 'Ready to run historical test'}</p></div><button className='bt-primary' type='button' disabled={busy} onClick={run}>{runMode === 'multi' ? 'Run multi-session test' : 'Run historical test'}</button></footer>
                </div>
            </dialog>, document.body)}
    </>;
}

function formatDuration(seconds: number) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds % 3600 / 60);
    return (hours ? hours + 'h ' : '') + minutes + 'm ' + (seconds % 60) + 's';
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: 'positive' | 'negative' }) {
    return <div className='bt-metric'><span>{label}</span><strong className={tone ? 'bt-' + tone : undefined}>{value}</strong></div>;
}

function BalanceChart({ result, currency }: { result: BacktestResult; currency: TesterCurrency }) {
    const money = (amount: number) => formatMoney(amount, currency);
    const { balanceHistory, highestBalanceCents, lowestBalanceCents, completed } = result;
    const span = Math.max(1, highestBalanceCents - lowestBalanceCents);
    const x = (trade: number) => 12 + trade / Math.max(1, completed) * 576;
    const y = (balance: number) => 12 + (highestBalanceCents - balance) / span * 156;
    const points = balanceHistory.map(point => x(point.trade) + ',' + y(point.balanceCents)).join(' ');
    return <figure className='bt-chart'>
        <figcaption className='bt-muted'>Virtual balance by completed trade · sampled for large tests</figcaption>
        <svg viewBox='0 0 600 180' style={{ width: '100%', height: 'auto' }} role='img' aria-label={'Balance from ' + money(balanceHistory[0].balanceCents) + ' to ' + money(result.closingBalanceCents)}>
            <line x1='12' x2='588' y1={y(balanceHistory[0].balanceCents)} y2={y(balanceHistory[0].balanceCents)} stroke='currentColor' strokeDasharray='5 4' opacity='0.4' />
            <polyline points={points} fill='none' stroke='currentColor' strokeWidth='2' strokeLinejoin='round' />
            <circle cx={x(completed)} cy={y(result.closingBalanceCents)} r='4' fill='currentColor' />
        </svg>
        <div className='bt-chart-axis'><span>Start: {money(balanceHistory[0].balanceCents)}</span><span>Trade {completed}: {money(result.closingBalanceCents)}</span></div>
    </figure>;
}

function CostComparisonReport({ comparison, currency }: { comparison: CostComparison; currency: TesterCurrency }) {
    const { baseline, configured, additionalBasisPoints } = comparison;
    const money = (cents: number) => formatMoney(cents, currency);
    const perTrade = (cents: number | null) => cents === null ? '—' : (cents / 100).toFixed(4) + ' ' + currency;
    const pct = (value: number | null) => value === null ? '—' : (value * 100).toFixed(2) + '%';
    const sessionPct = (value: number, sessions: number) => pct(value / sessions);
    const rows = [
        ['Net P/L (sum across sessions)', money(baseline.profitCents), money(configured.profitCents)],
        ['Average session P/L', money(baseline.averageSessionProfitCents), money(configured.averageSessionProfitCents)],
        ['Average P/L per trade', perTrade(baseline.averageTradeProfitCents), perTrade(configured.averageTradeProfitCents)],
        ['Observed win rate', pct(baseline.winRate), pct(configured.winRate)],
        ['Profitable sessions', sessionPct(baseline.profitableSessions, baseline.sessions), sessionPct(configured.profitableSessions, configured.sessions)],
        ['Worst drawdown', pct(baseline.worstDrawdownRatio), pct(configured.worstDrawdownRatio)],
        ['Loss-limit stops', String(baseline.lossLimitStops), String(configured.lossLimitStops)],
        ['Insufficient-balance stops', String(baseline.insufficientBalanceStops), String(configured.insufficientBalanceStops)],
    ];
    return <section className='bt-card'>
        <h3>Trading cost impact on customer returns</h3>
        <div className='bt-table'><table><thead><tr><th>Metric</th><th>Reference (0% extra)</th><th>{additionalBasisPoints / 100}% additional modeled markup</th></tr></thead>
            <tbody>{rows.map(([label, base, selected]) => <tr key={label}><td>{label}</td><td>{base}</td><td>{selected}</td></tr>)}</tbody></table></div>
        <p className='bt-muted'>Difference in average session P/L (configured minus reference): {money(configured.averageSessionProfitCents - baseline.averageSessionProfitCents)}. Each scenario replays the same chronological windows, with fresh balances and identical strategy, timing and risk limits. Profit-sensitive decisions and stops can diverge, so this difference is not an isolated fee total. Neither scenario is historical contract pricing or verified commission revenue.</p>
    </section>;
}

function StrategyComparisonReport({ rows, currency }: { rows: StrategyComparisonRow[]; currency: TesterCurrency }) {
    const money = (cents: number) => formatMoney(cents, currency);
    const pct = (value: number | null) => value === null ? '—' : (value * 100).toFixed(2) + '%';
    const exportRows = () => {
        const columns = ['strategy', 'currency', 'sessions', 'trades', 'wins', 'losses', 'net_pl', 'average_session_pl', 'average_trade_pl', 'win_rate_pct', 'profitable_sessions', 'worst_drawdown_pct', 'loss_limit_stops', 'insufficient_balance_stops'];
        // Spreadsheet-safe strategy names, including user-supplied file names.
        const safeName = (name: string) => '"' + ("'" + name).replace(/"/g, '""') + '"';
        const lines = rows.map(row => [safeName(row.name), currency, row.sessions, row.trades, row.wins, row.losses, (row.profitCents / 100).toFixed(2), (row.averageSessionProfitCents / 100).toFixed(4), row.averageTradeProfitCents === null ? '' : (row.averageTradeProfitCents / 100).toFixed(4), row.winRate === null ? '' : (row.winRate * 100).toFixed(4), row.profitableSessions, (row.worstDrawdownRatio * 100).toFixed(4), row.lossLimitStops, row.insufficientBalanceStops].join(','));
        const url = URL.createObjectURL(new Blob([columns.join(',') + '\n' + lines.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' }));
        const anchor = document.createElement('a');
        anchor.href = url; anchor.download = 'bot-tester-strategy-comparison.csv'; anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    return <section className='bt-card'>
        <div className='bt-card-header'><h3>Strategy comparison</h3><button type='button' onClick={exportRows}>Export comparison CSV</button></div>
        <div className='bt-table'><table><thead><tr><th>Strategy</th><th>Sessions</th><th>Trades</th><th>Win rate</th><th>Net P/L</th><th>Average session P/L</th><th>P/L per trade</th><th>Profitable sessions</th><th>Worst drawdown</th><th>Loss-limit stops</th><th>Insufficient-balance stops</th></tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}><td>{row.name}</td><td>{row.sessions}</td><td>{row.trades}</td><td>{pct(row.winRate)}</td><td className={row.profitCents < 0 ? 'bt-negative' : row.profitCents > 0 ? 'bt-positive' : undefined}>{money(row.profitCents)}</td><td>{money(row.averageSessionProfitCents)}</td><td>{row.averageTradeProfitCents === null ? '—' : (row.averageTradeProfitCents / 100).toFixed(4) + ' ' + currency}</td><td>{pct(row.profitableSessions / row.sessions)}</td><td>{pct(row.worstDrawdownRatio)}</td><td>{row.lossLimitStops}</td><td>{row.insufficientBalanceStops}</td></tr>)}</tbody></table></div>
        <p className='bt-muted'>Each strategy is independently replayed on the same chronological data and external risk limits. Internal rules can produce different trade counts and stopping times. Variable-stake prices use the existing reference scaling assumption. These historical outcomes do not establish future profitability.</p>
    </section>;
}

function HoldoutValidationReport({ report, currency }: { report: HoldoutReport; currency: TesterCurrency }) {
    const { development, holdout, holdoutPercent } = report;
    const money = (value: number) => formatMoney(value, currency);
    const pct = (value: number | null) => value === null ? '—' : (value * 100).toFixed(2) + '%';
    const tradeProfit = (value: number | null) => value === null ? '—' : (value / 100).toFixed(4) + ' ' + currency;
    const utc = (epoch: number) => new Date(epoch * 1000).toISOString();
    const rows = [
        ['Period start (UTC)', utc(development.firstEpoch), utc(holdout.firstEpoch)],
        ['Period end (UTC)', utc(development.lastEpoch), utc(holdout.lastEpoch)],
        ['Historical ticks', development.tickCount.toLocaleString(), holdout.tickCount.toLocaleString()],
        ['Excluded incomplete window ticks', String(development.excludedTailTicks), String(holdout.excludedTailTicks)],
        ['Sessions', String(development.sessions), String(holdout.sessions)],
        ['Completed trades', development.trades.toLocaleString(), holdout.trades.toLocaleString()],
        ['Win rate', pct(development.winRate), pct(holdout.winRate)],
        ['Net P/L (sum across sessions)', money(development.profitCents), money(holdout.profitCents)],
        ['Average session P/L', money(development.averageSessionProfitCents), money(holdout.averageSessionProfitCents)],
        ['Average P/L per trade', tradeProfit(development.averageTradeProfitCents), tradeProfit(holdout.averageTradeProfitCents)],
        ['Profitable sessions', pct(development.profitableSessions / development.sessions), pct(holdout.profitableSessions / holdout.sessions)],
        ['Worst drawdown', pct(development.worstDrawdownRatio), pct(holdout.worstDrawdownRatio)],
        ['Loss-limit stops', String(development.lossLimitStops), String(holdout.lossLimitStops)],
        ['Insufficient-balance stops', String(development.insufficientBalanceStops), String(holdout.insufficientBalanceStops)],
    ];
    const exportReport = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify({ currency, ...report }, null, 2)], { type: 'application/json' }));
        const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'bot-tester-holdout-validation.json'; anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    return <section className='bt-card'>
        <div className='bt-card-header'><h3>Chronological holdout validation</h3><button type='button' onClick={exportReport}>Export validation JSON</button></div>
        <div className='bt-table'><table><thead><tr><th>Metric</th><th>Earlier {100 - holdoutPercent}%</th><th>Later {holdoutPercent}% (holdout)</th></tr></thead>
            <tbody>{rows.map(([label, earlier, later]) => <tr key={label}><td>{label}</td><td>{earlier}</td><td>{later}</td></tr>)}</tbody>
        </table></div>
        <p className='bt-muted'>Both periods replay the same frozen primary strategy and pricing assumptions from fresh balances and variables. No trade crosses the split boundary. {report.windowTicks ? 'Each period uses equal-size session windows; incomplete tails are excluded.' : 'Each period is a separate single session; lengths and trade counts can differ.'} Compare per-trade returns alongside sample sizes and drawdown. The main dashboard still evaluates the full loaded history, not an independent validation set. A genuine holdout must not be used for strategy selection or repeated tuning, and historical performance does not establish future profitability.</p>
    </section>;
}
