import {quickDigitOptions,quickShortcutOptions} from './bulk-quick-trades-model.mjs';

function QuickHeader({kind,title,children}){
    return <header className='bt-quick-header'>
        <span className='bt-quick-icon' aria-hidden='true'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round'>
            {kind==='digit'?<><path d='M8 13V5a2 2 0 0 1 4 0v6l2-1 5 2v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-4-2l-4-5a2 2 0 0 1 3-2l1 1'/><path d='M4 4V2m11 2V2'/></>:<><path d='M7 19V5M3 9l4-4 4 4M17 5v14m-4-4 4 4 4-4'/></>}
        </svg></span><h2>{title}</h2>{children}
    </header>;
}
export function QuickDigitTrading({type,label,prediction,locked,valid,availableContracts,onExecute,onBlocked,realMoney}){
    const options=quickDigitOptions({type,prediction,locked,valid,availableContracts});
    return <section className='bt-quick-card bt-clay-card' aria-label='Quick digit trading'>
        <QuickHeader kind='digit' title='Quick Digit Trading'><span className='bt-quick-badge'>{label}</span></QuickHeader>
        <p className='bt-quick-description'>Tap a digit to execute the configured batch immediately.</p>
        <div className='bt-quick-digits' role='group' aria-label='Immediate digit execution'>
            {options.map(d=><button key={d.digit} type='button' aria-label={'Execute '+label+' '+d.digit} data-selected={d.selected}
                disabled={locked} aria-disabled={d.disabled} onClick={()=>{if(!d.disabled)onExecute(d.digit);else onBlocked?.(d.digit);}}>{d.digit}</button>)}
        </div>
        {realMoney&&<p className='bt-quick-warning' role='note'>Real account — tapping places live orders immediately.</p>}
    </section>;
}
export function QuickOverUnder({items,quotes,locked,valid,availableContracts,onExecute,onBlocked,realMoney}){
    const options=quickShortcutOptions({items,quotes,locked,valid,availableContracts});
    return <section className='bt-quick-card bt-clay-card' aria-label='Quick Over / Under'>
        <QuickHeader kind='shortcut' title='Quick Over / Under'/>
        <div className='bt-quick-shortcuts' role='group' aria-label='Immediate Over and Under execution'>
            {options.map(item=><button key={item.id} type='button' data-contract-type={item.type} disabled={locked} aria-disabled={item.disabled}
                aria-label={'Execute '+item.label+(item.id.endsWith('-selected')?' (selected digit)':'')} title={item.label+' · '+(item.payout==='—'?'Indicative payout unavailable':'Indicative gross payout '+item.payout)}
                onClick={()=>{if(!item.disabled)onExecute(item.type,item.label,item.digit);else onBlocked?.(item.type,item.digit);}}>
                <strong>{item.label}</strong><small>{item.payout}</small>
            </button>)}
        </div>
        <p className='bt-quick-description'>Indicative gross payout multipliers may change before execution. Tap a shortcut to execute immediately.</p>
        {realMoney&&<p className='bt-quick-warning' role='note'>Real account — tapping places live orders immediately.</p>}
    </section>;
}
