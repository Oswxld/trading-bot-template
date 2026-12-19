import {createBulkDigitWindow, normalizeBulkHistory, normalizeObservation, reconcileBulkHistory} from '../bulk-trader/bulk-digit-window';

export const CUSTOM_SAMPLE_SIZE = 1000;
export const emptyCustomAnalysis = () => ({...createBulkDigitWindow(CUSTOM_SAMPLE_SIZE).snapshot(),status:'Connecting',error:''});

// Presentation-only window. History cannot trigger a purchase.
// A reconnect owns a fresh buffer and reconciles only its own history.
export function createCustomAnalysisWindow(size = CUSTOM_SAMPLE_SIZE) {
    const window = createBulkDigitWindow(size);
    let buffer = [], hydrated = false, last = null;
    return {
        receive(raw) {
            const tick = normalizeObservation(raw?.quote,raw?.epoch,raw?.pip_size);
            if (!tick || (last && (tick.epoch < last.epoch ||
                (tick.epoch === last.epoch && tick.quote === last.quote)))) return false;
            if (!window.append(tick)) return false;
            last=tick;
            if (!hydrated) {
                buffer.push(tick);
                if(buffer.length>size*2) buffer.shift();
            }
            return true;
        },
        hydrate(response) {
            if(hydrated) return;
            const history=normalizeBulkHistory(response,size);
            const rows=reconcileBulkHistory(history,buffer);
            window.replace(rows);
            if(rows.length)last=rows[rows.length-1];
            hydrated=true;buffer=[];
        },
        snapshot(status,error='') {return {...window.snapshot(),status,error};},
    };
}
