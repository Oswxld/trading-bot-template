import type { DigitOutcomeCounts } from '../types/digit-analyzer.types';
import type { ReactNode } from 'react';

type Props = {
    outcomes: DigitOutcomeCounts | null;
    totalTicks: number;
    sampleSize: number;
    threshold: number;
    onThresholdChange: (digit: number) => void;
    selectedDigit: number;
    onSelectedDigitChange: (digit: number) => void;
};

export function observedShare(count: number | null, total: number): number | null {
    if (count === null || !Number.isSafeInteger(count) || !Number.isSafeInteger(total) ||
        total <= 0 || count < 0 || count > total) return null;
    return count * 100 / total;
}

const formatShare = (share: number | null) => share === null ? '—' : share.toFixed(1) + '%';
const digits = Array.from({ length: 10 }, (_, digit) => digit);
const DigitSelect = ({ label, name, value, onChange }: {
    label: string; name: string; value: number; onChange: (digit: number) => void;
}) => (
    <label className='ac-overview-selector ac-pill'>
        <span>{label}</span>
        <select aria-label={name} value={value} onChange={event => {
            const digit = Number(event.target.value);
            if (digits.includes(digit)) onChange(digit);
        }}>
            {digits.map(digit => <option key={digit} value={digit}>{digit}</option>)}
        </select>
    </label>
);

const icons = {
    parity: <><path d='M12 3v17M5 21h14M4 7h16M7 7l-4 7h8L7 7Zm10 0-4 7h8l-4-7Z'/><path d='M3 14a4 4 0 0 0 8 0m2 0a4 4 0 0 0 8 0'/></>,
    barrier: <><path d='M8 20V4m-4 4 4-4 4 4m4-4v16m-4-4 4 4 4-4'/></>,
    target: <><circle cx='12' cy='12' r='9'/><circle cx='12' cy='12' r='5'/><circle cx='12' cy='12' r='1'/></>,
};

function OutcomeCard({ tone, title, icon, selector, first, second, equal, total }: {
    tone: 'mint' | 'lavender' | 'peach';
    title: string;
    icon: keyof typeof icons;
    selector?: ReactNode;
    first: { label: string; count: number | null };
    second: { label: string; count: number | null };
    equal?: { label: string; count: number | null };
    total: number;
}) {
    const a = observedShare(first.count, total);
    const b = observedShare(second.count, total);
    const e = equal ? observedShare(equal.count, total) : null;
    const valid = a !== null && b !== null && (!equal || e !== null);
    return (
        <article className={'ac-card ac-card--' + tone + ' ac-outcome-card'} aria-label={title}>
            <header className='ac-outcome-heading'>
                <div className='ac-outcome-title'>
                    <span className='ac-outcome-icon ac-pill'>
                        <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>{icons[icon]}</svg>
                    </span>
                    <h3>{title}</h3>
                </div>
                {selector || <span className='ac-observed-label'>Observed</span>}
            </header>
            <div className='ac-outcome-values'>
                <div><span>{first.label}</span><strong>{formatShare(a)}</strong></div>
                <div><span>{second.label}</span><strong>{formatShare(b)}</strong></div>
            </div>
            <div className='ac-outcome-bar' role='img' aria-label={valid
                ? first.label + ' ' + formatShare(a) + ', ' + second.label + ' ' + formatShare(b) + (equal ? ', ' + equal.label + ' ' + formatShare(e) : '')
                : 'No observations available'}>
                {valid && <>
                    <span className='ac-outcome-bar-first' style={{ width: a + '%' }}/>
                    {equal && <span className='ac-outcome-bar-equal' style={{ width: e + '%' }}/>}
                    <span className='ac-outcome-bar-second' style={{ width: b + '%' }}/>
                </>}
            </div>
            {equal && <footer className='ac-outcome-foot'><span>{equal.label}: <strong>{formatShare(e)}</strong></span><span>Observed</span></footer>}
        </article>
    );
}

export default function MarketOverviewCards({ outcomes, totalTicks, sampleSize, threshold, onThresholdChange, selectedDigit, onSelectedDigitChange }: Props) {
    const total = outcomes ? totalTicks : 0;
    return (
        <section className='ac-market-overview' aria-labelledby='ac-overview-heading'>
            <div className='ac-overview-heading'>
                <h3 id='ac-overview-heading'>Observed historical frequencies</h3>
                <span>{total > 0 ? 'Last ' + total.toLocaleString() + ' ticks' + (total < sampleSize ? ' of ' + sampleSize.toLocaleString() : '') : 'Awaiting market data'}</span>
            </div>
            <div className='ac-overview-grid'>
                <OutcomeCard tone='mint' title='Even & Odd' icon='parity' total={total}
                    first={{ label: 'Even', count: outcomes?.even ?? null }}
                    second={{ label: 'Odd', count: outcomes?.odd ?? null }}/>
                <OutcomeCard tone='lavender' title='Over & Under' icon='barrier' total={total}
                    selector={<DigitSelect label='Barrier' name='Over and Under barrier' value={threshold} onChange={onThresholdChange}/>}
                    first={{ label: 'Over ' + threshold, count: outcomes?.over ?? null }}
                    second={{ label: 'Under ' + threshold, count: outcomes?.under ?? null }}
                    equal={{ label: 'Equal to ' + threshold, count: outcomes?.equal ?? null }}/>
                <OutcomeCard tone='peach' title='Matches & Differs' icon='target' total={total}
                    selector={<DigitSelect label='Digit' name='Matches and Differs digit' value={selectedDigit} onChange={onSelectedDigitChange}/>}
                    first={{ label: 'Matches ' + selectedDigit, count: outcomes?.matches ?? null }}
                    second={{ label: 'Differs ' + selectedDigit, count: outcomes?.differs ?? null }}/>
            </div>
        </section>
    );
}
