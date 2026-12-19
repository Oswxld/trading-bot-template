import { countDigitFrequencies } from '../../features/digit-analyzer/services/digit-frequency';
import { calculateDigitPercentages } from '../../features/digit-analyzer/services/digit-percentages';
import type { AnalyzerTick } from '../../features/digit-analyzer/types/digit-analyzer.types';

export type DigitSnapshot = {
    frequencies: readonly number[];
    predicted: readonly number[];
    actual: number | null;
    recent: readonly number[];
};

/** Read-only observed distribution. Predictions will be supplied independently
 * by the next phase; never infer a prediction from the observed outcome. */
export function buildDigitSnapshot(ticks: readonly AnalyzerTick[]): DigitSnapshot | null {
    if (!ticks.length) return null;
    const distribution = calculateDigitPercentages(countDigitFrequencies(ticks));
    return {
        frequencies: distribution.percentages,
        predicted: [],
        actual: ticks[ticks.length - 1].digit,
        recent: ticks.slice(-8).map(tick => tick.digit),
    };
}
