// Optional process-local warm connections, designed for a long-lived server.
// A serverless cold start always establishes a new authenticated session.
// Only the credential- and tenant-bound key is retained, never the PAT.
import {createHash} from 'node:crypto';
export const defaultCopySocketFactory=url=>new WebSocket(url);
const idle=new Map();
const IDLE_MS=60_000,MAX_AGE_MS=300_000,MAX_IDLE=256;
const failure=()=>Error('COPY_BROKER_SESSION_UNAVAILABLE');
function discard(entry){
 clearTimeout(entry.timer);if(idle.get(entry.key)===entry)idle.delete(entry.key);
 try{entry.socket.close();}catch{}
}
export function clearWarmCopySessions(){for(const e of idle.values())discard(e);}
function valid(entry){return entry.socket.readyState===1&&Date.now()-entry.created<MAX_AGE_MS;}
function cache(entry){
 if(!valid(entry)){discard(entry);return;}
 const other=idle.get(entry.key);if(other)discard(other);
 while(idle.size>=MAX_IDLE)discard(idle.values().next().value);
 idle.set(entry.key,entry);
 entry.timer=setTimeout(()=>discard(entry),IDLE_MS);entry.timer.unref?.();
}
function waitOpen(socket,timeout){
 if(socket.readyState===1)return Promise.resolve();
 return new Promise((resolve,reject)=>{
  let timer;
  const finish=err=>{
   clearTimeout(timer);
   for(const [n,fn] of [['open',open],['error',error],['close',error]])socket.removeEventListener(n,fn);
   if(err)reject(err);else resolve();
  };
  const open=()=>finish(),error=()=>finish(failure());
  for(const [n,fn] of [['open',open],['error',error],['close',error]])socket.addEventListener(n,fn);
  timer=setTimeout(error,timeout);
  if(socket.readyState===1)open();else if(socket.readyState>=2)error();
 });
}
// Caller must freshly verify ownership and retain a durable reservation before
// acquiring. Per-lease requests are strictly serial and request IDs never repeat
// on a socket. An ambiguous buy always discards its connection without retry.
export async function leaseWarmCopySession({env,appId,accountId,accountType,currency,token,socketFactory,connect,timeoutMs,active}){
 if(!['real','demo'].includes(accountType)||!env.COPY_TRADING_DATABASE_ROLE||!active())throw failure();
 const key=createHash('sha256').update(JSON.stringify([env.COPY_TRADING_DATABASE_ROLE,env.COPY_TRADING_MASTER_REAL_ACCOUNT,
  env.COPY_TRADING_MASTER_DEMO_ACCOUNT,appId,accountId,accountType,currency,token])).digest('hex');
 let e=idle.get(key);
 if(e){idle.delete(key);clearTimeout(e.timer);if(!valid(e)||e.factory!==socketFactory){discard(e);e=null;}}
 if(!e){
  const url=await connect();
  if(!active())throw failure();
  const socket=socketFactory(url);
  e={key,socket,factory:socketFactory,created:Date.now(),nextId:1,timer:null};
  try{await waitOpen(socket,timeoutMs);}catch(err){discard(e);throw err;}
 }
 let finished=false,pending=false;
 const release=retain=>{
  if(finished)return;finished=true;
  if(retain&&!pending)cache(e);else discard(e);
 };
 const request=(frame,timeout,check=()=>true)=>{
  if(finished||pending||!valid(e)||!Number.isSafeInteger(e.nextId)||timeout<=0||!check())return Promise.reject(failure());
  const wire={...frame,req_id:e.nextId++};pending=true;
  return new Promise((resolve,reject)=>{
   let done=false,timer;
   const finish=(err,message)=>{
    if(done)return;done=true;clearTimeout(timer);pending=false;
    for(const [n,fn] of [['message',messageListener],['close',error],['error',error]])e.socket.removeEventListener(n,fn);
    if(err){release(false);reject(err);}else resolve({wire,message});
   };
   const error=()=>finish(failure());
   const messageListener=event=>{
    if(typeof event.data!=='string'||event.data.length>131072)return;
    let m;try{m=JSON.parse(event.data);}catch{return;}
    if(m.req_id!==wire.req_id)return;
    finish(null,m);
   };
   for(const [n,fn] of [['message',messageListener],['close',error],['error',error]])e.socket.addEventListener(n,fn);
   timer=setTimeout(error,timeout);
   try{if(!check())return error();e.socket.send(JSON.stringify(wire));}catch{error();}
  });
 };
 if(!active()){release(false);throw failure();}
 return Object.freeze({request,release});
}
