import { contracts, needsDigit } from './rules.mjs';
import { CONTRACT_ORDER, setupDigitAllowed, setupDigitHint } from './trade-setup-model.mjs';

const icons = {
    DIGITMATCH: <><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></>,
    DIGITDIFF: <><circle cx="12" cy="12" r="9"/><path d="m6 18 12-12"/></>,
    DIGITOVER: <path d="M12 20V4m-6 6 6-6 6 6"/>,
    DIGITUNDER: <path d="M12 4v16m-6-6 6 6 6-6"/>,
    DIGITEVEN: <><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 8a4 4 0 0 1 8 0c0 3-8 5-8 8h8"/></>,
    DIGITODD: <><rect x="3" y="3" width="18" height="18" rx="4"/><path d="m10 9 2-2v10m-3 0h6"/></>,
};
export function ContractPicker({value,disabled,onChange}) {
    return <div className="ct-setup-group custom-trader__wide">
        <span className="custom-trader__field-label">Contract type</span>
        <div className="ct-setup-contracts" role="group" aria-label="Contract type">
            {CONTRACT_ORDER.map(type=><button type="button" key={type} disabled={disabled} aria-pressed={value===type} onClick={()=>{if(!disabled)onChange(type);}}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[type]}</svg>
                <span>{contracts[type]}</span>
            </button>)}
        </div>
    </div>;
}
export function DigitPicker({type,value,alternate='none',disabled,onChange}) {
    if (!needsDigit(type)) return null;
    const selectedValid=setupDigitAllowed(type,value,alternate);
    return <div className="ct-setup-group custom-trader__wide">
        <div className="ct-setup-digit-heading">
            <span className="custom-trader__field-label">Prediction digit / barrier</span>
            <small>{setupDigitHint(type,alternate)}</small>
        </div>
        <div className="ct-setup-digits" role="group" aria-label="Prediction digit">
            {Array.from({length:10},(_,digit)=>{
                const allowed=setupDigitAllowed(type,digit,alternate);
                return <button key={digit} type="button" disabled={disabled||!allowed} data-unavailable={!allowed}
                    aria-label={'Digit '+digit+(allowed?'':' unavailable')} aria-pressed={allowed&&String(value)===String(digit)}
                    onClick={()=>{if(!disabled&&allowed)onChange(String(digit));}}>{digit}</button>;
            })}
        </div>
        {!selectedValid&&<p className="ct-setup-invalid" role="status">Choose an available digit before starting.</p>}
    </div>;
}
