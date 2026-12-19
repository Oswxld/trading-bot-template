import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import ManualReports from './manual-reports';

export function useManualMobile(){
    const [mobile,setMobile]=useState(()=>Boolean(window.matchMedia?.('(max-width:1023px)').matches));
    useEffect(()=>{
        const media=window.matchMedia?.('(max-width:1023px)');
        if(!media)return;
        const update=()=>setMobile(media.matches);
        update();
        media.addEventListener?.('change',update);
        return()=>media.removeEventListener?.('change',update);
    },[]);
    return mobile;
}

export default function MobileManualReports({onClose,execution,simulated,openedAt}){
    const dialogRef=useRef(null),closeRef=useRef(onClose);
    closeRef.current=onClose;
    useEffect(()=>{
        const dialog=dialogRef.current;
        const previous=document.activeElement;
        const root=document.getElementById('root');
        const oldInert=root?.inert;
        const oldOverflow=document.body.style.overflow;
        if(root)root.inert=true;
        document.body.style.overflow='hidden';
        const viewport=window.visualViewport;
        const update=()=>{
            dialog.style.setProperty('--mt-report-top',(viewport?.offsetTop||0)+'px');
            dialog.style.setProperty('--mt-report-left',(viewport?.offsetLeft||0)+'px');
            dialog.style.setProperty('--mt-report-width',(viewport?.width||window.innerWidth)+'px');
            dialog.style.setProperty('--mt-report-height',(viewport?.height||window.innerHeight)+'px');
        };
        update();
        window.addEventListener('resize',update);
        viewport?.addEventListener('resize',update);
        viewport?.addEventListener('scroll',update);
        dialog.querySelector('button')?.focus();
        const keydown=event=>{
            if(event.key==='Escape'){event.preventDefault();closeRef.current();return;}
            if(event.key!=='Tab')return;
            const controls=[...dialog.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(node=>!node.closest('[hidden],[inert]'));
            if(!controls.length){event.preventDefault();dialog.focus();return;}
            if(!dialog.contains(document.activeElement)||(event.shiftKey&&document.activeElement===controls[0])||(!event.shiftKey&&document.activeElement===controls.at(-1))){
                event.preventDefault();(event.shiftKey?controls.at(-1):controls[0]).focus();
            }
        };
        document.addEventListener('keydown',keydown);
        return()=>{
            document.removeEventListener('keydown',keydown);
            window.removeEventListener('resize',update);
            viewport?.removeEventListener('resize',update);
            viewport?.removeEventListener('scroll',update);
            if(root)root.inert=oldInert||false;
            document.body.style.overflow=oldOverflow;
            if(previous?.isConnected)previous.focus();
        };
    },[]);
    return createPortal(<div ref={dialogRef} className="manual-trader mt-mobile-report-overlay" role="dialog" aria-modal="true" aria-label="Manual Trader reports" tabIndex={-1}>
        <header className="mt-mobile-report-header">
            <button type="button" onClick={onClose} aria-label="Back to trading"><span aria-hidden="true">←</span> Back to Trading</button>
            <strong>Manual Trader</strong>
        </header>
        <p className="mt-mobile-report-status" role="status">{execution.reason||execution.status||'Ready'}</p>
        <ManualReports execution={execution} simulated={simulated} openedAt={openedAt}/>
    </div>,document.body);
}
