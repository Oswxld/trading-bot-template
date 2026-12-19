import type { Forecast } from './prediction-engine';
import type { AnalyzerTick } from '../../features/digit-analyzer/types/digit-analyzer.types';

export type PaperLeg = Readonly<{digit:number;hit:boolean;stakeCents:number;payoutCents:number;profitCents:number}>;
export function paperLegs(digits:readonly number[],actual:number,stakeCents:number,multiplier:number):readonly PaperLeg[]{
    if(digits.length!==3||new Set(digits).size!==3||digits.some(d=>!Number.isInteger(d)||d<0||d>9)||!Number.isInteger(actual)||actual<0||actual>9||!Number.isSafeInteger(stakeCents)||stakeCents<=0||!Number.isSafeInteger(stakeCents*multiplier)||multiplier<=3)throw Error('Invalid simulated round');
    return digits.map(digit=>{const hit=digit===actual,payoutCents=hit?stakeCents*multiplier:0;return {digit,hit,stakeCents,payoutCents,profitCents:payoutCents-stakeCents};});
}

export type ConfirmedLeg = Readonly<{digit:number;contractId:string;accountId:string;symbol:string;priceCents:number;profitCents:number;exitEpoch:number|null;exitSpot:string|null;status:'won'|'lost'}>;
export type LegResult = Readonly<{digit:number;state:'settled';leg:ConfirmedLeg}|{digit:number;state:'not-purchased'|'unconfirmed'}>;
export type RoundAudit = Readonly<{status:'synchronized'|'off-target'|'split-tick'|'incomplete'|'unverified';confirmedProfitCents:number;confirmedCount:number;completeProfitCents:number|null;eligibleForRecovery:boolean}>;
const validEpoch=(value:number|null):value is number=>value!==null&&Number.isSafeInteger(value)&&value>0;
const validSpot=(value:string|null):value is string=>typeof value==='string'&&/^-?\d+(?:\.\d+)?$/.test(value);
/** Compare numeric decimal strings without floating-point price rounding. */
function canonicalSpot(value:string):string{
    const negative=value.startsWith('-'), unsigned=negative?value.slice(1):value;
    const [whole,fraction='']=unsigned.split('.');
    const integer=whole.replace(/^0+(?=\d)/,'');
    const decimals=fraction.replace(/0+$/,'');
    return (negative&&(integer!=='0'||decimals)?'-':'')+integer+(decimals?'.'+decimals:'');
}
/** Settlement evidence, not a prediction-based profit estimate. This audit is
 * deliberately not a purchase transport and is not connected to live funds.
 * A matching timestamp/spot is necessary but not a broker-global tick ID. */
export function auditRound(forecast:Forecast,accountId:string,results:readonly LegResult[],observed:AnalyzerTick|null):RoundAudit{
    const legs:ConfirmedLeg[]=[];
    let invalid=false;
    const seen=new Set<string>(),digits=new Set<number>();
    for(const r of results){
        if(!forecast.digits.includes(r.digit)||digits.has(r.digit)){invalid=true;continue;}
        digits.add(r.digit);
        if(r.state!=='settled')continue;
        const l=r.leg;
        if(l.digit!==r.digit||l.symbol!==forecast.symbol||l.accountId!==accountId||!/^\d+$/.test(l.contractId)||Number(l.contractId)<=0||seen.has(l.contractId)||!Number.isSafeInteger(l.priceCents)||l.priceCents<=0||!Number.isSafeInteger(l.profitCents)||l.profitCents < -l.priceCents){invalid=true;continue;}
        seen.add(l.contractId);legs.push(l);
    }
    const profit=legs.reduce((sum,l)=>sum+l.profitCents,0);
    const complete=!invalid&&forecast.digits.length===3&&new Set(forecast.digits).size===3&&results.length===3&&legs.length===3&&Number.isSafeInteger(profit);
    const base={confirmedProfitCents:profit,confirmedCount:legs.length,completeProfitCents:complete?profit:null,eligibleForRecovery:false};
    if(!complete)return {...base,status:invalid?'unverified':'incomplete'};
    if(!legs.every(l=>validEpoch(l.exitEpoch)&&validSpot(l.exitSpot)))return {...base,status:'unverified'};
    if(legs.some(l=>l.exitEpoch!==legs[0].exitEpoch||canonicalSpot(l.exitSpot!)!==canonicalSpot(legs[0].exitSpot!)))return {...base,status:'split-tick'};
    const target=forecast.sourceEpoch+(/^1HZ\d+V$/.test(forecast.symbol)?1:2);
    if(legs[0].exitEpoch!==target)return {...base,status:'off-target'};
    if(!observed||!observed.id.startsWith(forecast.symbol+':')||observed.epoch!==target||!validSpot(observed.quote)||canonicalSpot(observed.quote)!==canonicalSpot(legs[0].exitSpot!))return {...base,status:'unverified'};
    if(legs.some(l=>l.status!==(l.digit===observed.digit?'won':'lost')||(l.status==='won'?l.profitCents<=0:l.profitCents!==-l.priceCents)))return {...base,status:'unverified'};
    return {...base,status:'synchronized',eligibleForRecovery:true};
}
