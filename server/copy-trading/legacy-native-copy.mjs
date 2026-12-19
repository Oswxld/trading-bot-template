// Native legacy Options copy management. Deriv owns the copying relationship.
// No order placement, database, follower scheduler, or credential persistence.
import {nativeCopyConfig} from './copy-provider.mjs';
import {withLegacyCopySession,nativeError,validLegacyToken,validLegacyMasterToken,validLegacyLoginid} from './legacy-copy-session.mjs';

const fail=code=>{throw nativeError(code);};
const isObject=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
const shape=(o,required,optional=[])=>isObject(o)&&required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||optional.includes(k));
const assetPattern=/^\w{4,128}$/;
const typePattern=/^\w{3,128}$/;
const positive=v=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const filterList=(list,pattern)=>Array.isArray(list)&&list.every(v=>typeof v==='string'&&pattern.test(v));
const fieldList=(v,pattern)=>{if(!filterList(v,pattern))fail('LEGACY_BAD_REQUEST');return [...new Set(v)];};

export function nativeCopyFilters(input){
 if(!shape(input,[],['minTradeStake','maxTradeStake','assets','tradeTypes']))fail('LEGACY_BAD_REQUEST');
 const result={};
 for(const [inputKey,wire] of [['minTradeStake','min_trade_stake'],['maxTradeStake','max_trade_stake']]){
  if(input[inputKey]===undefined)continue;
  if(!positive(input[inputKey]))fail('LEGACY_INVALID_STAKE_LIMIT');
  result[wire]=input[inputKey];
 }
 if(result.min_trade_stake!==undefined&&result.max_trade_stake!==undefined&&result.min_trade_stake>=result.max_trade_stake)
  fail('LEGACY_INVALID_STAKE_LIMIT');
 for(const [key,wire,pattern] of [['assets','assets',assetPattern],['tradeTypes','trade_types',typePattern]]){
  if(input[key]===undefined)continue;
  const list=fieldList(input[key],pattern);
  if(list.length)result[wire]=list;
 }
 return result;
}

