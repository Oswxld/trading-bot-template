// Process-local backpressure, not a follower-count cap. Every invocation shares
// the same broker-app budget within this process. Never wait past freshness to buy.
const pools=new Map();
export function dispatchConcurrency(env=process.env){
 const raw=env.COPY_TRADING_DISPATCH_CONCURRENCY;
 if(raw===undefined||raw==='')return 32;
 if(typeof raw!=='string'||!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>128)throw Error('COPY_DISPATCH_CONCURRENCY_INVALID');
 return Number(raw);
}
function acquire(pool){
 if(pool.active<pool.limit){pool.active++;return Promise.resolve();}
 return new Promise(resolve=>pool.waiters.push(resolve));
}
function release(pool){
 if(pool.waiters.length)pool.waiters.shift()();else pool.active--;
}
export async function dispatchCopyCandidates(candidates,{env,appId,fresh,run,onSkip}){
 const limit=dispatchConcurrency(env);
 const key=String(appId);
 let pool=pools.get(key);
 if(!pool){pool={limit,active:0,users:0,waiters:[]};pools.set(key,pool);}
 // Configuration may change between requests. Never increase capacity on an
 // already active pool; begin with the new limit after existing calls finish.
 pool.users++;
 let i=0;
 try{
  const worker=async()=>{
   while(i<candidates.length){
    const c=candidates[i++];
    if(!fresh()){onSkip();continue;}
    await acquire(pool);
    try{if(!fresh())onSkip();else await run(c);}
    finally{release(pool);}
   }
  };
  await Promise.all(Array.from({length:Math.min(limit,candidates.length)},worker));
 }finally{if(--pool.users===0&&pool.active===0&&pool.waiters.length===0)pools.delete(key);}
}
