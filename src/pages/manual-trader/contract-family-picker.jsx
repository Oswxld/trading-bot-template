import React,{useEffect,useRef,useState} from 'react';
import {contractFamily,searchContractFamilies} from './contract-families';

const paths={
    target:'M12 3v3m0 12v3M3 12h3m12 0h3M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
    balance:'M12 3v17m-5 0h10M4 7h16M7 7l-4 7h8L7 7Zm10 0-4 7h8l-4-7Z',
    vertical:'M7 20V4m-4 4 4-4 4 4m6-4v16m-4-4 4 4 4-4',
    trend:'m3 17 6-6 4 4 8-9m-6 0h6v6',
    layers:'m3 9 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5',
    multiply:'m6 6 12 12M18 6 6 18',
    bolt:'m13 2-9 12h7l-1 8 10-13h-8l1-7Z',
};
function Icon({name}){return <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;}
export default function ContractFamilyPicker({value,onChange}){
    const [open,setOpen]=useState(false),[query,setQuery]=useState('');
    const root=useRef(null),trigger=useRef(null),search=useRef(null);
    const current=contractFamily(value);
    const close=()=>{setOpen(false);setQuery('');trigger.current?.focus();};
    useEffect(()=>{
        if(!open)return;
        search.current?.focus();
        const outside=event=>{if(!root.current?.contains(event.target)){setOpen(false);setQuery('');}};
        document.addEventListener('pointerdown',outside);
        return()=>document.removeEventListener('pointerdown',outside);
    },[open]);
    const results=searchContractFamilies(query);
    const groups=[...new Set(results.map(item=>item.group))];
    return <div className="mt-family-picker" ref={root} onKeyDown={event=>{if(open&&event.key==='Escape'){event.preventDefault();close();}}}>
        <span className="mt-family-label">Contract type</span>
        <button ref={trigger} type="button" className="mt-family-trigger" aria-label={'Contract type: '+current.label} aria-expanded={open} aria-controls={open?'mt-family-options':undefined} onClick={()=>{if(open)close();else setOpen(true);}}>
            <Icon name={current.icon}/><span>{current.label}</span><span aria-hidden="true">{open?'⌃':'⌄'}</span>
        </button>
        {open&&<div id="mt-family-options" className="mt-family-options" role="group" aria-label="Available contract families">
            <label className="mt-family-search"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/></svg><input ref={search} type="search" aria-label="Search contract families" placeholder="Search contracts…" value={query} onChange={e=>setQuery(e.target.value)}/></label>
            <div className="mt-family-list">
                {groups.map(group=><div className="mt-family-group" key={group} role="group" aria-label={group}>
                    <span className="mt-family-group-title">{group}</span>
                    {results.filter(item=>item.group===group).map(item=><button key={item.id} type="button" className="mt-family-option" aria-pressed={value===item.id} disabled={!item.selectable} onClick={()=>{onChange(item.id);close();}}>
                        <Icon name={item.icon}/><span>{item.label}</span>{!item.selectable?<small>Unavailable</small>:value===item.id?<span aria-hidden="true">✓</span>:null}
                    </button>)}
                </div>)}
                {!results.length&&<p role="status">No matching contracts.</p>}
            </div>
        </div>}
    </div>;
}
