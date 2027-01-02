import { useState } from 'react';
import { observer } from 'mobx-react-lite';
import { getCardLabels, getCurrentTick } from '@/components/shared';
import ContractCard from '../shared_ui/contract-card';
import Money from '@/components/shared_ui/money';
import { contract_stages } from '@/constants/contract-stage';
import { getContractTypeName, observer as botObserver } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import { getSymbolDisplayNameSync } from '@/utils/symbol-display-name';
import { localize } from '@deriv-com/translations';
import SummaryCard from './summary-card';

const finite = (raw: unknown) =>
    (typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '')) && Number.isFinite(Number(raw))
        ? Number(raw) : undefined;

type LookupResult = { state: 'loading' | 'unavailable' | 'missing' } | {
    state: 'settled';
    contractId: number;
    buyId: number;
    stake: number;
    returned: number;
    profit: number;
};

// Preserve broker precision on digit contracts, including a trailing zero.
const displaySpot = (value: unknown) => finite(value) == null ? undefined : String(value).trim();

const ClosedTradeLookup = ({ account }: { account: string }) => {
    const [reference, setReference] = useState('');
    const [result, setResult] = useState<LookupResult>();
    const loading = result?.state === 'loading';
    const valid = /^[1-9]\d{0,15}$/.test(reference) && Number.isSafeInteger(Number(reference));
    return (
        <details className='bot-live-summary__lookup'>
            <summary>{localize('Find a closed trade')}</summary>
            <p>{localize('Search the last 500 closed trades on this account. This does not start the bot.')}</p>
            <form onSubmit={event => {
                event.preventDefault();
                if (!valid || loading) return;
                // The selected connection acknowledges immediately if it is available.
                setResult({ state: 'unavailable' });
                botObserver.emit('bot.lookup_closed', { owner: account, reference, respond: setResult });
            }}>
                <label>
                    {localize('Buy reference or contract ID')}
                    <input type='text' inputMode='numeric' autoComplete='off' value={reference}
                        disabled={loading} onChange={event => {
                            setReference(event.target.value.trim());
                            setResult(undefined);
                        }} />
                </label>
                <button type='submit' disabled={!valid || loading}>{localize('Check history')}</button>
            </form>
            <div role='status'>
                {loading && localize('Checking history…')}
                {result?.state === 'unavailable' && localize('Could not verify this trade. Check your Deriv statement.')}
                {result?.state === 'missing' && localize('No match in recent closed trades. Check your Deriv statement.')}
                {result?.state === 'settled' && (
                    <>
                        <strong>{localize('Settled')} · #{result.contractId}</strong>
                        <div>{localize('Buy reference')} · {result.buyId}</div>
                        <dl className='bot-live-summary__values'>
                            <div><dt>{localize('Stake')}</dt><dd>{result.stake}</dd></div>
                            <div><dt>{localize('Payout')}</dt><dd>{result.returned}</dd></div>
                            <div><dt>{localize('Final P/L')}</dt><dd>{result.profit}</dd></div>
                        </dl>
                    </>
                )}
            </div>
        </details>
    );
};

