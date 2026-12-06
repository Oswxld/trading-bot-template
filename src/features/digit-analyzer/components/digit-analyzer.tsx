import { useContext, useMemo, useState } from 'react';
import { isAdminTestRequested } from '@/services/admin-test-kit';
import { AnalysisSimulationContext } from './analysis-simulation-access';
import PaperAnalysisTrader from './paper-analysis-trader';
import { countDigitFrequencies } from '../services/digit-frequency';
import { calculateDigitPercentages } from '../services/digit-percentages';
import { calculateDigitParity } from '../services/digit-parity';
import { calculateDigitOverUnder } from '../services/digit-over-under';
import { calculateDigitMatchesDiffers } from '../services/digit-matches-differs';
import { calculateDigitPatternScores } from '../services/digit-pattern-score';
import { detectDigitPatternLeaders } from '../services/digit-pattern-leaders';
import { calculateNextDigitPrediction } from '../services/next-digit-transition';
import { useMarketCatalog } from '../hooks/use-market-catalog';
import { useLiveTicks } from '../hooks/use-live-ticks';
import { useMarketRecovery } from '../hooks/use-market-recovery';
import type { AnalyzerSampleSize } from '../types/digit-analyzer.types';
import AnalyzerControls from './analyzer-controls';
import AnalyzerHeader from './analyzer-header';
import CurrentTick from './current-tick';
import DigitDistribution from './digit-distribution';
import DigitPatternScores from './digit-pattern-scores';
import NextDigitPredictionPanel from './next-digit-prediction';
import NextDigitTrader from './next-digit-trader';
import {isSameTickMarket} from '../services/next-digit-session.mjs';
import OverUnderTrader from './over-under-trader';
import OutcomeStatistics from './outcome-statistics';
import RecentTicks from './recent-ticks';
import '../styles/digit-analyzer.scss';
import '../styles/quant-terminal.scss';

/**
 * Chunk 5.6: derive every displayed distribution and outcome from the SAME
 * bounded, synchronized historical + live rolling sample. Observed statistics
 * describe past ticks; they are not predictive trading probabilities.
 */
