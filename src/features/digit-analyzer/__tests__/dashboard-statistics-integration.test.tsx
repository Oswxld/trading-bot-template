import { fireEvent, render, screen, within } from '@testing-library/react';
import { useMarketCatalog } from '../hooks/use-market-catalog';
import { useLiveTicks } from '../hooks/use-live-ticks';
import type { AnalyzerTick } from '../types/digit-analyzer.types';
import DigitAnalyzer from '..';

jest.mock('../hooks/use-market-catalog', () => ({ useMarketCatalog: jest.fn() }));
jest.mock('../hooks/use-live-ticks', () => ({ useLiveTicks: jest.fn() }));

const mkTicks = (digits: number[], symbol = 'R_10'): AnalyzerTick[] =>
    digits.map((digit, index) => ({
        id: `history:${symbol}:${1770000000 + index}:${index + 1}`,
        epoch: 1770000000 + index,
        quote: `123.45${digit}`,
        digit,
    }));

const mockCatalog = (symbol = 'R_10') => {
    jest.mocked(useMarketCatalog).mockReturnValue({
        markets: [
            { symbol: 'R_10', displayName: 'Volatility 10 Index', isOpen: true },
            { symbol: 'R_75', displayName: 'Volatility 75 Index', isOpen: true },
        ],
        selectedSymbol: symbol,
        selectMarket: jest.fn(),
        connectionState: 'live',
        phase: 'ready',
        error: null,
        reloadMarkets: jest.fn(),
        clientRef: { current: null },
    });
};

const mockFeed = (ticks: AnalyzerTick[], phase: 'ready' | 'loading' = 'ready') => {
    jest.mocked(useLiveTicks).mockReturnValue({
        latestTick: ticks.at(-1) ?? null,
        recentTicks: [...ticks].reverse().slice(0, 20),
        rollingTicks: ticks,
        sampleCount: ticks.length,
        status: ticks.length ? 'streaming' : 'subscribing',
        error: null,
        historyPhase: phase,
        historyError: null,
    });
};

const overview = () => screen.getByRole('region', { name: 'Observed historical frequencies' });
const metric = (name: 'Even & Odd' | 'Over & Under' | 'Matches & Differs', label: string) =>
    within(within(overview()).getByRole('article', { name })).getByText(label, { exact: true }).parentElement;
const snapshot = () => screen.getByLabelText('Live market snapshot');
const barrier = () => screen.getByRole('combobox', { name: 'Over and Under barrier' });
const digit = () => screen.getByRole('combobox', { name: 'Matches and Differs digit' });

