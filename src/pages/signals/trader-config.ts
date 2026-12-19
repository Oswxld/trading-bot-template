import {SIGNAL_CONTRACTS,SIGNAL_SAMPLE_SIZES,type SignalFamily,type SignalSampleSize,type DiscoveryMode,type EvidenceFilter} from './signal-scoring';
import type {ScanPreferences} from './market-scanner';
import type {LoadedSignal} from './signal-transfer';
export type TraderConfig={
 execution:'paper'|'broker';marketMode:'auto'|'specific';symbol:string;family:SignalFamily;contractKey:string;
 stake:string;paperBalance:string;entryMode:'smart'|'manual';entryDigit:number;minutes:string;autoRescan:boolean;
 sampleSize:SignalSampleSize;discoveryMode:DiscoveryMode;minStrength:EvidenceFilter;minObservations:string;restrictContract:boolean;
 recovery:'fixed'|'martingale'|'cumulative';multiplier:string;maxAttempts:string;unlimitedAttempts:boolean;
 recoveryTarget:'base'|'custom';recoveryProfit:string;cycleLimit:string;failure:'reset'|'pause'|'stop';
 takeEnabled:boolean;takeMode:'manual'|'wins';takeAmount:string;takeWins:string;
 stopLoss:string;maxStake:string;maxDrawdown:string;minBalance:string;maxTrades:string;sessionMinutes:string;trailingActivation:string;trailingStop:string;
};
export const defaultTraderConfig=():TraderConfig=>({
 execution:'paper',marketMode:'auto',symbol:'R_100',family:'over-under',contractKey:'',stake:'1',paperBalance:'100',entryMode:'smart',entryDigit:0,minutes:'10',autoRescan:false,
 sampleSize:1000,discoveryMode:'balanced',minStrength:'any',minObservations:'10',restrictContract:true,recovery:'fixed',multiplier:'2',maxAttempts:'4',unlimitedAttempts:false,
 recoveryTarget:'base',recoveryProfit:'1',cycleLimit:'',failure:'stop',takeEnabled:false,takeMode:'manual',takeAmount:'',takeWins:'10',
 stopLoss:'10',maxStake:'5',maxDrawdown:'10',minBalance:'',maxTrades:'100',sessionMinutes:'',trailingActivation:'',trailingStop:''
});
export function configFromSignal(c:TraderConfig,d:LoadedSignal):TraderConfig{
 return {...c,marketMode:'specific',symbol:d.symbol,family:d.signal.candidate.contract.family,contractKey:d.contractKey,entryDigit:d.entryDigit,sampleSize:d.signal.sampleSize,discoveryMode:d.signal.discoveryMode,minStrength:'any',execution:d.signal.discoveryMode==='strict'?c.execution:'paper'};
}
export function traderScanPreferences(c:TraderConfig,currency:string):ScanPreferences{
 const n=Number(c.minObservations);
 if(!Number.isInteger(n)||n<1||n>2000)throw Error('Minimum observations must be a whole number from 1 to 2000.');
 if(!['strict','balanced','exploratory'].includes(c.discoveryMode)||!['any','moderate','strong'].includes(c.minStrength))throw Error('Select a valid discovery mode and evidence filter.');
 if(!SIGNAL_SAMPLE_SIZES.includes(c.sampleSize))throw Error('Select a valid sample size.');
 if(c.marketMode==='specific'&&!/^R_(10|25|50|75|100)$|^1HZ\d+V$/.test(c.symbol))throw Error('Select a supported market.');
 if(c.contractKey&&!SIGNAL_CONTRACTS.some(x=>x.key===c.contractKey&&x.family===c.family))throw Error('Select a contract in the chosen family.');
 if(c.entryMode==='manual'&&(!Number.isInteger(c.entryDigit)||c.entryDigit<0||c.entryDigit>9))throw Error('Select an entry digit from 0 to 9.');
 return {sampleSize:c.sampleSize,family:c.family,contractKey:c.contractKey||undefined,symbols:c.marketMode==='specific'?[c.symbol]:undefined,entryDigit:c.entryMode==='manual'?c.entryDigit:undefined,discoveryMode:c.discoveryMode,minStrength:c.minStrength,minObservations:n,currency,referenceStake:1,quoteSource:'broker'};
}
