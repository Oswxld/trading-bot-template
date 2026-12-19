import { realizedPayoutForRecord } from './bulk-contract-monitor';

// Display-only totals. A quote or pending buy is never a confirmed run or a settlement.
// Session archives can exceed the rolling reports retention limit.
export function analysisSessionMetrics(rows = []) {
    const contracts = new Map();
    let pending = 0;
    let unresolved = 0;
    for (const row of rows) {
        if (!row) continue;
        if (row.status === 'quoting' || row.status === 'buying') pending++;
        if (row.status === 'unconfirmed' && !row.reconciled) unresolved++;
        if (row.contractId && ['open', 'won', 'lost', 'unconfirmed'].includes(row.status)) contracts.set(String(row.contractId), row);
    }
    let stake = 0, payout = 0, profit = 0, wins = 0, losses = 0, open = 0, exposure = 0;
    for (const row of contracts.values()) {
        const price = Number(row.price);
        const paid = row.price != null && Number.isFinite(price) && price >= 0 ? price : 0;
        stake += paid;
        if (row.status === 'open') { open++; exposure += paid; continue; }
        if (row.status === 'unconfirmed') continue;
        const realized = realizedPayoutForRecord(row);
        if (realized === null) continue;
        payout += realized;
        profit += Number(row.profit);
        if (row.status === 'won') wins++; else losses++;
    }
    return { purchased: contracts.size, settled: wins + losses, wins, losses, stake, payout, profit, open, pending, unresolved, exposure };
}

// Recovery-only verified trade totals: triggering normal-mode losses are excluded.
export function recoveryTradeMetrics(rows=[]){
 const tagged=rows.filter(r=>r?.analysisPhase==='recovery');
 if(!tagged.length)return null;
 return analysisSessionMetrics(tagged);
}