// Convert documented broker data to a public shape without tokens or personal
// account settings. The token field in copytrading_list stays server-side.
async function getLinks(session){
 const data=await session.request({copytrading_list:1});
 if(!isObject(data)||!Array.isArray(data.copiers)||!Array.isArray(data.traders)||
    ![...data.copiers,...data.traders].every(row=>validLegacyLoginid(row?.loginid)))fail('LEGACY_RESPONSE_INVALID');
 const ids=data.traders.map(row=>row.loginid);
 if(new Set(ids).size!==ids.length)fail('LEGACY_RESPONSE_INVALID');
 return data;
}
function filtersFromLink(row){
 // Do not display an invalid or unknown broker limit as an unlimited setting.
 for(const v of [row.min_trade_stake,row.max_trade_stake])if(v!=null&&!positive(v))fail('LEGACY_RESPONSE_INVALID');
 if(row.assets!==undefined&&!filterList(row.assets,assetPattern)||row.trade_types!==undefined&&!filterList(row.trade_types,typePattern))
  fail('LEGACY_RESPONSE_INVALID');
 return {minTradeStake:row.min_trade_stake??null,maxTradeStake:row.max_trade_stake??null,
  assets:row.assets??[],tradeTypes:row.trade_types??[]};
}
const linkSummary=data=>({
 copiers:data.copiers.map(row=>({accountId:row.loginid})),
 traders:data.traders.map(row=>({accountId:row.loginid,...filtersFromLink(row)}))
});
const scope=(session,...required)=>{if(!required.every(s=>session.account.scopes.includes(s)))fail('LEGACY_SCOPE_REQUIRED');};
const real=session=>{if(session.account.accountType!=='real')fail('LEGACY_REAL_ACCOUNT_REQUIRED');};
async function allowCopiers(session){
 const result=await session.request({get_settings:1});
 if(!isObject(result)||![0,1].includes(result.allow_copiers))fail('LEGACY_ROLE_UNVERIFIED');
 return result.allow_copiers===1;
}
const accountSummary=({accountId,accountType,currency,scopes})=>({accountId,accountType,currency,scopes});
function statisticsSummary(data){
 if(!isObject(data))fail('LEGACY_RESPONSE_INVALID');
 const result={};
 for(const k of ['active_since','avg_duration','avg_loss','avg_profit','copiers','last_12months_profitable_trades','performance_probability','total_trades','trades_profitable'])
  if(typeof data[k]==='number'&&Number.isFinite(data[k]))result[k]=data[k];
 for(const [key,pattern] of [['monthly_profitable_trades',/^\d{4}-\d{2}$/],['yearly_profitable_trades',/^\d{4}$/],['trades_breakdown',/^\w+$/]]){
  if(!isObject(data[key]))continue;
  result[key]=Object.fromEntries(Object.entries(data[key]).filter(([k,v])=>pattern.test(k)&&typeof v==='number'&&Number.isFinite(v)));
 }
 if(!Number.isInteger(result.total_trades)||result.total_trades<0)fail('LEGACY_RESPONSE_INVALID');
 return result;
}
function acknowledgement(value){if(value!==1)fail('LEGACY_CHANGE_UNCONFIRMED');}
export function validateNativeAction(input){
 const common=['action','accountId'];
 if(input?.action==='connect'){
  if(!shape(input,['action']))fail('LEGACY_BAD_REQUEST');
 }else{
  if(!isObject(input)||!validLegacyLoginid(input.accountId))fail('LEGACY_BAD_REQUEST');
  switch(input.action){
   case 'status': if(!shape(input,common))fail('LEGACY_BAD_REQUEST');break;
   case 'master-preview':
    if(!shape(input,[...common,'masterToken'])||!validLegacyMasterToken(input.masterToken))fail('LEGACY_BAD_REQUEST');break;
   case 'verify-master-token':
    if(!shape(input,[...common,'masterToken'])||!validLegacyMasterToken(input.masterToken))fail('LEGACY_BAD_REQUEST');break;
   case 'statistics':
    if(!shape(input,[...common,'traderId'])||!validLegacyLoginid(input.traderId))fail('LEGACY_BAD_REQUEST');break;
   case 'set-allow-copiers':
    if(!shape(input,[...common,'allowCopiers'])||typeof input.allowCopiers!=='boolean')fail('LEGACY_BAD_REQUEST');break;
   case 'start':
    if(!shape(input,[...common,'masterAccountId','masterToken','filters'])||!validLegacyLoginid(input.masterAccountId)||!validLegacyMasterToken(input.masterToken))
     fail('LEGACY_BAD_REQUEST');
    nativeCopyFilters(input.filters);break;
   case 'stop':
    if(!shape(input,[...common,'masterAccountId'])||!validLegacyLoginid(input.masterAccountId))fail('LEGACY_BAD_REQUEST');break;
   default:fail('LEGACY_BAD_REQUEST');
  }
 }
 return input;
}

