/** Scenario pricing only; neither historical quotes nor actual paid commissions. */
export function scenarioQuote(stakeCents: number, grossPayoutCents: number, markupBasisPoints: number) {
    if (!Number.isSafeInteger(stakeCents) || stakeCents < 1 ||
        !Number.isSafeInteger(grossPayoutCents) || grossPayoutCents <= stakeCents ||
        !Number.isInteger(markupBasisPoints) || markupBasisPoints < 0 || markupBasisPoints > 300 ||
        !Number.isSafeInteger(grossPayoutCents * markupBasisPoints)) {
        throw new Error('Enter a valid stake, gross payout and markup between 0% and 3%');
    }
    // Assumption: round the estimated per-contract markup to nearest USD cent.
    const estimatedMarkupCents = Math.round(grossPayoutCents * markupBasisPoints / 10000);
    const netPayoutCents = grossPayoutCents - estimatedMarkupCents;
    if (netPayoutCents <= stakeCents) throw new Error('Net payout must exceed stake for this model');
    return { netPayoutCents, estimatedMarkupCents, breakEvenProbability: stakeCents / netPayoutCents };
}

/** Linear scaling of a reference quote is a scenario assumption, not a historical or live quote. */
export function scaledScenarioQuote(actualStakeCents: number, referenceStakeCents: number,
    referenceGrossPayoutCents: number, markupBasisPoints: number) {
    scenarioQuote(referenceStakeCents, referenceGrossPayoutCents, markupBasisPoints);
    if (!Number.isSafeInteger(actualStakeCents) || actualStakeCents < 1 ||
        !Number.isSafeInteger(actualStakeCents * referenceGrossPayoutCents)) {
        throw new Error('Invalid stake or payout scaling overflow');
    }
    const gross = Math.round(actualStakeCents * referenceGrossPayoutCents / referenceStakeCents);
    return scenarioQuote(actualStakeCents, gross, markupBasisPoints);
}
