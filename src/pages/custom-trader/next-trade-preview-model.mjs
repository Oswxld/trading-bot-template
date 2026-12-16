import { contracts, needsDigit, validDigit } from './rules.mjs';
import { setupDigitAllowed } from './trade-setup-model.mjs';

// Describe the engine's published next candidate; never calculate a separate stake.
export function describeNextTrade(next, config, marketName, running, stopping) {
    const valid = !stopping && !!next && Object.hasOwn(contracts, next.contractType) &&
        validDigit(next.contractType, next.digit) &&
        (running || !needsDigit(next.contractType) || setupDigitAllowed(next.contractType,next.digit,config.alternate ?? 'none')) &&
        Number.isFinite(next.stake) && next.stake > 0 &&
        Number.isInteger(Number(config.ticks)) && Number(config.ticks) >= 1 && Number(config.ticks) <= 10;
    return {
        contract: valid ? contracts[next.contractType] + (needsDigit(next.contractType) ? ' · Digit ' + next.digit : '') : 'No upcoming order',
        stake: valid ? next.stake : null,
        market: marketName || config.market,
        duration: valid ? config.ticks + (Number(config.ticks) === 1 ? ' tick' : ' ticks') : null,
        recovering: valid && !!next.recovering,
        available: valid,
        indicative: !!running && !!config.concurrent,
    };
}