const DigitAnalyzer = ({ readOnly = false }: { readOnly?: boolean }) => {
    const paperOnly = useContext(AnalysisSimulationContext) || isAdminTestRequested();
    const {
        markets,
        selectedSymbol,
        selectMarket,
        connectionState,
        phase,
        error,
        reloadMarkets,
        clientRef,
    } = useMarketCatalog();
    const [sampleSize, setSampleSize] = useState<AnalyzerSampleSize>(1000);
    const {
        latestTick: rawLatestTick,
        recentTicks,
        sampleCount,
        rollingTicks,
        status: rawTickStatus,
        error: tickError,
        historyPhase,
        historyError,
    } = useLiveTicks(
        clientRef.current,
        selectedSymbol,
        phase === 'ready' && connectionState === 'live',
        sampleSize
    );
    const {recovering:marketRecovering,checkOnRun:checkMarketOnRun}=useMarketRecovery({phase,connection:connectionState,status:rawTickStatus,symbol:selectedSymbol,tickId:rawLatestTick?.id??null,reload:reloadMarkets});
    // Mask a disconnected/stalled observation until the replacement live feed arrives.
    const tickStatus=marketRecovering&&rawTickStatus==='streaming'?'subscribing':rawTickStatus;
    const latestTick=marketRecovering?null:rawLatestTick;
    const [analysisMode, setAnalysisMode] = useState<'matches' | 'over-under'>('matches');
    const [sameTickRestricted,setSameTickRestricted]=useState(false);
    const restrictMarkets=!paperOnly&&!readOnly&&sameTickRestricted;
    const selectableMarkets=restrictMarkets?markets.filter(market=>isSameTickMarket(market.symbol)):markets;
    const [selectedDigit, setSelectedDigit] = useState(5);
    const [threshold, setThreshold] = useState(5);

    // All five statistic engines consume one validated frequency histogram.
    // Control changes recalculate locally; they never restart the WebSocket.
    // With no observed ticks, keep outcome cards in their no-data state.
    const statistics = useMemo(() => {
        const frequency = countDigitFrequencies(rollingTicks);
        const distribution = calculateDigitPercentages(frequency);
        const parity = calculateDigitParity(frequency);
        const overUnder = calculateDigitOverUnder(frequency, threshold);
        const matchesDiffers = calculateDigitMatchesDiffers(frequency, selectedDigit);

        return {
            distribution,
            outcomes: distribution.hasData ? {
                even: parity.even,
                odd: parity.odd,
                over: overUnder.over,
                under: overUnder.under,
                equal: overUnder.equal,
                matches: matchesDiffers.matches,
                differs: matchesDiffers.differs,
            } : null,
        };
    }, [rollingTicks, selectedDigit, threshold]);

    // All ten scores and the top digit(s) come from the SAME live/history
    // sample as the distribution. No additional subscription, timer or
    // trading endpoint. While history is loading, do not signal a leader.
    // The market-aware engine refuses stale/wrong-symbol tick observations.
    const patternsLoading = phase === 'loading' ||
        (phase === 'ready' && historyPhase === 'loading');
    const patterns = useMemo(() => {
        if (phase !== 'ready' || connectionState !== 'live' ||
            !selectedSymbol || historyPhase === 'loading' || tickStatus === 'error') {
            return { scores: null, leaders: null };
        }
        try {
            const scores = calculateDigitPatternScores({ symbol: selectedSymbol, ticks: rollingTicks });
            return { scores, leaders: detectDigitPatternLeaders(scores) };
        } catch {
            // Invalid market observations must never produce a green winner.
            // The tick stream owns transport errors and their diagnostics.
            return { scores: null, leaders: null };
        }
    }, [connectionState, historyPhase, phase, rollingTicks, selectedSymbol, tickStatus]);

    // The next-digit panel derives its signal solely from the same verified,
    // single-market Deriv tick window as the existing digit statistics.
    const nextPrediction = useMemo(() => {
        if (phase !== 'ready' || connectionState !== 'live' || !selectedSymbol ||
            historyPhase === 'loading' || tickStatus !== 'streaming') return null;
        try {
            return calculateNextDigitPrediction(selectedSymbol, rollingTicks);
        } catch {
            return null;
        }
    }, [connectionState, historyPhase, phase, rollingTicks, selectedSymbol, tickStatus]);

    const selectedMarket = markets.find(market => market.symbol === selectedSymbol);
    const loadedCount = markets.filter(market => market.isOpen !== false).length;

    return (
        <section className='digit-analyzer' aria-labelledby='digit-analyzer-title'>
            <div className='digit-analyzer__content'>
                <AnalyzerHeader connectionState={marketRecovering?'reconnecting':connectionState} />

                <div className={`digit-analyzer__notice digit-analyzer__notice--${phase}`} role='note'>
                    <div className='digit-analyzer__notice-copy'>
                        {marketRecovering && <p role='status'>Reconnecting public market data automatically. New purchases wait for fresh verified ticks.</p>}
                        {phase === 'loading' && (
                            <p>Connecting to Deriv and loading available synthetic markets. Live ticks are not streaming yet.</p>
                        )}
                        {phase === 'ready' && (
                            <p>
                                {loadedCount} synthetic {loadedCount === 1 ? 'market' : 'markets'} available.
                                {selectedMarket ? ` Selected: ${selectedMarket.displayName}.` : ''}
                                {' '}
                                {tickStatus === 'streaming'
                                    ? 'Receiving live ticks.'
                                    : tickStatus === 'subscribing'
                                        ? 'Subscribing to live ticks...'
                                        : tickStatus === 'error'
                                            ? 'Tick stream unavailable; automatic reconnect is enabled.'
                                            : 'Preparing live market stream.'}
                            </p>
                        )}
                        {phase === 'ready' && tickStatus === 'error' && (
                            <p role='alert'>Live tick error: {tickError ?? 'Subscription failed.'}</p>
                        )}
                        {phase === 'ready' && historyPhase === 'loading' && (
                            <p>Loading the latest {sampleSize.toLocaleString()} historical ticks.</p>
                        )}
                        {phase === 'ready' && historyPhase === 'ready' && (
                            <p>Historical and live observations are synchronized into the rolling sample.</p>
                        )}
                        {phase === 'ready' && historyPhase === 'error' && (
                            <p role='alert'>
                                Historical ticks unavailable: {historyError ?? 'History request failed.'}
                                {' '}Live observations can still continue.
                            </p>
                        )}
                        {phase === 'empty' && (
                            <p>Deriv returned no currently selectable synthetic markets. Live tick streaming has not started.</p>
                        )}
                        {phase === 'error' && (
                            <p role='alert'>
                                Unable to load the Deriv market catalog: {error ?? 'Connection unavailable.'}
                            </p>
                        )}
                    </div>
                    {phase !== 'loading' && (
                        <button
                            type='button'
                            className='digit-analyzer__reload-markets'
                            onClick={reloadMarkets}
                        >
                            {phase === 'error' ? 'Retry markets' : 'Reload markets'}
                        </button>
                    )}
                </div>

                <AnalyzerControls
                    markets={selectableMarkets}
                    selectedSymbol={selectedSymbol}
                    onMarketChange={symbol=>{if(!restrictMarkets||isSameTickMarket(symbol))selectMarket(symbol);}}
                    isMarketLoading={phase === 'loading'}
                    hasMarketError={phase === 'error'}
                    sampleSize={sampleSize}
                    onSampleSizeChange={setSampleSize}
                    isPaused={false}
                />

                <div className='digit-analyzer__mode-switch' role='group' aria-label='Analysis mode'>
                    <button type='button' aria-pressed={analysisMode === 'matches'} onClick={() => setAnalysisMode('matches')}>Matches &amp; Differs</button>
                    <button type='button' aria-pressed={analysisMode === 'over-under'} onClick={() => setAnalysisMode('over-under')}>Over &amp; Under</button>
                </div>
                <div className={'quant-workspace'+(readOnly && analysisMode === 'matches'?' quant-workspace--read-only':'')}>
                <div className='quant-market'>
                <CurrentTick tick={latestTick} sampleCount={sampleCount} sampleSize={sampleSize} />
                <div className='digit-analyzer__grid'>
                    <DigitDistribution
                        counts={statistics.distribution.counts}
                        percentages={statistics.distribution.percentages}
                        totalTicks={statistics.distribution.totalTicks}
                        latestDigit={latestTick?.digit ?? null}
                    />
                    <RecentTicks ticks={recentTicks} />
                    {analysisMode === 'matches' && <>
                    <DigitPatternScores
                        scores={patterns.scores}
                        leaders={patterns.leaders}
                        isLoading={patternsLoading}
                    />
                    <OutcomeStatistics
                        outcomes={statistics.outcomes}
                        totalTicks={statistics.distribution.totalTicks}
                        threshold={threshold}
                        onThresholdChange={setThreshold}
                        selectedDigit={selectedDigit}
                        onSelectedDigitChange={setSelectedDigit}
                    />
                    </>}
                </div>
                {analysisMode === 'matches' && <NextDigitPredictionPanel prediction={nextPrediction} />}
                </div>
                {analysisMode === 'matches' ? <>
                {!readOnly && (paperOnly ? (
                    <PaperAnalysisTrader key='paper-matches' family='matches' symbol={selectedSymbol} marketName={selectedMarket?.displayName ?? selectedSymbol} ticks={rollingTicks} latestTick={latestTick} tickStatus={tickStatus} marketRecovering={marketRecovering} onRunMarketCheck={checkMarketOnRun} prediction={nextPrediction} />
                ) : (
                <NextDigitTrader
                    symbol={selectedSymbol}
                    marketName={selectedMarket?.displayName ?? selectedSymbol}
                    prediction={nextPrediction}
                    latestTick={latestTick}
                    tickStatus={tickStatus}
                    marketRecovering={marketRecovering}
                    onRunMarketCheck={checkMarketOnRun}
                    onSameTickMarketRestriction={setSameTickRestricted}
                />
                ))}

                </> : paperOnly && !readOnly ? <PaperAnalysisTrader key='paper-over-under' family='over-under' symbol={selectedSymbol} marketName={selectedMarket?.displayName ?? selectedSymbol} ticks={rollingTicks} latestTick={latestTick} tickStatus={tickStatus} marketRecovering={marketRecovering} onRunMarketCheck={checkMarketOnRun} prediction={nextPrediction} /> : <OverUnderTrader symbol={selectedSymbol} marketName={selectedMarket?.displayName ?? selectedSymbol} ticks={rollingTicks} latestTick={latestTick} tickStatus={tickStatus} marketRecovering={marketRecovering} onRunMarketCheck={checkMarketOnRun} readOnly={readOnly} onSameTickMarketRestriction={setSameTickRestricted} />}
                </div>
                <p className='digit-analyzer__disclaimer'>
                    Historical digit frequencies describe past ticks and do not guarantee future outcomes.
                </p>
            </div>
        </section>
    );
};

export default DigitAnalyzer;
