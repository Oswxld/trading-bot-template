import { render, screen, within } from '@testing-library/react';
import DigitPatternScores from '../components/digit-pattern-scores';
import { calculateDigitPatternScores } from '../services/digit-pattern-score';
import { detectDigitPatternLeaders } from '../services/digit-pattern-leaders';
import type { AnalyzerTick } from '../types/digit-analyzer.types';

// The redesigned Market Analysis workspace no longer mounts the legacy
// pattern-score panel. Retain its model/presentation contract here rather
// than asserting that an obsolete dashboard is visible.
const makeTicks = (digits: number[], symbol = 'R_10'): AnalyzerTick[] =>
    digits.map((digit, index) => ({
        id: `history:${symbol}:${1770000000 + index}:${index + 1}`,
        epoch: 1770000000 + index,
        quote: `123.45${digit}`,
        digit,
    }));
const uniform = (size: number) => makeTicks(Array.from({ length: size }, (_, i) => i % 10));
const allDigit = (digit: number, count = 100, symbol = 'R_10') => makeTicks(Array(count).fill(digit), symbol);
const model = (ticks: AnalyzerTick[], symbol = 'R_10') => {
    const scores = calculateDigitPatternScores({ symbol, ticks });
    return { scores, leaders: detectDigitPatternLeaders(scores) };
};
const tiles = () => within(screen.getByRole('region', { name: 'Digit pattern scores' }))
    .getAllByRole('group', { name: /^Digit [0-9]:/ });
const leaderTiles = () => tiles().filter(tile => tile.getAttribute('data-leader') === 'true');

