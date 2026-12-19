import type {ValidatedSignal} from './signal-scoring';
import type {SignalMarketScanner} from './market-scanner';

/** A draft is tied to the exact frozen scan result and scanner instance.
 * It contains no order intent, proposal ID or execution authorization. */
export type LoadedSignal=Readonly<{
 accountId:string;scanner:SignalMarketScanner;signal:ValidatedSignal;loadedAt:number;
 marketName:string;symbol:string;contractKey:string;entryDigit:number;duration:1;
}>;
export function loadSignal(scanner:SignalMarketScanner|null,expected:ValidatedSignal,accountId:string,authorized:boolean,now=Date.now()):LoadedSignal|null{
 if(!scanner||!accountId||!authorized||!Number.isFinite(now)||now<expected.evaluatedAt||now>=expected.quoteExpiresAt)return null;
 // Do not silently substitute a newer scan result for the card the user clicked.
 if(!scanner.qualified().includes(expected))return null;
 const row=scanner.snapshot().rows.find(r=>r.market.symbol===expected.symbol&&r.result?.signal===expected);
 if(!row)return null;
 return Object.freeze({accountId,scanner,signal:expected,loadedAt:now,marketName:row.market.displayName,symbol:expected.symbol,contractKey:expected.candidate.contract.key,entryDigit:expected.candidate.entryDigit,duration:1});
}
export function loadedSignalCurrent(draft:LoadedSignal|null,scanner:SignalMarketScanner|null,accountId:string,authorized:boolean,now=Date.now()){
 return !!draft&&!!scanner&&draft.scanner===scanner&&draft.accountId===accountId&&authorized&&
 Number.isFinite(now)&&now>=draft.loadedAt&&now<draft.signal.quoteExpiresAt&&scanner.qualified().includes(draft.signal);
}