describe('Digit Analyzer: current market overview integration', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockCatalog();
        mockFeed([]);
    });

    it('shows synchronized observed frequencies from the same six ticks', () => {
        mockFeed(mkTicks([0, 0, 2, 5, 7, 9]));
        render(<DigitAnalyzer />);
        expect(snapshot()).toHaveTextContent('6 / 1,000 ticks analyzed');
        expect(snapshot()).toHaveTextContent('123.459');
        expect(metric('Even & Odd', 'Even')).toHaveTextContent('50.0%');
        expect(metric('Even & Odd', 'Odd')).toHaveTextContent('50.0%');
        expect(metric('Over & Under', 'Over 5')).toHaveTextContent('33.3%');
        expect(metric('Over & Under', 'Under 5')).toHaveTextContent('50.0%');
        expect(within(overview()).getByRole('img', { name: 'Over 5 33.3%, Under 5 50.0%, Equal to 5 16.7%' })).toBeInTheDocument();
        expect(metric('Matches & Differs', 'Matches 5')).toHaveTextContent('16.7%');
        expect(metric('Matches & Differs', 'Differs 5')).toHaveTextContent('83.3%');
    });

    it('does not publish synchronized frequencies while history is still loading', () => {
        mockFeed(mkTicks([0, 0, 2, 5, 7, 9]), 'loading');
        const { rerender } = render(<DigitAnalyzer />);
        expect(screen.getByText('Loading 1,000 historical ticks…')).toBeInTheDocument();
        expect(overview()).toHaveTextContent('Awaiting market data');
        expect(within(overview()).getAllByRole('img', { name: 'No observations available' })).toHaveLength(3);
        mockFeed(mkTicks([0, 0, 2, 5, 7, 9]));
        rerender(<DigitAnalyzer />);
        expect(metric('Even & Odd', 'Even')).toHaveTextContent('50.0%');
    });

    it('updates parity, over/under and matches/differs after new real ticks', () => {
        mockFeed(mkTicks([0, 0, 2, 5, 7, 9]));
        const { rerender } = render(<DigitAnalyzer />);
        expect(metric('Matches & Differs', 'Matches 5')).toHaveTextContent('16.7%');
        mockFeed(mkTicks([0, 0, 2, 5, 7, 9, 9, 9]));
        rerender(<DigitAnalyzer />);
        expect(metric('Even & Odd', 'Even')).toHaveTextContent('37.5%');
        expect(metric('Even & Odd', 'Odd')).toHaveTextContent('62.5%');
        expect(metric('Over & Under', 'Over 5')).toHaveTextContent('50.0%');
        expect(metric('Matches & Differs', 'Matches 5')).toHaveTextContent('12.5%');
        expect(snapshot()).toHaveTextContent('8 / 1,000');
    });

    it('recalculates barrier and digit locally without changing the feed subscription arguments', () => {
        mockFeed(mkTicks([0, 0, 2, 5, 7, 9]));
        render(<DigitAnalyzer />);
        fireEvent.change(barrier(), { target: { value: '7' } });
        fireEvent.change(digit(), { target: { value: '0' } });
        expect(metric('Over & Under', 'Over 7')).toHaveTextContent('16.7%');
        expect(metric('Over & Under', 'Under 7')).toHaveTextContent('66.7%');
        expect(within(overview()).getByRole('img', { name: 'Over 7 16.7%, Under 7 66.7%, Equal to 7 16.7%' })).toBeInTheDocument();
        expect(metric('Matches & Differs', 'Matches 0')).toHaveTextContent('33.3%');
        expect(metric('Matches & Differs', 'Differs 0')).toHaveTextContent('66.7%');
        expect(jest.mocked(useLiveTicks).mock.calls.every(args => args[1] === 'R_10' && args[3] === 1000)).toBe(true);
    });

    it('updates observations on market switch and clears them when the new feed is empty', () => {
        mockFeed(mkTicks([0, 0, 2, 5, 7, 9]));
        const { rerender } = render(<DigitAnalyzer />);
        expect(metric('Even & Odd', 'Even')).toHaveTextContent('50.0%');
        mockCatalog('R_75');
        mockFeed(mkTicks([5, 5, 5], 'R_75'));
        rerender(<DigitAnalyzer />);
        expect(metric('Even & Odd', 'Even')).toHaveTextContent('0.0%');
        expect(metric('Even & Odd', 'Odd')).toHaveTextContent('100.0%');
        expect(metric('Matches & Differs', 'Matches 5')).toHaveTextContent('100.0%');
        expect(snapshot()).toHaveTextContent('3 / 1,000');
        mockFeed([]);
        rerender(<DigitAnalyzer />);
        expect(overview()).toHaveTextContent('Awaiting market data');
        expect(metric('Matches & Differs', 'Matches 5')).toHaveTextContent('—');
    });

    it('does not fabricate a full 500-tick sample when only 17 observations exist', () => {
        mockFeed(mkTicks(Array.from({ length: 17 }, (_, i) => i % 10)));
        render(<DigitAnalyzer />);
        fireEvent.change(screen.getByRole('combobox', { name: 'Sample window' }), { target: { value: '500' } });
        expect(snapshot()).toHaveTextContent('17 / 500');
        expect(overview()).toHaveTextContent('Last 17 ticks of 500');
        expect(metric('Even & Odd', 'Even')).toHaveTextContent('52.9%');
        expect(metric('Even & Odd', 'Odd')).toHaveTextContent('47.1%');
    });
});
