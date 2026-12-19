import { ANALYZER_SAMPLE_SIZES } from '../types/digit-analyzer.types';
import type { AnalyzerMarket, AnalyzerSampleSize, AnalyzerTick, DigitAnalyzerConnectionState } from '../types/digit-analyzer.types';
import type { MarketCatalogPhase } from '../hooks/use-market-catalog';
import type { LiveTickStatus } from '../hooks/use-live-ticks';
import type { HistoryLoadPhase } from '../services/synchronized-tick-window';
import MarketSelector from './market-selector';
import ConnectionStatus from './connection-status';

type Props = {
    marketVisible: boolean;
    markets: readonly AnalyzerMarket[];
    selectedSymbol: string;
    onMarketChange: (symbol: string) => void;
    sampleSize: AnalyzerSampleSize;
    onSampleSizeChange: (size: AnalyzerSampleSize) => void;
    phase: MarketCatalogPhase;
    connectionState: DigitAnalyzerConnectionState;
    tickStatus: LiveTickStatus;
    marketRecovering: boolean;
    historyPhase: HistoryLoadPhase;
    catalogError: string | null;
    tickError: string | null;
    historyError: string | null;
    latestTick: AnalyzerTick | null;
    sampleCount: number;
    locked: boolean;
    onReload: () => void;
};

// Display the actual feed state, rather than treating an open catalog socket
// as evidence that current-market live ticks are available.
export function marketFeedState(phase: MarketCatalogPhase, connection: DigitAnalyzerConnectionState, status: LiveTickStatus, recovering: boolean): DigitAnalyzerConnectionState {
    if (recovering) return 'reconnecting';
    if (phase === 'error' || status === 'error' || connection === 'error') return 'error';
    if (phase === 'empty') return 'idle';
    if (phase === 'loading') return connection === 'reconnecting' ? 'reconnecting' : 'connecting';
    if (connection !== 'live') return connection;
    return status === 'streaming' ? 'live' : 'connecting';
}

export default function AnalysisMarketHeader({
    marketVisible, markets, selectedSymbol, onMarketChange, sampleSize, onSampleSizeChange,
    phase, connectionState, tickStatus, marketRecovering, historyPhase, catalogError,
    tickError, historyError, latestTick, sampleCount, locked, onReload,
}: Props) {
    const feedState = marketFeedState(phase, connectionState, tickStatus, marketRecovering);
    const liveTick = feedState === 'live' ? latestTick : null;
    const lastTickTime = liveTick && Number.isFinite(liveTick.epoch) && liveTick.epoch > 0
        ? new Date(liveTick.epoch * 1000).toLocaleTimeString() : null;
    const alerts: string[] = [];
    if (marketRecovering) alerts.push('Reconnecting market data. New purchases wait for fresh verified ticks.');
    if (phase === 'error') alerts.push(catalogError || 'Unable to load markets.');
    if (phase === 'empty') alerts.push('No supported synthetic markets are available.');
    if (tickStatus === 'error') alerts.push(tickError || 'Live market stream unavailable.');
    if (historyPhase === 'error') alerts.push('Historical data unavailable: ' + (historyError || 'Request failed.') + ' Live observations can continue.');
    const historyLoading = phase === 'ready' && historyPhase === 'loading';
    return (
        <section className={'ac-market-header' + (marketVisible ? '' : ' ac-market-header--trader')} aria-label='Market and connection controls'>
            <div className='ac-market-header-main'>
                <div className='ac-market-welcome'>
                    <h2 id='digit-analyzer-title'>{marketVisible ? 'Market Analysis' : 'Auto Trader'}</h2>
                    {marketVisible && <p>Explore market behaviour and compare available contracts.</p>}
                </div>
                <fieldset className='ac-market-toolbar' disabled={locked} aria-label='Market settings'>
                    {marketVisible && <MarketSelector markets={markets} selectedSymbol={selectedSymbol} onSelect={onMarketChange}
                        isLoading={phase === 'loading'} hasError={phase === 'error'} />}
                    <label className='digit-analyzer__field ac-sample-control'>
                        <span className='digit-analyzer__field-label'>Sample window</span>
                        <select aria-label='Sample window' value={sampleSize} onChange={event => onSampleSizeChange(Number(event.target.value) as AnalyzerSampleSize)}>
                            {ANALYZER_SAMPLE_SIZES.map(size => <option key={size} value={size}>{size.toLocaleString()} ticks</option>)}
                        </select>
                    </label>
                    <ConnectionStatus state={feedState} />
                    <button type='button' className='ac-button ac-reload-market' title='Reload market data' aria-label='Reload market data'
                        disabled={locked || phase === 'loading'} onClick={onReload}>
                        <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
                            <path d='M20 11a8 8 0 1 0-2 6M20 4v7h-7'/>
                        </svg>
                    </button>
                </fieldset>
                {locked && <small className='ac-market-hint'>Market settings are locked during the current session.</small>}
            </div>
            {marketVisible && <div className='ac-card ac-live-market' aria-label='Live market snapshot'>
                <div className='ac-live-quote'>
                    <span>Current quote</span>
                    <strong>{liveTick?.quote ?? '—'}</strong>
                    <small>{sampleCount.toLocaleString()} / {sampleSize.toLocaleString()} ticks analyzed</small>
                    {lastTickTime && <small>Last tick · {lastTickTime}</small>}
                </div>
                <div className='ac-live-digit ac-pill'>
                    <span>Digit</span>
                    <strong>{liveTick?.digit ?? '—'}</strong>
                </div>
            </div>}
            {alerts.length > 0 ? <div className='ac-market-alert' role='alert'>{alerts.map(message => <p key={message}>{message}</p>)}</div>
                : historyLoading ? <p className='ac-market-hint ac-market-loading' role='status'>Loading {sampleSize.toLocaleString()} historical ticks…</p> : null}
        </section>
    );
}
