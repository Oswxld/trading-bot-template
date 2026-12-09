import type { ReactNode } from 'react';
import brandConfig from '../../../../brand.config.json';

type IconName='chart'|'phone'|'lock'|'check'|'receipt'|'spark'|'bot'|'alert'|'arrow'|'coin';
const paths:Record<IconName,ReactNode>={
 chart:<><path d='M3 3v18h18'/><path d='m6 15 4-5 4 3 5-7'/></>,
 phone:<><rect x='6' y='2' width='12' height='20' rx='3'/><path d='M10 18h4'/></>,
 lock:<><rect x='5' y='10' width='14' height='11' rx='2'/><path d='M8 10V7a4 4 0 0 1 8 0v3'/></>,
 check:<path d='m5 12 4 4L19 6'/>,
 receipt:<><path d='M6 3h12v18l-3-2-3 2-3-2-3 2z'/><path d='M9 8h6M9 12h6'/></>,
 spark:<path d='m12 2-2 8H2l10 12 2-8h8z'/>,
 bot:<><rect x='4' y='7' width='16' height='13' rx='3'/><path d='M12 3v4M8 12h.01M16 12h.01M9 16h6'/></>,
 alert:<><circle cx='12' cy='12' r='9'/><path d='M12 7v6m0 4h.01'/></>,
 arrow:<path d='M4 12h15m-6-6 6 6-6 6'/>,
 coin:<><circle cx='12' cy='12' r='9'/><path d='M9 8h4a2 2 0 0 1 0 4H9m0 0h5a2 2 0 0 1 0 4H9m2-10v12'/></>
};
export function GatewayIcon({name}:{name:IconName}){
 return <svg aria-hidden='true' width='22' height='22' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round'>{paths[name]}</svg>;
}
export function GatewayHeader({accountId,children,back,step}:{accountId?:string;children?:ReactNode;back?:()=>void;step?:string}){
 return <header className='ag-header'>
  <div className='ag-brand-row'><div className='ag-brand'><span className='ag-brand-icon'><GatewayIcon name='chart'/></span><div><strong>{brandConfig.platform.name}</strong><small>Analysis Tool</small></div></div>{accountId&&<span className='ag-account' title={accountId}>{accountId}</span>}</div>
  {(back||step)&&<div className='ag-step-row'>{back?<button type='button' className='ag-back' onClick={back}>← Back</button>:<span/>}{step&&<span className='ag-step'>{step}</span>}</div>}
  {children}
 </header>;
}
export function GatewayStatus({title,children,tone='neutral',icon='alert',loading=false}:{title:string;children?:ReactNode;tone?:'neutral'|'pending'|'success'|'error';icon?:IconName;loading?:boolean}){
 return <div className='ag-status' data-tone={tone}><span className='ag-status-icon'>{loading?<span className='analysis-paywall__spinner' aria-hidden='true'/>:<GatewayIcon name={icon}/>}</span><h2>{title}</h2>{children}</div>;
}
export function GatewayActions({children}:{children:ReactNode}){return <div className='ag-actions'>{children}</div>;}
