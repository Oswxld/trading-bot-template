/**
 * Bulk Trader settlement helpers. Deriv is the sole source of contract outcome.
 * Never invent P/L from tick predictions or from an unconfirmed purchase.
 *
 * proposal_open_contract can send a one-tick settlement before the matching
 * buy response has been added to the report. Buffer those closed events briefly
 * and apply them after the contract ID is inserted.
 */
const finiteNumber = value => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
};

const closedStatus = contract => {
    const status = String(contract?.status || '').toLowerCase();
    return status === 'won' || status === 'lost' || status === 'sold' ||
        contract?.is_sold === 1 || contract?.is_sold === true || contract?.is_sold === '1';
};

export const isVerifiedSettlement = contract =>
    Boolean(contract?.contract_id && closedStatus(contract) && finiteNumber(contract.profit) !== null);

/**
 * proposal_open_contract.payout can be the contract's potential payout, which
 * is not necessarily the money actually returned after a LOSS.
 *
 * For purchased options, realized net profit = realized return - buy price.
 * Derive realized return only for a VERIFIED closed trade that has both its
 * actual buy price and a finite Deriv-reported profit; never use an open
 * contract's potential payout as money already received.
 */
export const realizedPayoutForRecord = record => {
    if (!record || !['won', 'lost'].includes(record.status)) return null;
    const paid = finiteNumber(record.price);
    const profit = finiteNumber(record.profit);
    if (paid === null || paid < 0 || profit === null) return null;
    return Math.max(0, Number((paid + profit).toFixed(8)));
};

/**
 * A repeated or out-of-order OPEN event may never undo a settled record.
 * Only closed events with a finite confirmed profit can transition a record to
 * 'won'/'lost'. The actual reported profit/payout are Deriv's own values.
 */
export const mergeContractSettlement = (record, contract) => {
    if (!record || !contract?.contract_id || String(record.contractId) !== String(contract.contract_id)) {
        return record;
    }
    const verified = isVerifiedSettlement(contract);
    const alreadyClosed = record.status === 'won' || record.status === 'lost';
    if (alreadyClosed && !verified) return record;

    const profit = verified ? finiteNumber(contract.profit) : null;
    const explicitStatus = String(contract.status || '').toLowerCase();
    const status = verified
        ? (explicitStatus === 'won' || explicitStatus === 'lost'
            ? explicitStatus
            : profit >= 0 ? 'won' : 'lost')
        : record.status;

    const updated = {
        ...record,
        status,
        profit: verified ? profit : record.profit,
        entrySpot: contract.entry_spot ?? record.entrySpot,
        entryTickTime: Number.isSafeInteger(Number(contract.entry_tick_time ?? contract.entry_spot_time)) && Number(contract.entry_tick_time ?? contract.entry_spot_time) > 0
            ? Number(contract.entry_tick_time ?? contract.entry_spot_time) : record.entryTickTime ?? null,
        exitSpot: contract.exit_spot ?? record.exitSpot,
    };
    // The API 'payout' field may remain a potential win amount even if the
    // contract lost. Do not misreport it as a realized credit on the Summary.
    const realizedPayout = verified ? realizedPayoutForRecord(updated) : null;
    return {
        ...updated,
        payout: realizedPayout ?? record.payout,
    };
};

export const createEarlySettlementBuffer = ({
    maxEntries = 2000,
    maxAgeMs = 60_000,
    now = Date.now,
} = {}) => {
    const entries = new Map();
    const prune = () => {
        const cutoff = now() - maxAgeMs;
        for (const [id, entry] of entries) {
            if (entry.receivedAt < cutoff) entries.delete(id);
        }
    };
    return {
        remember(contract) {
            if (!isVerifiedSettlement(contract)) return false;
            prune();
            const id = String(contract.contract_id);
            // A repeated event refreshes the most recent confirmed result.
            entries.delete(id);
            entries.set(id, { contract, receivedAt: now() });
            while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
            return true;
        },
        take(contractId) {
            prune();
            const id = String(contractId);
            const entry = entries.get(id);
            entries.delete(id);
            return entry?.contract || null;
        },
        clear() { entries.clear(); },
        size() {
            prune();
            return entries.size;
        },
    };
};

// Standalone Bulk Trader: a bounded, per-contract recovery scheduler. Live
// settlement events bypass this queue entirely. Distinct IDs can overlap;
// duplicate reads for the same ID cannot. The shared request gate enforces
// the actual rolling allowance and any genuine broker retry delay.
export const SETTLEMENT_RECOVERY = Object.freeze({maxInFlight:50,watchMs:100,retryMs:1000});
export const initialSettlementCheckMs=(symbol,duration=1)=>Math.max(1,Number(duration)||1)*(/^1HZ/i.test(symbol)?1000:2000);
export function planSettlementChecks({rows,budget,inFlight,started,completed,soldEvents,now=Date.now(),force=false}){
    if(!budget||(budget.settlementWaitMs??budget.backoffRemainingMs??0)>0)return [];
    const slots=Math.floor(Math.min(SETTLEMENT_RECOVERY.maxInFlight-inFlight.size,
        budget.minuteLimit-budget.minuteUsed,budget.hourLimit-budget.hourUsed));
    if(!Number.isFinite(slots)||slots<1)return [];
    const unique=new Map();
    for(const row of rows){
        const id=String(row.contractId??'');
        if(row.status!=='open'||!/^\d+$/.test(id)||!Number.isSafeInteger(Number(id))||Number(id)<=0||inFlight.has(id)||unique.has(id))continue;
        const last=started.get(id),sold=soldEvents.get(id);
        const urgent=sold!==undefined&&(last===undefined||sold>last);
        const first=last===undefined;
        // Recalculate the original five-second grace for persisted legacy
        // records. New records store the same short, tick-aware deadline.
        const due=Number(row.settlementCheckAfter??(Number(row.timestamp||0)+initialSettlementCheckMs(row.symbol,row.durationTicks)));
        if(!urgent&&!(first?(force||now>=due):now-(completed.get(id)??last)>=SETTLEMENT_RECOVERY.retryMs))continue;
        unique.set(id,{id,row,urgent,first,last:last??0});
    }
    return [...unique.values()].sort((a,b)=>Number(b.urgent)-Number(a.urgent)||Number(b.first)-Number(a.first)||a.last-b.last)
        .slice(0,slots).map(item=>item.row);
}

// A completed batch can still have open contracts after its dispatch lock is
// released. The original account socket can settle those rows in the background.
export function settleBackgroundBulkRecord(storage, account, contract) {
    if (!account || !isVerifiedSettlement(contract) ||
        [contract.loginid, contract.account_id].some(id => id != null && String(id) !== account)) return;
    const key = 'bulk-trader:records:' + account;
    try {
        const records = JSON.parse(storage.getItem(key) || '[]');
        if (!Array.isArray(records)) return;
        const index = records.findIndex(row => row.status === 'open' &&
            String(row.contractId) === String(contract.contract_id));
        if (index < 0) return;
        const row = records[index];
        if (row.currency && contract.currency && row.currency !== contract.currency) return;
        records[index] = mergeContractSettlement(row, contract);
        storage.setItem(key, JSON.stringify(records));
    } catch {
        // The active report will retry status reads when brought back into view.
    }
}
