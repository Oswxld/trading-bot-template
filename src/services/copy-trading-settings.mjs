// Shared pure settings contract. No broker requests, persistence, activation
// or credential access. All monetary amounts are decimal strings in the
// follower's broker-verified account currency, never JS floating point stakes.
export const COPY_SETTINGS_VERSION=1;
export const COPY_SETTINGS_BOUNDS=Object.freeze({maxMoneyMinor:100000000,maxMultiplierMinor:10000,maxConcurrent:100});
const fields=['mode','fixedStake','multiplier','maxStake','maxConcurrent','stopLoss','takeProfit'];
const modes=['fixed','exact','multiplier'];
function amount(value,max){
 if(typeof value!=='string'||! /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(value))return null;
 const [whole,fraction='']=value.split('.');
 const minor=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 if(!Number.isSafeInteger(minor)||minor<1||minor>max)return null;
 return {minor,decimal:`${Math.floor(minor/100)}.${String(minor%100).padStart(2,'0')}`};
}
function count(value){
 if(typeof value!=='number'&&!(typeof value==='string'&&/^[1-9]\d{0,2}$/.test(value)))return null;
 const n=Number(value);
 return Number.isSafeInteger(n)&&n>=1&&n<=COPY_SETTINGS_BOUNDS.maxConcurrent?n:null;
}
export function validateCopySettings(input){
 const errors={};
 const invalid=()=>Object.freeze({ok:false,errors:Object.freeze(errors),settings:null});
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==fields.length||!fields.every(k=>Object.hasOwn(input,k))){
  errors.form='INVALID_SETTINGS_SHAPE';return invalid();
 }
 if(!modes.includes(input.mode))errors.mode='INVALID_SIZING_MODE';
 const amounts={};
 for(const field of ['maxStake','stopLoss','takeProfit']){
  amounts[field]=amount(input[field],COPY_SETTINGS_BOUNDS.maxMoneyMinor);
  if(!amounts[field])errors[field]='POSITIVE_DECIMAL_REQUIRED';
 }
 if(input.mode==='fixed'){
  amounts.fixedStake=amount(input.fixedStake,COPY_SETTINGS_BOUNDS.maxMoneyMinor);
  if(!amounts.fixedStake)errors.fixedStake='POSITIVE_DECIMAL_REQUIRED';
 }else if(input.fixedStake!==null)errors.fixedStake='INACTIVE_FIELD_MUST_BE_NULL';
 if(input.mode==='multiplier'){
  amounts.multiplier=amount(input.multiplier,COPY_SETTINGS_BOUNDS.maxMultiplierMinor);
  if(!amounts.multiplier)errors.multiplier='POSITIVE_MULTIPLIER_REQUIRED';
 }else if(input.multiplier!==null)errors.multiplier='INACTIVE_FIELD_MUST_BE_NULL';
 const maxConcurrent=count(input.maxConcurrent);
 if(maxConcurrent===null)errors.maxConcurrent='INVALID_CONCURRENCY_LIMIT';
 if(amounts.fixedStake&&amounts.maxStake&&amounts.fixedStake.minor>amounts.maxStake.minor)errors.fixedStake='FIXED_STAKE_EXCEEDS_LIMIT';
 if(amounts.maxStake&&amounts.stopLoss&&amounts.maxStake.minor>amounts.stopLoss.minor)errors.maxStake='STAKE_EXCEEDS_STOP_LOSS';
 if(Object.keys(errors).length)return invalid();
 return Object.freeze({ok:true,errors:Object.freeze({}),settings:Object.freeze({
  mode:input.mode,fixedStake:amounts.fixedStake?.decimal??null,multiplier:amounts.multiplier?.decimal??null,
  maxStake:amounts.maxStake.decimal,maxConcurrent,stopLoss:amounts.stopLoss.decimal,takeProfit:amounts.takeProfit.decimal
 })});
}
// Browser draft adapter. Mode changes may retain unsaved inactive values for
// convenience; only the explicitly selected mode is included in the payload.
// The server must still validate the resulting payload independently.
export function validateCopySettingsDraft(draft){
 if(!draft||typeof draft!=='object')return validateCopySettings(draft);
 return validateCopySettings({mode:draft.mode,fixedStake:draft.mode==='fixed'?draft.fixedStake:null,
  multiplier:draft.mode==='multiplier'?draft.multiplier:null,maxStake:draft.maxStake,maxConcurrent:draft.maxConcurrent,
  stopLoss:draft.stopLoss,takeProfit:draft.takeProfit});
}
