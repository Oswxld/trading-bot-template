import {BULK_CONTRACTS,validBulkDigit,isIntegerIn,SINGLE_BATCH_LIMIT} from './bulk-config';
const digitTypes=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const labels=Object.fromEntries(BULK_CONTRACTS);
const positive=n=>n!==null&&n!==undefined&&n!==''&&Number.isFinite(Number(n))&&Number(n)>0;
export function describeBatchPreview({config,valid,session,preflight,running,checking,currency,marketLabel,metrics}){
    // The submitted contract may differ from the configuration (quick execution).
    const snapshot=checking?preflight:running?session:null;
    const active=checking||running;
    const source=snapshot||(!active?config:null);
    const type=source&&(snapshot?source.contractType:source.tradeType);
    const rawDigit=source&&(snapshot?source.digit:source.prediction);
    const digit=isIntegerIn(rawDigit,0,9)?Number(rawDigit):null;
    const requested=source?Number(snapshot?(source.total??source.batchSize):source.quantity):null;
    const stake=source&&positive(source.stake)?Number(source.stake):null;
    const duration=source?Number(snapshot?source.durationTicks:source.duration):null;
    const usable=!!source&&!!labels[type]&&(snapshot||valid)&&validBulkDigit(type,digit)&&positive(stake)&&
        Number.isInteger(requested)&&requested>0&&requested<=SINGLE_BATCH_LIMIT&&Number.isInteger(duration)&&duration>=1&&duration<=10;
    const showProgress=running&&!!session&&!checking;
    return {
        contract:labels[type]?(labels[type]+(digitTypes.has(type)?' · Digit '+(validBulkDigit(type,digit)?digit:'—'):'')):'Checking batch',
        market:source?marketLabel(source.market):null,
        currency:snapshot?.currency||currency,
        duration:usable?duration:null,
        quantity:usable?requested:null,
        stake:usable?stake:null,
        total:usable?stake*requested:null,
        confirmed:showProgress?metrics.confirmed:null,
        confirmedStake:showProgress?metrics.totalStake:null,
        settled:showProgress?metrics.settled:null,
        progress:showProgress&&usable?Math.min(requested,metrics.confirmed):null,
        unresolved:showProgress?metrics.unconfirmed+metrics.unverified:0,
    };
}

/** Text-only header summary. No independent estimate or purchase calculation. */
export function compactBatchPreview(preview){
    const contract=preview.contract.replace(' · Digit ',' ');
    const market=(preview.market||'').replace(/^Volatility\s+/i,'Vol ').replace(/\s+Index$/i,'');
    const contractMarket=[contract,market].filter(Boolean).join(' · ');
    const format=value=>value.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:8});
    const usable=Number.isFinite(preview.stake)&&Number.isInteger(preview.quantity)&&Number.isFinite(preview.total);
    const dollar=preview.currency==='USD';
    const amounts=usable
        ? (dollar?'$':'')+format(preview.stake)+' × '+preview.quantity+' · '+(dollar?'$':'')+format(preview.total)+(dollar?'':' '+(preview.currency||''))
        : 'Stake / contracts —';
    return {contractMarket,amounts,description:contractMarket+'; '+(usable?'Stake '+format(preview.stake)+' '+preview.currency+' per contract, '+preview.quantity+' requested contracts, total requested stake '+format(preview.total)+' '+preview.currency:'Batch amounts unavailable')};
}