describe('Digit pattern model and retained score presentation', () => {
    it('shows ten non-highlighted placeholders until at least 100 real ticks exist', () => {
        render(<DigitPatternScores {...model(allDigit(7, 17))} />);
        expect(tiles()).toHaveLength(10);
        expect(leaderTiles()).toHaveLength(0);
        expect(tiles().every(tile => tile.textContent?.includes('No score'))).toBe(true);
        expect(screen.getByText('Collecting observations: 17 / 100 real ticks.')).toBeInTheDocument();
    });

    it('identifies digit seven with a visible Top score badge', () => {
        render(<DigitPatternScores {...model(allDigit(7))} />);
        expect(tiles()).toHaveLength(10);
        expect(leaderTiles()).toHaveLength(1);
        expect(leaderTiles()[0]).toHaveAttribute('aria-label', 'Digit 7: 87.5 pattern points, highest observed pattern score');
        expect(leaderTiles()[0]).toHaveClass('digit-analyzer__pattern-digit--leader');
        expect(within(leaderTiles()[0]).getByText('Top score')).toBeInTheDocument();
        expect(screen.getByText('Calculated from 100 observed ticks. Highest score: digit 7.')).toBeInTheDocument();
        expect(screen.getByText(/not a prediction, win probability or trading recommendation/i)).toBeInTheDocument();
    });

    it('handles digit zero as a valid highest-scoring digit', () => {
        render(<DigitPatternScores {...model(allDigit(0))} />);
        expect(leaderTiles()).toHaveLength(1);
        expect(leaderTiles()[0]).toHaveAttribute('aria-label', 'Digit 0: 87.5 pattern points, highest observed pattern score');
    });

    it('highlights every genuinely equal top digit, not an arbitrary winner', () => {
        render(<DigitPatternScores {...model(uniform(100))} />);
        expect(tiles()).toHaveLength(10);
        expect(leaderTiles()).toHaveLength(10);
        expect(leaderTiles().every(tile => tile.getAttribute('aria-label')?.includes('joint highest'))).toBe(true);
        expect(screen.getByText(/Joint highest score: digits 0, 1, 2, 3, 4, 5, 6, 7, 8, 9/)).toBeInTheDocument();
    });

    it('suppresses highlights while observations are still loading', () => {
        const data = model(allDigit(7));
        const { rerender } = render(<DigitPatternScores {...data} isLoading />);
        expect(leaderTiles()).toHaveLength(0);
        expect(screen.getByText('Loading verified market observations; scores are not available yet.')).toBeInTheDocument();
        rerender(<DigitPatternScores {...data} />);
        expect(leaderTiles()).toHaveLength(1);
    });

    it('rejects leaders belonging to a different market even with the same sample size', () => {
        const old = model(allDigit(7));
        const next = model(allDigit(3, 100, 'R_75'), 'R_75');
        const { rerender } = render(<DigitPatternScores {...old} />);
        expect(leaderTiles()).toHaveLength(1);
        rerender(<DigitPatternScores scores={next.scores} leaders={old.leaders} />);
        expect(leaderTiles()).toHaveLength(0);
        expect(screen.getByText('Pattern scores unavailable until verified market data is ready.')).toBeInTheDocument();
        rerender(<DigitPatternScores {...next} />);
        expect(leaderTiles()).toHaveLength(1);
        expect(leaderTiles()[0]).toHaveAttribute('aria-label', 'Digit 3: 87.5 pattern points, highest observed pattern score');
        rerender(<DigitPatternScores {...model([], 'R_75')} />);
        expect(leaderTiles()).toHaveLength(0);
    });

    it('moves the indicator when the underlying rolling observations change', () => {
        const { rerender } = render(<DigitPatternScores {...model(allDigit(7))} />);
        expect(leaderTiles()[0]).toHaveAttribute('aria-label', expect.stringContaining('Digit 7:'));
        rerender(<DigitPatternScores {...model(allDigit(9))} />);
        expect(leaderTiles()).toHaveLength(1);
        expect(leaderTiles()[0]).toHaveAttribute('aria-label', expect.stringContaining('Digit 9:'));
        expect(screen.getByText('Calculated from 100 observed ticks. Highest score: digit 9.')).toBeInTheDocument();
    });

    it('renders verified samples of 100, 500 and 1,000 ticks without inventing observations', () => {
        const { rerender } = render(<DigitPatternScores {...model(allDigit(7, 1000))} />);
        expect(screen.getByText('Calculated from 1,000 observed ticks. Highest score: digit 7.')).toBeInTheDocument();
        rerender(<DigitPatternScores {...model(allDigit(7, 500))} />);
        expect(screen.getByText('Calculated from 500 observed ticks. Highest score: digit 7.')).toBeInTheDocument();
        rerender(<DigitPatternScores {...model(allDigit(7, 100))} />);
        expect(screen.getByText('Calculated from 100 observed ticks. Highest score: digit 7.')).toBeInTheDocument();
        expect(leaderTiles()).toHaveLength(1);
    });

    it('renders scores from verified live-only observations without requiring a historical tick ID', () => {
        const live = allDigit(7).map(tick => ({ ...tick, id: tick.id.replace('history:', '') }));
        render(<DigitPatternScores {...model(live)} />);
        expect(leaderTiles()).toHaveLength(1);
        expect(screen.getByText('Calculated from 100 observed ticks. Highest score: digit 7.')).toBeInTheDocument();
    });

    it('removes highlights when verified scores or leaders are withdrawn', () => {
        const data = model(allDigit(7));
        const { rerender } = render(<DigitPatternScores {...data} />);
        expect(leaderTiles()).toHaveLength(1);
        rerender(<DigitPatternScores scores={null} leaders={data.leaders} />);
        expect(leaderTiles()).toHaveLength(0);
        rerender(<DigitPatternScores scores={data.scores} leaders={null} />);
        expect(leaderTiles()).toHaveLength(0);
        expect(tiles()).toHaveLength(10);
    });

    it('shows informative text for an empty feed and no winner', () => {
        render(<DigitPatternScores {...model([])} />);
        expect(leaderTiles()).toHaveLength(0);
        expect(screen.getByText('Awaiting market data. At least 100 real ticks are needed for pattern scores.')).toBeInTheDocument();
    });

    it('keeps all ten score labels descriptive, never percentage predictions', () => {
        render(<DigitPatternScores {...model(allDigit(7))} />);
        expect(tiles()).toHaveLength(10);
        for (const tile of tiles()) {
            expect(tile.getAttribute('aria-label')).toContain('pattern points');
            expect(tile.getAttribute('aria-label')).not.toContain('%');
        }
        expect(screen.getByText(/Scores do not sum to 100%/)).toBeInTheDocument();
    });

    it('fails closed when the presentation receives no validated leader object', () => {
        const { scores } = model(allDigit(7));
        render(<DigitPatternScores scores={scores} leaders={null} />);
        expect(leaderTiles()).toHaveLength(0);
        expect(tiles()).toHaveLength(10);
        expect(screen.getByText('Pattern scores unavailable until verified market data is ready.')).toBeInTheDocument();
    });
});
