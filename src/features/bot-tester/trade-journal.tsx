import { useMemo, useState } from 'react';
import { digitContractKeyLabel } from './backtest';
import type { JournalTrade } from './backtest';
import type { TesterCurrency } from './workspace-strategy';

const PAGE_SIZE = 50;
const utc = (epoch: number) => new Date(epoch * 1000).toISOString();

export function journalCsv(rows: readonly JournalTrade[], currency: TesterCurrency): Blob {
    const chunks: string[] = ['trade,decision_utc,purchase_utc,settlement_utc,decision_digit,purchase_digit,settlement_digit,entry_spot_utc,entry_spot_price,settlement_price,contract,currency,stake,quoted_net_payout,received_payout,result,profit_loss,balance\n'];
    const amount = (cents: number) => (cents / 100).toFixed(2);
    for (let start = 0; start < rows.length; start += 5000) {
        chunks.push(rows.slice(start, start + 5000).map(row => [
            row.trade, utc(row.entryEpoch), utc(row.purchaseEpoch), utc(row.settlementEpoch), row.entryDigit, row.purchaseDigit, row.settlementDigit, row.entrySpotEpoch === undefined ? '' : utc(row.entrySpotEpoch), row.entrySpotPrice ?? '', row.settlementPrice ?? '', row.contract,
            currency, amount(row.stakeCents), amount(row.quotedPayoutCents), amount(row.receivedCents),
            row.won ? 'win' : 'loss', amount(row.profitCents), amount(row.balanceCents),
        ].join(',')).join('\n') + '\n');
    }
    return new Blob(chunks, { type: 'text/csv;charset=utf-8' });
}

export default function TradeJournal({ rows, currency }: { rows: readonly JournalTrade[]; currency: TesterCurrency }) {
    const directional = rows.some(row => row.entrySpotEpoch !== undefined);
    const [outcome, setOutcome] = useState('all');
    const [contract, setContract] = useState('all');
    const [page, setPage] = useState(0);
    const contracts = useMemo(() => Array.from(new Set(rows.map(row => row.contract))), [rows]);
    const filtered = useMemo(() => rows.filter(row =>
        (outcome === 'all' || row.won === (outcome === 'win')) &&
        (contract === 'all' || row.contract === contract)), [rows, outcome, contract]);
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const current = Math.min(page, pages - 1);
    const money = (cents: number) => (cents / 100).toFixed(2);
    const exportRows = () => {
        const url = URL.createObjectURL(journalCsv(filtered, currency));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'bot-tester-journal-' + currency + '.csv';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    return <section className='bt-card'>
        <div className='bt-card-header'><div><h3>Trade journal</h3><p className='bt-muted'>Every executed historical settlement · amounts in {currency} · UTC</p></div>
            <button type='button' disabled={!filtered.length} onClick={exportRows}>Export filtered CSV</button></div>
        <div className='bt-fields'>
            <label className='bt-field'>Outcome<select value={outcome} onChange={e => { setOutcome(e.target.value); setPage(0); }}>
                <option value='all'>All outcomes</option><option value='win'>Wins</option><option value='loss'>Losses</option>
            </select></label>
            <label className='bt-field'>Contract<select value={contract} onChange={e => { setContract(e.target.value); setPage(0); }}>
                <option value='all'>All contracts</option>{contracts.map(key => <option key={key} value={key}>{digitContractKeyLabel(key)}</option>)}
            </select></label>
        </div>
        <div className='bt-table'><table><thead><tr><th>#</th><th>Decision UTC</th><th>Modeled purchase UTC</th><th>Settlement UTC</th><th>Digits (decision → purchase → exit)</th>{directional && <><th>Entry spot UTC</th><th>Entry spot price</th><th>Exit spot price</th></>}<th>Contract</th><th>Stake</th><th>Net quote</th><th>Received</th><th>Outcome</th><th>P/L</th><th>Balance</th></tr></thead>
            <tbody>{filtered.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(row => <tr key={row.trade}>
                <td>{row.trade}</td><td>{utc(row.entryEpoch)}</td><td>{utc(row.purchaseEpoch)}</td><td>{utc(row.settlementEpoch)}</td><td>{row.entryDigit} → {row.purchaseDigit} → {row.settlementDigit}</td>{directional && <><td>{row.entrySpotEpoch === undefined ? '—' : utc(row.entrySpotEpoch)}</td><td>{row.entrySpotPrice ?? '—'}</td><td>{row.settlementPrice ?? '—'}</td></>}<td>{digitContractKeyLabel(row.contract)}</td>
                <td>{money(row.stakeCents)}</td><td>{money(row.quotedPayoutCents)}</td><td>{money(row.receivedCents)}</td><td className={row.won ? 'bt-positive' : 'bt-negative'}>{row.won ? 'Win' : 'Loss'}</td>
                <td className={row.won ? 'bt-positive' : 'bt-negative'}>{money(row.profitCents)}</td><td>{money(row.balanceCents)}</td>
            </tr>)}</tbody></table></div>
        {!filtered.length && <p className='bt-muted'>No trades match these filters.</p>}
        <div className='bt-card-header'><p className='bt-muted'>{filtered.length.toLocaleString()} of {rows.length.toLocaleString()} trades · Page {current + 1} / {pages}</p>
            <div className='bt-actions'><button type='button' disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button><button type='button' disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Next</button></div>
        </div>
    </section>;
}
