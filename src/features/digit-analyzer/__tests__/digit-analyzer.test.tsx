import { fireEvent, render, screen, within } from '@testing-library/react';
import { useMarketCatalog } from '../hooks/use-market-catalog';
import { useLiveTicks } from '../hooks/use-live-ticks';
import DigitAnalyzer from '..';

jest.mock('../hooks/use-market-catalog', () => ({ useMarketCatalog: jest.fn() }));
jest.mock('../hooks/use-live-ticks', () => ({ useLiveTicks: jest.fn() }));

const selectMarket = jest.fn();
const reloadMarkets = jest.fn();
const loadingCatalog: ReturnType<typeof useMarketCatalog> = {
    markets: [], selectedSymbol: '', selectMarket, connectionState: 'connecting',
    phase: 'loading', error: null, reloadMarkets, clientRef: { current: null },
};
const readyCatalog = (symbol = 'R_10') => {
    jest.mocked(useMarketCatalog).mockReturnValue({
        ...loadingCatalog, connectionState: 'live', phase: 'ready', selectedSymbol: symbol,
        markets: [
            { symbol: 'R_10', displayName: 'Volatility 10 Index', isOpen: true },
            { symbol: 'R_25', displayName: 'Volatility 25 Index', isOpen: true },
            { symbol: 'R_50', displayName: 'Volatility 50 Index', isOpen: false },
            { symbol: 'R_75', displayName: 'Volatility 75 Index', isOpen: true },
        ],
    });
};
const marketControls = () => screen.getByRole('region', { name: 'Market and connection controls' });
const overview = () => screen.getByRole('region', { name: 'Observed historical frequencies' });
const snapshot = () => screen.getByLabelText('Live market snapshot');
const startButton = () => within(screen.getByRole('region', { name: 'Next trade preview' }))
    .getAllByRole('button', { name: /Start Auto Trader/ })[0];
const openTrader = () => fireEvent.click(screen.getByRole('button', { name: 'Auto Trader' }));
const reports = () => screen.getByRole('complementary', { name: 'Next Digit Auto Trader Reports' });
const oneTick = (digit: number, historyPhase: 'loading' | 'ready') => {
    const tick = { id: 'R_75:1770000000:1', epoch: 1770000000, quote: '123.45' + digit, digit };
    jest.mocked(useLiveTicks).mockReturnValue({
        latestTick: tick, recentTicks: [tick], rollingTicks: [tick], sampleCount: 1,
        status: 'streaming', error: null, historyPhase, historyError: null,
    });
};

