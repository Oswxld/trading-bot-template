import {useId,useRef} from 'react';

const icons={
    execution:<><path d="M3 18a9 9 0 1 1 18 0H3Z"/><path d="m12 15 4-5M6 14h1m5-7v1m5 6h1"/></>,
    alternation:<><path d="M3 8h18m-4-4 4 4-4 4M21 16H3m4-4-4 4 4 4"/></>,
    sizing:<><path d="M3 20h18M5 15l5-5 4 3 6-9M15 4h5v5"/><path d="M5 19v-1m5 1v-5m5 5v-3m5 3v-7"/></>,
    recovery:<><path d="M20 10a8 8 0 0 0-14-5L3 8m0-5v5h5M4 14a8 8 0 0 0 14 5l3-3m0 5v-5h-5"/></>,
    risk:<><path d="m12 3 8 3v6c0 5-3 8-8 10-5-2-8-5-8-10V6l8-3Z"/><path d="m8 12 3 3 5-6"/></>,
};
export function ConfigurationCard({kind,title,description,children,toggle}){
    const details=useRef(null),id=useId();
    return <section className={'ct-config-card ct-clay-card ct-config-card--'+kind+(toggle?' ct-config-card--switch':'')}>
        <details ref={details} className="ct-config-details">
            <summary>
                <span className="ct-config-icon ct-clay-pill"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[kind]}</svg></span>
                <span className="ct-config-caption"><strong>{title}</strong>{description&&<small>{description}</small>}</span>
                <span className="ct-config-chevron" aria-hidden="true"/>
            </summary>
            <div className="ct-config-body" id={id}>{children}</div>
        </details>
        {toggle&&<button type="button" role="switch" aria-label={'Enable '+title.toLowerCase()} aria-checked={toggle.checked}
            aria-controls={id} disabled={toggle.disabled} className="ct-config-switch" onClick={()=>{
                if(toggle.disabled)return;
                const enabled=!toggle.checked;toggle.onChange(enabled);
                if(details.current)details.current.open=enabled;
            }}><span aria-hidden="true"/></button>}
    </section>;
}
export function SegmentedChoice({label,options,value,onChange,disabled}){
    return <div className="ct-config-choice custom-trader__wide">
        <span className="custom-trader__field-label">{label}</span>
        <div className="ct-config-segments ct-clay-inset" role="group" aria-label={label}>
            {options.map(([key,title])=><button type="button" key={String(key)} disabled={disabled} aria-pressed={key===value} onClick={()=>{if(!disabled)onChange(key);}}>{title}</button>)}
        </div>
    </div>;
}