export async function performNativeCopyAction(input,{credential,env=process.env,socketFactory,signal,timeoutMs}={}){
 const config=nativeCopyConfig(env);
 if(!config)fail('LEGACY_COPY_UNAVAILABLE');
 const command=validateNativeAction(input);
 if(!validLegacyToken(credential))fail('LEGACY_TOKEN_REJECTED');
 if((command.action==='start'||command.action==='set-allow-copiers'&&command.allowCopiers)&&!config.linksEnabled)
  fail('LEGACY_LINKS_DISABLED');
 const connect=(token,run)=>withLegacyCopySession({appId:config.appId,token,socketFactory,signal,timeoutMs},run);
 return connect(credential,async session=>{
  const account=accountSummary(session.account);
  if(command.action==='connect')return {account,linksEnabled:config.linksEnabled};
  if(account.accountId!==command.accountId)fail('LEGACY_ACCOUNT_MISMATCH');
  const preview=async token=>{
   if(token===credential)fail('LEGACY_SELF_COPY');
   return connect(token,async master=>{
    if(master.account.scopes.length!==1||master.account.scopes[0]!=='read')fail('LEGACY_READ_ONLY_MASTER_TOKEN_REQUIRED');
    real(master);
    if(master.account.accountId===account.accountId)fail('LEGACY_SELF_COPY');
    if(master.account.currency!==account.currency)fail('LEGACY_CURRENCY_MISMATCH');
    if(!await allowCopiers(master))fail('LEGACY_MASTER_NOT_ACCEPTING_COPIERS');
    return {accountId:master.account.accountId,accountType:master.account.accountType,currency:master.account.currency};
   });
  };
  switch(command.action){
   case 'status':{
    scope(session,'read','admin');
    const allowed=account.accountType==='real'?await allowCopiers(session):false;
    const links=linkSummary(await getLinks(session));
    return {account,allowCopiers:allowed,linksEnabled:config.linksEnabled,...links};
   }
   case 'master-preview':{
    real(session);
    return {master:await preview(command.masterToken)};
   }
   case 'verify-master-token':{
    // A master may share only a separate, read-only token for the exact
    // broker-verified account. Never echo either credential to the browser.
    real(session);scope(session,'read','admin');
    if(!await allowCopiers(session))fail('LEGACY_MASTER_NOT_ACCEPTING_COPIERS');
    if(command.masterToken===credential)fail('LEGACY_READ_ONLY_MASTER_TOKEN_REQUIRED');
    return connect(command.masterToken,async master=>{
     if(master.account.scopes.length!==1||master.account.scopes[0]!=='read')fail('LEGACY_READ_ONLY_MASTER_TOKEN_REQUIRED');
     real(master);
     if(master.account.accountId!==account.accountId||master.account.currency!==account.currency)fail('LEGACY_ACCOUNT_MISMATCH');
     if(!await allowCopiers(master))fail('LEGACY_MASTER_NOT_ACCEPTING_COPIERS');
     return {master:{accountId:account.accountId,accountType:account.accountType,currency:account.currency},readOnly:true};
    });
   }
   case 'statistics':
    return {traderId:command.traderId,statistics:statisticsSummary(await session.request({copytrading_statistics:1,trader_id:command.traderId}))};
   case 'set-allow-copiers':{
    real(session);scope(session,'read','admin');
    if(command.allowCopiers&&(await getLinks(session)).traders.length)fail('LEGACY_ROLE_CONFLICT');
    const allowed=await allowCopiers(session);
    if(allowed===command.allowCopiers)return {accountId:account.accountId,allowCopiers:allowed,changed:false};
    acknowledgement(await session.request({set_settings:1,allow_copiers:command.allowCopiers?1:0}));
    return {accountId:account.accountId,allowCopiers:command.allowCopiers,changed:true};
   }
   case 'start':{
    real(session);scope(session,'read','trade','admin');
    if(await allowCopiers(session))fail('LEGACY_ROLE_CONFLICT');
    const master=await preview(command.masterToken);
    if(master.accountId!==command.masterAccountId)fail('LEGACY_ACCOUNT_MISMATCH');
    const links=await getLinks(session);
    if(links.traders.some(row=>row.loginid===master.accountId))fail('LEGACY_ALREADY_FOLLOWING');
    // Pass the filters exactly. Deriv decides eligibility and stake calculation.
    acknowledgement(await session.request({copy_start:command.masterToken,...nativeCopyFilters(command.filters)}));
    return {accountId:account.accountId,masterAccountId:master.accountId,state:'started'};
   }
   case 'stop':{
    // Stopping existing copying is allowed even with activation gated, and
    // does not require the master to remain eligible or their token to authorize.
    scope(session,'admin','trade');
    const link=(await getLinks(session)).traders.find(row=>row.loginid===command.masterAccountId);
    if(!link)return {accountId:account.accountId,masterAccountId:command.masterAccountId,state:'not_following'};
    if(!validLegacyMasterToken(link.token))fail('LEGACY_RESPONSE_INVALID');
    acknowledgement(await session.request({copy_stop:link.token}));
    return {accountId:account.accountId,masterAccountId:command.masterAccountId,state:'stopped'};
   }
   default:fail('LEGACY_BAD_REQUEST');
  }
 });
}
