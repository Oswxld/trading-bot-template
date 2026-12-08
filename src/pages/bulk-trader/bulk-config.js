// Phase 3 configuration. This module performs no network requests or trades.
export const LIMIT = 2000;
export const LEGACY_BATCH_LIMIT = 50;
export const DEFAULT_BULK_CONFIG = Object.freeze({
    "market": "R_100",
    "tradeType": "MATCH_DIFF",
    "prediction": "4",
    "sampleSize": "1000",
    "duration": "1",
    "stake": "0.50",
    "quantity": "1",
    "maxTrades": "2000",
    "maxOpen": "50",
    "batchMode": "single",
    "stopLossEnabled": false,
    "stopLoss": "",
    "takeProfitEnabled": false,
    "takeProfit": ""
});
export function isIntegerIn(value,min,max){return (typeof value==='number'||(typeof value==='string'&&/^\d+$/.test(value)))&&Number.isSafeInteger(Number(value))&&Number(value)>=min&&Number(value)<=max;}

export function positiveAmount(value){return (typeof value==='number'||(typeof value==='string'&&/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)))&&Number.isFinite(Number(value))&&Number(value)>0;}

export function sanitizeBulkConfig(input){
    const value={...DEFAULT_BULK_CONFIG};
    if(!input||typeof input!=='object'||Array.isArray(input))return value;
    if(typeof input.market==='string'&&/^[a-zA-Z0-9_]{1,64}$/.test(input.market))value.market=input.market;
    if(['MATCH_DIFF','OVER_UNDER','EVEN_ODD','RISE_FALL'].includes(input.tradeType))value.tradeType=input.tradeType;
    for(const [field,min,max] of [['prediction',0,9],['sampleSize',10,5000],['duration',1,10],['quantity',1,LIMIT],['maxTrades',1,LIMIT],['maxOpen',1,LIMIT]])if(isIntegerIn(input[field],min,max))value[field]=String(input[field]);
    for(const field of ['stake','stopLoss','takeProfit'])if(positiveAmount(input[field]))value[field]=String(input[field]);
    if(['single','continuous'].includes(input.batchMode))value.batchMode=input.batchMode;
    for(const field of ['stopLossEnabled','takeProfitEnabled'])value[field]=input[field]===true;
    return value;
}

export function validateBulkConfig(config){
    const errors=[];
    if(typeof config.market!=='string'||!config.market)errors.push('Select a market.');
    if(!positiveAmount(config.stake))errors.push('Enter a positive stake.');
    if(!isIntegerIn(config.duration,1,10))errors.push('Duration must be 1–10 ticks.');
    if(!isIntegerIn(config.prediction,0,9))errors.push('Digit must be 0–9.');
    if(!isIntegerIn(config.sampleSize,10,5000))errors.push('Analysis ticks must be 10–5,000.');
    if(!isIntegerIn(config.quantity,1,LIMIT))errors.push('Batch size must be 1–2,000.');
    if(!isIntegerIn(config.maxTrades,1,LIMIT))errors.push('Maximum trades must be 1–2,000.');
    if(!isIntegerIn(config.maxOpen,1,LIMIT))errors.push('Maximum open contracts must be 1–2,000.');
    if(isIntegerIn(config.quantity,1,LIMIT)&&isIntegerIn(config.maxTrades,1,LIMIT)&&Number(config.quantity)>Number(config.maxTrades))errors.push('Batch size cannot exceed maximum trades.');
    if(!['single','continuous'].includes(config.batchMode))errors.push('Select a batch mode.');
    if(config.stopLossEnabled&&!positiveAmount(config.stopLoss))errors.push('Enter a positive Stop Loss or disable it.');
    if(config.takeProfitEnabled&&!positiveAmount(config.takeProfit))errors.push('Enter a positive Take Profit or disable it.');
    const exposure=Number(config.stake)*Number(config.quantity);
    if(!Number.isFinite(exposure)||exposure<=0)errors.push('Requested batch stake must be positive and finite.');
    return {valid:errors.length===0,errors,exposure:errors.length?null:exposure};
}

export function validateBatchBalance(stake,quantity,balance){
    if(!positiveAmount(stake)||!isIntegerIn(quantity,1,LIMIT))return false;
    if(balance===null||balance===undefined||balance===''||!Number.isFinite(Number(balance))||Number(balance)<0)return false;
    const exposure=Number(stake)*Number(quantity);
    return Number.isFinite(exposure)&&exposure<=Number(balance)+Math.min(1e-9,Number(balance)*Number.EPSILON*4);
}

export function legacyConfigBlock(config,openCount=0,legacyLimit=LEGACY_BATCH_LIMIT){
    if(config.batchMode!=='single'||config.stopLossEnabled||config.takeProfitEnabled)return 'Continuous batches and Stop Loss / Take Profit are staged settings. Execution support is not connected yet; disable them to run the existing single-batch engine.';
    if(Number(config.quantity)>legacyLimit)return 'Batch sizes above '+legacyLimit+' are configurable but not executable until the new engine is connected.';
    if(!Number.isSafeInteger(openCount)||openCount<0||Number(config.quantity)+openCount>Number(config.maxOpen))return 'This batch plus existing open contracts exceeds your maximum open contracts. Reduce the batch or wait for settlement.';
    return '';
}

export function makeBulkSessionConfig(config,identity){
    const result=validateBulkConfig(config);
    if(!result.valid)throw Error(result.errors.join(' '));
    if(!identity||!identity.accountId||!identity.currency||!identity.contractType)throw Error('A selected account, currency and contract are required.');
    return Object.freeze({market:config.market,tradeType:config.tradeType,digit:Number(config.prediction),analysisTicks:Number(config.sampleSize),
        durationTicks:Number(config.duration),stake:Number(config.stake),batchSize:Number(config.quantity),maxTrades:Number(config.maxTrades),
        maxOpen:Number(config.maxOpen),batchMode:config.batchMode,stopLoss:config.stopLossEnabled?Number(config.stopLoss):null,
        takeProfit:config.takeProfitEnabled?Number(config.takeProfit):null,requestedStake:result.exposure,
        accountId:identity.accountId,currency:identity.currency,contractType:identity.contractType,buttonLabel:identity.buttonLabel});
}
