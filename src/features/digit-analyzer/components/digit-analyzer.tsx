import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IDLE_WORKSPACE_SESSION, type WorkspaceSession } from './analysis-workspace-session';
import { AnalysisSimulationContext } from './analysis-simulation-access';
import PaperAnalysisTrader from './paper-analysis-trader';
import RecoverySettings from './recovery-settings';
import StakeSizingSettings from './stake-sizing-settings';
import {defaultStakeSizing} from '../services/stake-sizing';
import type {AdvancedSettings} from '../services/advanced-session-settings';
import {defaultAdvancedSettings} from '../services/advanced-session-settings';
import {defaultRecoveryConfig} from '../services/recovery-config';
import { countDigitFrequencies } from '../services/digit-frequency';
import { calculateDigitPercentages } from '../services/digit-percentages';
import { calculateDigitParity } from '../services/digit-parity';
import { calculateDigitOverUnder } from '../services/digit-over-under';
import { calculateDigitMatchesDiffers } from '../services/digit-matches-differs';
import { calculateNextDigitPrediction } from '../services/next-digit-transition';
import { useMarketCatalog } from '../hooks/use-market-catalog';
import { useLiveTicks } from '../hooks/use-live-ticks';
import { useMarketRecovery } from '../hooks/use-market-recovery';
import type { AnalyzerSampleSize } from '../types/digit-analyzer.types';
import AnalysisMarketHeader from './analysis-market-header';
import MarketSelector from './market-selector';
import MarketOverviewCards from './market-overview-cards';
import { useContractIntelligence } from '../hooks/use-contract-intelligence';
import ContractExplorer from './contract-explorer';
import { validExplorerTransfer, type ExplorerTransfer } from './explorer-transfer';
import NextDigitTrader from './next-digit-trader';
import {isSameTickMarket} from '../services/next-digit-session.mjs';
import OverUnderTrader from './over-under-trader';
import '../styles/digit-analyzer.scss';
import '../styles/quant-terminal.scss';
import '../styles/analysis-clay.scss';

/**
 * Chunk 5.6: derive every displayed distribution and outcome from the SAME
 * bounded, synchronized historical + live rolling sample. Observed statistics
 * describe past ticks; they are not predictive trading probabilities.
 */
