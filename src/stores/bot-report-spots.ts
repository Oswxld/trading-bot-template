type Spot = string | number;
type QuoteFields = {
    entry_spot?: Spot;
    entry_tick?: Spot;
    exit_spot?: Spot;
    exit_tick?: Spot;
    entry_spot_time?: Spot;
    entry_tick_time?: Spot;
    exit_spot_time?: Spot;
    exit_tick_time?: Spot;
};

// Keep decimal strings intact. The last zero can be the contract's winning digit.
function spot(value: unknown): Spot | undefined {
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value !== 'string') return;
    const text = value.trim();
    return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text) && Number.isFinite(Number(text)) ? text : undefined;
}

function epoch(value: unknown): number | undefined {
    const seconds = Number(spot(value));
    return Number.isSafeInteger(seconds) && seconds > 0 && seconds < 1e11 ? seconds : undefined;
}

// Only broker-labelled prices are authoritative. Neither a current quote nor
// a payout identifies the entry or exit tick. Times here are Unix seconds.
export function reportSpots(frame: QuoteFields, prior?: QuoteFields) {
    const entry = spot(frame.entry_spot) ?? spot(frame.entry_tick) ?? spot(prior?.entry_spot) ?? spot(prior?.entry_tick);
    const exit = spot(frame.exit_spot) ?? spot(frame.exit_tick) ?? spot(prior?.exit_spot) ?? spot(prior?.exit_tick);
    const entryTime = epoch(frame.entry_spot_time) ?? epoch(frame.entry_tick_time) ??
        epoch(prior?.entry_spot_time) ?? epoch(prior?.entry_tick_time);
    const exitTime = epoch(frame.exit_spot_time) ?? epoch(frame.exit_tick_time) ??
        epoch(prior?.exit_spot_time) ?? epoch(prior?.exit_tick_time);
    return {
        entry_spot: entry, entry_tick: entry, entry_spot_time: entryTime, entry_tick_time: entryTime,
        exit_spot: exit, exit_tick: exit, exit_spot_time: exitTime, exit_tick_time: exitTime,
    };
}

// A confirmed result is immutable. Late broker details may only fill blanks.
// If the response disagrees with an existing quote, reject the entire patch.
export function missingReportSpots(prior: QuoteFields, frame: QuoteFields) {
    const before = reportSpots(prior);
    const incoming = reportSpots(frame);
    const fields = ['entry_spot', 'exit_spot', 'entry_spot_time', 'exit_spot_time'] as const;
    if (fields.some(k => before[k] != null && incoming[k] != null && Number(before[k]) !== Number(incoming[k]))) return;
    if (!fields.some(k => before[k] == null && incoming[k] != null)) return;
    const merged = reportSpots(before, incoming);
    if (merged.entry_spot_time && merged.exit_spot_time && merged.exit_spot_time < merged.entry_spot_time) return;
    return merged;
}