// A view of the receipt owned by the account connection. Mounting this tab
// never starts a subscription, changes the bot stage or starts a purchase.
const LiveBotSummary = observer(() => {
    const { transactions, run_panel, summary_card, common } = useStore();
    const trade = transactions.latest_bot_contract;
    const { is_running, contract_stage } = run_panel;
    const account = transactions.active_report_account;
    const lookup = !is_running && account ? <ClosedTradeLookup key={account} account={account} /> : null;
    const buying = is_running && contract_stage === contract_stages.PURCHASE_SENT;
    const pending = buying ? run_panel.pending_stake : undefined;
    const nextStake = pending && pending.accountId === account && pending.currency &&
        Number.isFinite(pending.amount) && pending.amount > 0 ? (
            <span>{localize('Next stake')} <b><Money amount={pending.amount} currency={pending.currency} show_currency /></b></span>
        ) : null;
    if (!trade) {
        const message = buying ? localize('Waiting for purchase confirmation')
            : is_running ? localize('Bot running · Waiting for an entry signal')
            : localize('Run your bot to see its trades here.');
        return (
            <div className='bot-live-summary bot-live-summary--waiting'>
                <div role='status'>{message}</div>
                {nextStake}
                {lookup}
            </div>
        );
    }

    const done = !!trade.is_completed;
    const delayed = !done && trade.settlement_delayed;
    const profit = finite(done ? trade.profit : trade.floating_profit);
    const stream = Array.isArray(trade.tick_stream) ? trade.tick_stream : [];
    const lastTick = stream[stream.length - 1];
    const currentSpot = done ? displaySpot(trade.exit_spot ?? trade.exit_tick)
        : displaySpot(trade.current_spot) ?? displaySpot(lastTick?.tick);
    const ticks = finite(trade.tick_count) || (trade.report_unit === 't' ? trade.report_duration : undefined);
    const duration = ticks ? `${ticks} ${localize('ticks')}` : trade.report_duration && trade.report_unit
        ? `${trade.report_duration} ${trade.report_unit}` : undefined;
    const passed = finite(trade.tick_passed) ?? (stream.length
        ? getCurrentTick(trade as Parameters<typeof getCurrentTick>[0]) : undefined);
    const expiry = finite(trade.date_expiry);
    const now = common.server_time?.unix?.();
    const remaining = !done && !ticks && expiry && now ? Math.max(0, expiry - now) : undefined;
    const state = done ? (buying ? localize('Settled · Last trade') : is_running ? localize('Settled · Bot running') : localize('Settled'))
        : delayed ? localize('Settlement delayed')
        : remaining === 0 || Number(trade.is_expired) === 1 ? localize('Awaiting settlement')
        : trade.has_update ? localize('Open') : localize('Purchased');
    const symbol = trade.underlying_symbol || trade.underlying || '';
    const currency = trade.currency;
    const money = (amount?: number) => amount == null || !currency ? '—'
        : <Money amount={amount} currency={currency} show_currency />;
    const snapshot = summary_card.contract_info;
    // Keep the original detailed contract card and its controls only when
    // the engine and the account report describe the same current contract.
    const matching = snapshot && String(snapshot.contract_id) === String(trade.contract_id) &&
        String(snapshot.transaction_ids?.buy) === String(trade.transaction_ids?.buy) &&
        (Number(snapshot.is_sold) === 1) === done && !delayed &&
        (done || is_running) && snapshot.currency === currency && snapshot.contract_type === trade.contract_type;
    const detailed = snapshot && matching && (summary_card.is_multiplier || summary_card.is_accumulator ||
        (typeof snapshot.shortcode === 'string' && snapshot.shortcode && snapshot.purchase_time &&
            (snapshot.date_expiry || snapshot.tick_count) && finite(snapshot.profit) != null &&
            finite(snapshot.payout) != null && (done || finite(snapshot.bid_price) != null)));

    return (
        <section className='bot-live-summary' aria-label={localize('Bot trade summary')}>
            {buying && done && (
                <div className='bot-live-summary__pending' role='status'>
                    <strong>{localize('Waiting for purchase confirmation')}</strong>
                    {nextStake}
                </div>
            )}
            <div className='bot-live-summary__status'>
                <strong role='status'>{state}</strong>
                <span>#{trade.contract_id}</span>
            </div>
            <div className='bot-live-summary__spot'>
                <span>{localize('Entry spot')} <b>{displaySpot(trade.entry_spot ?? trade.entry_tick) ?? '—'}</b></span>
                <span>{done ? localize('Exit spot') : localize('Current spot')} <b>{currentSpot ?? '—'}</b></span>
                {!done && ticks != null && ticks > 0 && passed != null &&
                    <span>{Math.min(ticks, Math.max(0, passed))} / {ticks} {localize('ticks')}</span>}
                {remaining != null && remaining > 0 && <span>{remaining} {localize('seconds left')}</span>}
            </div>
            <div className='bot-live-summary__market'>
                {getSymbolDisplayNameSync(symbol) || symbol} · {getContractTypeName(trade)}
            </div>
            <dl className='bot-live-summary__values'>
                <div><dt>{localize('Stake')}</dt><dd>{money(finite(trade.buy_price))}</dd></div>
                <div>
                    <dt>{done ? localize('Final P/L') : localize('Floating P/L')}</dt>
                    <dd className={profit != null && profit > 0 ? 'summary__amount--positive'
                        : profit != null && profit < 0 ? 'summary__amount--negative' : undefined}>{money(profit)}</dd>
                </div>
                <div>
                    <dt>{done ? localize('Payout') : localize('Potential payout')}</dt>
                    <dd>{money(finite(done ? trade.sell_price : trade.payout))}</dd>
                </div>
                <div><dt>{localize('Session P/L')}</dt><dd>{money(transactions.bot_session_profit)}</dd></div>
                {!done && <div><dt>{localize('Contract value')}</dt><dd>{money(finite(trade.bid_price))}</dd></div>}
                <div><dt>{localize('Duration')}</dt><dd>{duration ?? '—'}</dd></div>
            </dl>
            {detailed && snapshot ? (
                <SummaryCard key={trade.contract_id} contract_info={snapshot} is_contract_loading={false} />
            ) : matching && snapshot && !done && Number(snapshot.is_valid_to_sell) === 1 && (
                <ContractCard.Footer
                    contract_info={snapshot}
                    getCardLabels={getCardLabels}
                    is_multiplier={false}
                    is_sell_requested={run_panel.is_sell_requested}
                    onClickSell={run_panel.onClickSell}
                />
            )}
            {delayed && (
                <button type='button' className='bot-live-summary__retry'
                    onClick={() => botObserver.emit('bot.retry_status', trade.contract_id)}>
                    {localize('Check status')}
                </button>
            )}
            {lookup}
        </section>
    );
});

export default LiveBotSummary;