describe('Digit Analyzer feature shell', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        localStorage.clear();
        sessionStorage.clear();
        jest.mocked(useMarketCatalog).mockReturnValue({ ...loadingCatalog });
        jest.mocked(useLiveTicks).mockReturnValue({
            latestTick: null, recentTicks: [], sampleCount: 0, rollingTicks: [],
            status: 'idle', error: null, historyPhase: 'idle', historyError: null,
        });
    });

    it('opens Summary, Transactions and Journal on Start even when the account is not authenticated', () => {
        readyCatalog();
        render(<DigitAnalyzer />);
        openTrader();
        const run = startButton();
        expect(run).toBeEnabled();
        fireEvent.click(run);
        const panel = reports();
        expect(panel).toBeVisible();
        for (const name of ['Summary', 'Transactions', 'Journal']) {
            expect(within(panel).getByRole('button', { name })).toBeInTheDocument();
        }
        fireEvent.click(within(panel).getByRole('button', { name: 'Journal' }));
        expect(within(panel).getByText('Run requested: validating the selected Deriv account and risk limits.')).toBeInTheDocument();
        expect(within(panel).getByText('Log in with Deriv first.')).toBeInTheDocument();
    });

    it('still allows reports to open when an unresolved purchase block exists', () => {
        readyCatalog();
        localStorage.setItem('active_loginid', 'CR_TEST_PENDING');
        sessionStorage.setItem('next-digit:unconfirmed:CR_TEST_PENDING', 'Test pending purchase');
        render(<DigitAnalyzer />);
        openTrader();
        expect(startButton()).toBeEnabled();
        fireEvent.click(startButton());
        expect(reports()).toBeVisible();
        expect(sessionStorage.getItem('next-digit:unconfirmed:CR_TEST_PENDING')).toBe('Test pending purchase');
    });

    it('shows an honest loading state until public market metadata arrives', () => {
        render(<DigitAnalyzer />);
        expect(screen.getByRole('heading', { name: 'Market Analysis' })).toBeInTheDocument();
        expect(within(marketControls()).getByRole('status')).toHaveTextContent('Connecting');
        expect(within(marketControls()).getByRole('combobox', { name: 'Market' })).toHaveAttribute('aria-busy', 'true');
        expect(snapshot()).toHaveTextContent('0 / 1,000 ticks analyzed');
        expect(snapshot()).toHaveTextContent('—');
    });

    it('mounts and unmounts without leaving analyzer content behind', () => {
        const { unmount } = render(<DigitAnalyzer />);
        expect(screen.getByRole('heading', { name: 'Market Analysis' })).toBeInTheDocument();
        unmount();
        expect(screen.queryByRole('heading', { name: 'Market Analysis' })).not.toBeInTheDocument();
        render(<DigitAnalyzer />);
        expect(within(marketControls()).getByRole('status')).toHaveTextContent('Connecting');
    });

    it('keeps unavailable market controls and Start disabled while the catalog is loading', () => {
        render(<DigitAnalyzer />);
        expect(within(marketControls()).getByRole('combobox', { name: 'Market' })).toBeDisabled();
        expect(screen.getByRole('option', { name: 'Loading Deriv markets...' })).toBeInTheDocument();
        expect(within(marketControls()).getByRole('button', { name: 'Reload market data' })).toBeDisabled();
        openTrader();
        expect(startButton()).toHaveAttribute('aria-disabled', 'true');
    });

    it('lets users configure analysis settings without inventing tick data', () => {
        render(<DigitAnalyzer />);
        const sample = within(marketControls()).getByRole('combobox', { name: 'Sample window' });
        const threshold = within(overview()).getByRole('combobox', { name: 'Over and Under barrier' });
        const digit = within(overview()).getByRole('combobox', { name: 'Matches and Differs digit' });
        fireEvent.change(sample, { target: { value: '500' } });
        fireEvent.change(threshold, { target: { value: '7' } });
        fireEvent.change(digit, { target: { value: '2' } });
        expect(sample).toHaveValue('500');
        expect(threshold).toHaveValue('7');
        expect(digit).toHaveValue('2');
        expect(within(overview()).getByText('Over 7')).toBeInTheDocument();
        expect(within(overview()).getByText('Matches 2')).toBeInTheDocument();
        expect(within(overview()).getAllByRole('img', { name: 'No observations available' })).toHaveLength(3);
    });

    it('renders the current analysis areas without fabricating tick results', () => {
        render(<DigitAnalyzer />);
        expect(overview()).toHaveTextContent('Awaiting market data');
        expect(within(overview()).getAllByRole('article')).toHaveLength(3);
        expect(screen.getByRole('group', { name: 'Contract category' })).toBeInTheDocument();
        expect(snapshot()).toHaveTextContent('0 / 1,000');
    });

    it('populates the market dropdown and allows changing only selectable symbols', () => {
        readyCatalog();
        render(<DigitAnalyzer />);
        const market = within(marketControls()).getByRole('combobox', { name: 'Market' });
        expect(market).toHaveValue('R_10');
        expect(within(market).getByRole('option', { name: 'Volatility 50 Index (closed)' })).toBeDisabled();
        fireEvent.change(market, { target: { value: 'R_50' } });
        expect(selectMarket).not.toHaveBeenCalled();
        fireEvent.change(market, { target: { value: 'R_25' } });
        expect(selectMarket).toHaveBeenCalledWith('R_25');
        fireEvent.click(within(marketControls()).getByRole('button', { name: 'Reload market data' }));
        expect(reloadMarkets).toHaveBeenCalledTimes(1);
        expect(overview()).toHaveTextContent('Awaiting market data');
    });

    it('shows the live quote but withholds historical frequencies while history loads', () => {
        readyCatalog('R_75');
        oneTick(0, 'loading');
        render(<DigitAnalyzer />);
        expect(snapshot()).toHaveTextContent('123.450');
        expect(snapshot()).toHaveTextContent('1 / 1,000');
        expect(within(marketControls()).getByText('Loading 1,000 historical ticks…')).toBeInTheDocument();
        expect(within(overview()).getAllByRole('img', { name: 'No observations available' })).toHaveLength(3);
    });

    it('shows real collected counts and synchronized outcomes when the feed is ready', () => {
        readyCatalog('R_75');
        oneTick(5, 'ready');
        render(<DigitAnalyzer />);
        expect(snapshot()).toHaveTextContent('1 / 1,000');
        expect(snapshot()).toHaveTextContent('123.455');
        expect(overview()).toHaveTextContent('Last 1 ticks of 1,000');
        expect(within(overview()).getByRole('img', { name: 'Even 0.0%, Odd 100.0%' })).toBeInTheDocument();
        expect(within(overview()).getByRole('img', { name: 'Over 5 0.0%, Under 5 0.0%, Equal to 5 100.0%' })).toBeInTheDocument();
        expect(within(overview()).getByRole('img', { name: 'Matches 5 100.0%, Differs 5 0.0%' })).toBeInTheDocument();
    });

    it('shows an explicit error and allows reloading instead of inventing market choices', () => {
        jest.mocked(useMarketCatalog).mockReturnValue({
            ...loadingCatalog, connectionState: 'error', phase: 'error', error: 'Public market request timed out',
        });
        render(<DigitAnalyzer />);
        expect(within(marketControls()).getByRole('alert')).toHaveTextContent('Public market request timed out');
        expect(within(marketControls()).getByRole('combobox', { name: 'Market' })).toBeDisabled();
        // The recovery hook automatically retries an errored catalog on mount.
        // A manual reload must still dispatch exactly one additional request.
        expect(reloadMarkets).toHaveBeenCalledTimes(1);
        fireEvent.click(within(marketControls()).getByRole('button', { name: 'Reload market data' }));
        expect(reloadMarkets).toHaveBeenCalledTimes(2);
    });
});
