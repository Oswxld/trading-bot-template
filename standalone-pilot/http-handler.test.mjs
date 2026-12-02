import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPilotHttpHandler} from './http-handler.mjs';
const origin='https://pilot.example.com',binding='A'.repeat(43),csrf='B'.repeat(43);
const analysis={website_active:true,has_access:false,has_purchased:false,paywall_enabled:true,price:'75.00',currency:'USD',reason:'purchase_required'};
function fixture(auth=true){
 const calls=[];
 const pilot={
  begin(input){calls.push(['begin',input]);return {authorizationUrl:'https://auth.deriv.com/oauth2/auth?state=fixture'};},
  complete(input){calls.push(['complete',input]);return {accounts:[{accountId:'FIXTURE_REAL',type:'real',accessToken:'not-for-browser'}]};},
  select(input){calls.push(['select',input]);return {analysis,accessToken:'not-for-browser'};},
  logout(input){calls.push(['logout',input]);}
 };
 const handle=createPilotHttpHandler({origin,pilot,authenticateOperator:async()=>auth?{authenticated:true,binding,csrf}:null});
 const get=path=>handle(new Request(origin+path));
 const post=(path,body,overrides={})=>handle(new Request(origin+path,{method:'POST',headers:{origin,'x-pilot-csrf':csrf,'content-type':'application/json',...overrides},body:JSON.stringify(body)}));
 return {calls,handle,get,post};
}
test('unauthenticated requests cannot access consent, callback or select',async()=>{
 const f=fixture(false);
 for(const r of [await f.get('/pilot/consent'),await f.get('/pilot/oauth/callback?code=x&state=y'),await f.post('/pilot/account/select',{accountId:'FIXTURE_REAL'})])assert.equal(r.status,401);
 assert.equal(f.calls.length,0);
});
test('CSRF and origin enforced before mutations',async()=>{
 const f=fixture();
 for(const headers of [{origin:'https://other.example.com'},{'x-pilot-csrf':'C'.repeat(43)},{'x-pilot-csrf':''}])assert.equal((await f.post('/pilot/oauth/begin',{consent:true},headers)).status,403);
 assert.equal(f.calls.length,0);
});
test('explicit consent, no caller-controlled binding, verified callback projection',async()=>{
 const f=fixture(),consent=await f.get('/pilot/consent');assert.equal((await consent.json()).csrf,csrf);
 assert.equal((await f.post('/pilot/oauth/begin',{consent:false})).status,400);
 assert.equal((await f.post('/pilot/oauth/begin',{consent:true,operatorBinding:'evil'})).status,400);
 const begin=await f.post('/pilot/oauth/begin',{consent:true});assert.equal(begin.status,200);assert.equal(f.calls[0][1].operatorBinding,binding);
 const duplicate=await f.get('/pilot/oauth/callback?code=x&code=y&state=z');assert.equal(duplicate.status,400);
 const callback=await f.get('/pilot/oauth/callback?code=x&state=y');assert.deepEqual(await callback.json(),{success:true,accounts:[{accountId:'FIXTURE_REAL',type:'real'}]});
 assert.equal(callback.headers.get('Referrer-Policy'),'no-referrer');assert.equal(callback.headers.get('Cache-Control'),'no-store');
});
test('fictional accounts and token injection rejected; safe response projection and logout',async()=>{
 const f=fixture();
 for(const body of [{accountId:'CR_ADMIN_TEST'},{accountId:'FIXTURE_REAL',accessToken:'forged'},{accountId:'A'.repeat(3000)}])assert.equal((await f.post('/pilot/account/select',body)).status,400);
 const r=await f.post('/pilot/account/select',{accountId:'FIXTURE_REAL'});assert.deepEqual(await r.json(),{success:true,analysis});
 assert.equal((await f.post('/pilot/logout',{})).status,200);assert.deepEqual(f.calls.at(-1),['logout',binding]);
});
test('unsupported routes and methods fail closed',async()=>{
 const f=fixture();assert.equal((await f.get('/pilot/trade')).status,404);assert.equal((await f.get('/pilot/account/select')).status,405);assert.equal((await f.handle(new Request('https://evil.example.com/pilot/consent'))).status,403);
});
