// Pure sizing policy: no order, balance mutation, or broker request.
export const SIZING_METHODS=[
 ['fixed','Fixed Stake','Keep the stake entered in Trade Setup.'],
 ['multiplier','Stake Multiplier','Multiply the base stake after settled losses.'],
 ['increment','Fixed Increment','Add a specified amount after settled losses.'],
 ['percentage','Balance Percentage','Use a percentage of verified available balance.'],
 ['sequence','Custom Sequence','Use the next configured stake after a settled loss.'],
] as const;
export type StakeSizingConfig={
 method:typeof SIZING_METHODS[number][0];multiplier:string;increment:string;percentage:string;
 sequence:string[];maxStake:string;reset:'win'|'recovery-exit';
};
export const MAX_SIZING_SEQUENCE=20;
export const defaultStakeSizing=():StakeSizingConfig=>({method:'fixed',multiplier:'1.5',increment:'0.10',percentage:'1',sequence:['0.50','0.60','0.75','1.00'],maxStake:'2.00',reset:'win'});
const number=(v:string)=>typeof v==='string'&&v.trim()!==''?Number(v):NaN;
const positive=(n:number)=>Number.isFinite(n)&&n>0;
export function validateStakeSizing(c:StakeSizingConfig,recoveryEnabled:boolean):string[]{
 if(!SIZING_METHODS.some(([key])=>key===c.method))return ['Invalid stake sizing method.'];
 if(c.method==='fixed')return [];
 const errors:string[]=[];
 const cap=number(c.maxStake);
 if(!positive(cap)||cap>1000)errors.push('Maximum stake must be greater than zero and no more than 1,000 account currency units.');
 if(c.method==='multiplier'&&(!Number.isFinite(number(c.multiplier))||number(c.multiplier)<1||number(c.multiplier)>3))errors.push('Choose a multiplier from 1 to 3.');
 if(c.method==='increment'&&(!positive(number(c.increment))||number(c.increment)>1000))errors.push('Enter a positive increment no greater than 1,000.');
 if(c.method==='percentage'&&(!positive(number(c.percentage))||number(c.percentage)>100))errors.push('Choose a balance percentage greater than 0 and no more than 100.');
 if(c.method==='sequence'&&(!c.sequence.length||c.sequence.length>MAX_SIZING_SEQUENCE||c.sequence.some(x=>!positive(number(x))||number(x)>1000||number(x)>cap)))errors.push('Each of the 1–20 sequence stakes must be positive and within the maximum stake.');
 if(c.reset!=='win'&&c.reset!=='recovery-exit')errors.push('Invalid reset rule.');
 if(c.reset==='recovery-exit'&&!recoveryEnabled)errors.push('Enable Recovery Strategy to reset on recovery exit, or select reset after a win.');
 return errors;
}
export type SizingState={config:StakeSizingConfig;lossSteps:number;seen:Set<string>;reason:string};
export function createSizingState(config:StakeSizingConfig,recoveryEnabled:boolean):SizingState{
 return {config:{...config,sequence:[...config.sequence]},lossSteps:0,seen:new Set(),reason:validateStakeSizing(config,recoveryEnabled).join(' ')};
}
// Only call for a uniquely identified, authoritative settled contract.
// Voids and rejected/pending/ambiguous requests do not advance progression.
export function settleSizing(s:SizingState,result:{contractId:string;verified:boolean;profit:number;recoveryExited:boolean}):SizingState{
 if(s.reason||s.config.method==='fixed'||result.verified!==true||typeof result.contractId!=='string'||!result.contractId.trim()||s.seen.has(result.contractId)||!Number.isFinite(result.profit))return s;
 const reset=s.config.reset==='win'?result.profit>0:result.recoveryExited===true;
 return {...s,seen:new Set([...s.seen,result.contractId]),lossSteps:reset?0:result.profit<0?s.lossSteps+1:s.lossSteps};
}
export type StakeDecision={allowed:boolean;stake:number|null;reason:string};
const deny=(reason:string):StakeDecision=>({allowed:false,stake:null,reason});
export function nextSizedStake(s:SizingState,{baseStake,availableBalance,remainingLossBudget,precision=2}:{baseStake:number;availableBalance:number;remainingLossBudget:number;precision?:number}):StakeDecision{
 if(s.reason)return deny(s.reason);
 if(!positive(baseStake)||baseStake>1000||!Number.isFinite(availableBalance)||availableBalance<0||!Number.isFinite(remainingLossBudget)||remainingLossBudget<0||!Number.isInteger(precision)||precision<0||precision>8)return deny('Invalid base stake, balance, risk budget or currency precision.');
 const c=s.config,n=s.lossSteps;
 if(!Number.isSafeInteger(n)||n<0)return deny('Invalid settled-loss progression.');
 let raw=baseStake;
 if(c.method==='multiplier')raw=baseStake*number(c.multiplier)**n;
 if(c.method==='increment')raw=baseStake+number(c.increment)*n;
 if(c.method==='percentage')raw=availableBalance*number(c.percentage)/100;
 if(c.method==='sequence'){
  if(n>=c.sequence.length)return deny('Stake sequence exhausted.');
  raw=number(c.sequence[n]);
 }
 const cap=c.method==='fixed'?1000:number(c.maxStake);
 if(!positive(raw)||raw>cap+1e-9||raw>1000)return deny('Calculated stake exceeds the configured maximum or is invalid.');
 // Round down, never upward into a tighter risk budget. A non-representable
 // fixed stake must be handled by the unchanged existing fixed-stake path.
 const scale=10**precision,stake=Math.floor(raw*scale+1e-8)/scale;
 if(!positive(stake))return deny('Calculated stake is below the currency unit.');
 if(stake>availableBalance+1e-9)return deny('Insufficient available balance for calculated stake.');
 if(stake>remainingLossBudget+1e-9)return deny('Calculated stake would exceed remaining stop-loss budget.');
 return {allowed:true,stake,reason:''};
}

// The live adapter uses a conservative ledger and current broker balance.
// USD is the first supported variable-sizing currency; do not guess the
// precision or minimum of an unfamiliar account currency.
export function liveSizedStake(s:SizingState,{baseStake,balance,brokerBalance,profit,stopLoss,currency}:{baseStake:number;balance:number;brokerBalance:number;profit:number;stopLoss:number;currency:string}):StakeDecision{
 if(currency!=='USD')return deny('Variable stake sizing currently supports USD accounts only.');
 if(!Number.isFinite(balance)||balance<0||!Number.isFinite(brokerBalance)||brokerBalance<0||!Number.isFinite(profit)||!positive(stopLoss))return deny('Verified session balance or stop-loss budget unavailable.');
 return nextSizedStake(s,{baseStake,availableBalance:Math.min(balance,brokerBalance),remainingLossBudget:Math.max(0,stopLoss+profit),precision:2});
}