const DigitAnalyzer = ({ readOnly = false }: { readOnly?: boolean }) => {
    const paperOnly = useContext(AnalysisSimulationContext);
    const [workspace, setWorkspace] = useState<'market' | 'trader'>('market');
    const workspaceHost=useRef<HTMLElement>(null);
    useLayoutEffect(()=>{if(workspaceHost.current)workspaceHost.current.scrollTop=0;},[workspace]);
    const [session, setSession] = useState<WorkspaceSession>(IDLE_WORKSPACE_SESSION);
    const [recoveryConfig,setRecoveryConfig]=useState(defaultRecoveryConfig);
    const [stakeSizing,setStakeSizing]=useState(defaultStakeSizing);
    const restoreAdvanced=(settings:AdvancedSettings)=>{if(!session.locked){setRecoveryConfig(settings.recoveryConfig);setStakeSizing(settings.stakeSizing);}};
    const resetAdvanced=()=>restoreAdvanced(defaultAdvancedSettings());
    const marketVisible = readOnly || workspace === 'market';
    const traderVisible = !readOnly && workspace === 'trader';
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
    const sizingSetup=readOnly?null:<StakeSizingSettings value={stakeSizing} onChange={setStakeSizing} locked={session.locked} recoveryEnabled={recoveryConfig.enabled} executionReady={true}/>;
    const recoverySetup=readOnly?null:<RecoverySettings value={recoveryConfig} onChange={setRecoveryConfig} locked={session.locked} executionReady={true} matchesMode={!paperOnly&&analysisMode==='matches'}/>;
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

    // Auto Trader still derives its next-digit input from the same verified,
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
    const [explorerFamily, setExplorerFamily] = useState<'parity' | 'over-under' | 'matches'>('over-under');
    const [transfer, setTransfer] = useState<ExplorerTransfer | null>(null);
    const configureContract = (selection: ExplorerTransfer) => {
        if (readOnly || session.locked || !validExplorerTransfer(selection, selection.family, selectedSymbol)) return;
        setTransfer(selection);
        setAnalysisMode(selection.family);
        setWorkspace('trader');
    };
    const feedReady=phase === 'ready' && connectionState === 'live' && tickStatus === 'streaming' && historyPhase !== 'loading';
    const intelligence = useContractIntelligence({
        family: explorerFamily, symbol: selectedSymbol, ticks: rollingTicks,
        enabled: marketVisible && !readOnly, paused: session.locked, paperOnly,
        feedReady,
    });

    const marketSetup = !readOnly ? <div className='ac-setup-market-controls'>
        <fieldset disabled={session.locked} className='ac-market-controls-lock'><MarketSelector markets={selectableMarkets} selectedSymbol={selectedSymbol} onSelect={symbol=>{if(!session.locked&&(!restrictMarkets||isSameTickMarket(symbol)))selectMarket(symbol);}} isLoading={phase==='loading'} hasError={phase==='error'}/></fieldset>
        <span className='digit-analyzer__field-label'>Trading category</span>
        <div className='digit-analyzer__mode-switch ac-setup-category' role='group' aria-label='Trading contract category'><button type='button' disabled={session.locked} aria-pressed={analysisMode==='matches'} onClick={()=>{if(!session.locked)setAnalysisMode('matches');}}>Matches &amp; Differs</button><button type='button' disabled={session.locked} aria-pressed={analysisMode==='over-under'} onClick={()=>{if(!session.locked)setAnalysisMode('over-under');}}>Over &amp; Under</button></div>
    </div> : null;
    return (
        <section ref={workspaceHost} className={'digit-analyzer'+(traderVisible?' ac-mobile-trading':'')} aria-labelledby='digit-analyzer-title'>
            <div className='digit-analyzer__content'>
                {!readOnly && <div className='ac-workspace-switchbar'>
                    <div className='ac-workspace-switch ac-inset' role='group' aria-label='Analysis workspace'>
                        <button type='button' aria-pressed={workspace === 'market'} aria-controls='ac-market-workspace' onClick={() => setWorkspace('market')}>
                            <svg viewBox='0 0 24 24' aria-hidden='true' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round'><path d='M3 19h18M5 15l5-5 4 3 5-8'/><path d='M15 5h4v4'/></svg>Market Analysis
                        </button>
                        <button type='button' aria-pressed={workspace === 'trader'} aria-controls='ac-trader-workspace' onClick={() => setWorkspace('trader')}>
                            <svg viewBox='0 0 24 24' aria-hidden='true' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round'><rect x='4' y='7' width='16' height='13' rx='4'/><path d='M12 7V3m-3 10h.01m6 0h.01m-6 4h6M2 12v3m20-3v3'/></svg>Auto Trader
                        </button>
                    </div>
                    {session.locked && <div className='ac-workspace-session' role='status'>
                        <span className='ac-session-dot' aria-hidden='true'/>
                        <span>{paperOnly ? 'SIMULATED · ' : ''}{session.running ? 'Trading session running' : session.canStop ? 'Preparing / settling session' : 'Settling submitted orders'}</span>
                        {session.canStop && <button type='button' className='ac-button ac-button--stop' onClick={session.stop}>Stop</button>}
                    </div>}
                </div>}
                <AnalysisMarketHeader
                    marketVisible={marketVisible}
                    markets={selectableMarkets}
                    selectedSymbol={selectedSymbol}
                    onMarketChange={symbol=>{if(!session.locked&&(!restrictMarkets||isSameTickMarket(symbol)))selectMarket(symbol);}}
                    sampleSize={sampleSize}
                    onSampleSizeChange={size=>{if(!session.locked)setSampleSize(size);}}
                    phase={phase}
                    connectionState={connectionState}
                    tickStatus={tickStatus}
                    marketRecovering={marketRecovering}
                    historyPhase={historyPhase}
                    catalogError={error}
                    tickError={tickError}
                    historyError={historyError}
                    latestTick={latestTick}
                    sampleCount={sampleCount}
                    locked={session.locked}
                    onReload={reloadMarkets}
                />

                <div id='ac-market-workspace' className='ac-workspace-pane ac-market-workspace' hidden={!marketVisible}>
                    <MarketOverviewCards
                        outcomes={feedReady ? statistics.outcomes : null}
                        totalTicks={feedReady ? statistics.distribution.totalTicks : 0}
                        sampleSize={sampleSize}
                        threshold={threshold}
                        onThresholdChange={setThreshold}
                        selectedDigit={selectedDigit}
                        onSelectedDigitChange={setSelectedDigit}
                    />
                    <ContractExplorer family={explorerFamily} onFamilyChange={setExplorerFamily} intelligence={intelligence}
                        symbol={selectedSymbol} locked={session.locked} readOnly={readOnly} onConfigure={configureContract}/>
                </div>
                <div id='ac-trader-workspace' className='ac-workspace-pane ac-trader-workspace' hidden={!traderVisible && !readOnly}>
                {readOnly && <div className='digit-analyzer__mode-switch' role='group' aria-label='Trading contract category'>
                    <button type='button' disabled={session.locked} aria-pressed={analysisMode === 'matches'} onClick={() => {if(!session.locked)setAnalysisMode('matches');}}>Matches &amp; Differs</button>
                    <button type='button' disabled={session.locked} aria-pressed={analysisMode === 'over-under'} onClick={() => {if(!session.locked)setAnalysisMode('over-under');}}>Over &amp; Under</button>
                </div>}
                <div className={'quant-workspace ac-trader-grid'+(readOnly?' quant-workspace--read-only':'')}>
                {analysisMode === 'matches' ? <>
                {!readOnly && (paperOnly ? (
                    <PaperAnalysisTrader workspaceVisible={traderVisible} onWorkspaceSession={setSession} marketSetup={marketSetup} recoverySetup={recoverySetup} recoveryConfig={recoveryConfig} sizingSetup={sizingSetup} stakeSizing={stakeSizing} onRestoreAdvanced={restoreAdvanced} onResetAdvanced={resetAdvanced} explorerTransfer={transfer} onTransferApplied={setTransfer} key='paper-matches' family='matches' symbol={selectedSymbol} marketName={selectedMarket?.displayName ?? selectedSymbol} ticks={rollingTicks} latestTick={latestTick} tickStatus={tickStatus} marketRecovering={marketRecovering} onRunMarketCheck={checkMarketOnRun} prediction={nextPrediction} />
                ) : (
                <NextDigitTrader
                    workspaceVisible={traderVisible}
                    onWorkspaceSession={setSession}
                    marketSetup={marketSetup} recoverySetup={recoverySetup} recoveryConfig={recoveryConfig} sizingSetup={sizingSetup} stakeSizing={stakeSizing} onRestoreAdvanced={restoreAdvanced} onResetAdvanced={resetAdvanced}
                    explorerTransfer={transfer}
                    onTransferApplied={setTransfer}
                    symbol={selectedSymbol}
                    marketName={selectedMarket?.displayName ?? selectedSymbol}
                    prediction={nextPrediction}
                    ticks={rollingTicks}
                    latestTick={latestTick}
                    tickStatus={tickStatus}
                    marketRecovering={marketRecovering}
                    onRunMarketCheck={checkMarketOnRun}
                    onSameTickMarketRestriction={setSameTickRestricted}
                />
                ))}

                </> : paperOnly && !readOnly ? <PaperAnalysisTrader workspaceVisible={traderVisible} onWorkspaceSession={setSession} marketSetup={marketSetup} recoverySetup={recoverySetup} recoveryConfig={recoveryConfig} sizingSetup={sizingSetup} stakeSizing={stakeSizing} onRestoreAdvanced={restoreAdvanced} onResetAdvanced={resetAdvanced} explorerTransfer={transfer} onTransferApplied={setTransfer} key='paper-over-under' family='over-under' symbol={selectedSymbol} marketName={selectedMarket?.displayName ?? selectedSymbol} ticks={rollingTicks} latestTick={latestTick} tickStatus={tickStatus} marketRecovering={marketRecovering} onRunMarketCheck={checkMarketOnRun} prediction={nextPrediction} /> : <OverUnderTrader workspaceVisible={traderVisible || readOnly} onWorkspaceSession={setSession} marketSetup={marketSetup} recoverySetup={recoverySetup} recoveryConfig={recoveryConfig} sizingSetup={sizingSetup} stakeSizing={stakeSizing} onRestoreAdvanced={restoreAdvanced} onResetAdvanced={resetAdvanced} explorerTransfer={transfer} onTransferApplied={setTransfer} symbol={selectedSymbol} marketName={selectedMarket?.displayName ?? selectedSymbol} ticks={rollingTicks} latestTick={latestTick} tickStatus={tickStatus} marketRecovering={marketRecovering} onRunMarketCheck={checkMarketOnRun} readOnly={readOnly} onSameTickMarketRestriction={setSameTickRestricted} />}
                </div>
                </div>
                <p className='digit-analyzer__disclaimer'>
                    Historical digit frequencies describe past ticks and do not guarantee future outcomes.
                </p>
            </div>
        </section>
    );
};

export default DigitAnalyzer;
