// Phase 1: validated configuration only; no purchase or runtime side effects.
export const FAMILIES=[['over-under','Over / Under'],['parity','Even / Odd'],['matches','Matches / Differs']] as const;
export const STRATEGIES=[['smart','Smart Auto'],['probability','Probability Priority'],['roi','ROI Priority'],['balanced','Balanced'],['manual','Manual Barrier']] as const;
export type Family=typeof FAMILIES[number][0];
export type Strategy=typeof STRATEGIES[number][0];
export type ContractType='DIGITOVER'|'DIGITUNDER'|'DIGITEVEN'|'DIGITODD'|'DIGITMATCH'|'DIGITDIFF';
export type RecoveryContract={type:ContractType;digit:number|null};
export const CONTRACTS:Record<Family,readonly (readonly [ContractType,string])[]>={'over-under':[['DIGITOVER','Over'],['DIGITUNDER','Under']],parity:[['DIGITEVEN','Even'],['DIGITODD','Odd']],matches:[['DIGITMATCH','Matches'],['DIGITDIFF','Differs']]};
export type RecoveryConfig={enabled:boolean;afterLosses:number;method:'strategy'|'contract'|'both';selection:'rotate'|'probability'|'roi'|'smart'|'specific';strategies:Strategy[];families:Family[];specificStrategy:Strategy;pattern:'fixed'|'sequence';fixed:RecoveryContract;sequence:RecoveryContract[];maxAttempts:number;exit:'win'|'net-recovered'};
export const MAX_ATTEMPTS=20,MAX_SEQUENCE=20;
export const defaultRecoveryConfig=():RecoveryConfig=>({enabled:false,afterLosses:1,method:'contract',selection:'specific',strategies:['smart','probability','roi','balanced'],families:['over-under','parity','matches'],specificStrategy:'smart',pattern:'fixed',fixed:{type:'DIGITUNDER',digit:7},sequence:[{type:'DIGITUNDER',digit:7},{type:'DIGITOVER',digit:2}],maxAttempts:5,exit:'win'});
export function familyOf(type:ContractType):Family{return type==='DIGITOVER'||type==='DIGITUNDER'?'over-under':type==='DIGITEVEN'||type==='DIGITODD'?'parity':'matches';}
export function validDigit(type:ContractType,digit:number|null):boolean{
 if(!Object.values(CONTRACTS).some(group=>group.some(([key])=>key===type)))return false;
 if(familyOf(type)==='parity')return digit===null;
 return typeof digit==='number'&&Number.isInteger(digit)&&digit>=0&&digit<=9&&!(type==='DIGITUNDER'&&digit===0)&&!(type==='DIGITOVER'&&digit===9);
}
export function defaultContract(type:ContractType):RecoveryContract{return {type,digit:familyOf(type)==='parity'?null:type==='DIGITUNDER'?7:type==='DIGITOVER'?2:1};}
export function contractLabel(c:RecoveryContract):string{return (CONTRACTS[familyOf(c.type)].find(([key])=>key===c.type)?.[1]||'Invalid contract')+(c.digit===null?'':' '+c.digit);}
export function moveStep(seq:RecoveryContract[],index:number,delta:number):RecoveryContract[]{
 const target=index+delta;if(!Number.isInteger(index)||!Number.isInteger(target)||index<0||target<0||index>=seq.length||target>=seq.length)return seq;
 const copy=seq.slice();[copy[index],copy[target]]=[copy[target],copy[index]];return copy;
}
export function validateRecoveryConfig(c:RecoveryConfig):string[]{
 if(!c.enabled)return [];
 const errors:string[]=[];
 if(!['strategy','contract','both'].includes(c.method)||!['rotate','probability','roi','smart','specific'].includes(c.selection)||!['fixed','sequence'].includes(c.pattern)||!['win','net-recovered'].includes(c.exit))errors.push('Invalid recovery selection or exit rule.');
 if(!STRATEGIES.some(([key])=>key===c.specificStrategy)||c.strategies.some(v=>!STRATEGIES.some(([key])=>key===v))||c.families.some(v=>!FAMILIES.some(([key])=>key===v)))errors.push('Invalid recovery strategy or contract family.');
 if(!Number.isInteger(c.afterLosses)||c.afterLosses<1||c.afterLosses>20)errors.push('Choose 1–20 consecutive losses.');
 if(!Number.isInteger(c.maxAttempts)||c.maxAttempts<1||c.maxAttempts>MAX_ATTEMPTS)errors.push('Choose 1–20 recovery attempts.');
 if(c.method!=='contract'&&c.selection==='rotate'&&!c.strategies.length)errors.push('Select at least one analysis strategy.');
 if(c.method!=='strategy'&&c.selection!=='specific'&&!c.families.length)errors.push('Select at least one contract family.');
 if(c.method!=='strategy'&&c.selection==='specific'){const steps=c.pattern==='fixed'?[c.fixed]:c.sequence;if(!steps.length||steps.length>MAX_SEQUENCE||steps.some(step=>!validDigit(step.type,step.digit)))errors.push('Choose valid recovery contracts and digits.');}
 if(c.method==='strategy'&&c.selection==='specific'&&c.specificStrategy==='manual')errors.push('Manual Barrier requires a specific contract. Select Switch both.');
 return errors;
}
