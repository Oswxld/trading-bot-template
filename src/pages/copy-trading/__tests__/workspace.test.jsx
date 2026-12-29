import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import CopyTrading,{parseCopyRole} from '../copy-trading';
import {OAuthTokenExchangeService} from '@/services/oauth-token-exchange.service';
import {isAdminTestRequested} from '@/services/admin-test-kit';
jest.mock('@/external/bot-skeleton',()=>({api_base:{is_running:false}}));
jest.mock('@/services/oauth-token-exchange.service',()=>({OAuthTokenExchangeService:{getAuthInfo:jest.fn()}}));
jest.mock('@/services/admin-test-kit',()=>({isAdminTestRequested:jest.fn()}));
const auth={access_token:'fixture-only',expires_at:Date.now()+3600000};
const role=(role,accountType='demo')=>({success:true,enabled:true,executionEnabled:false,role,accountType});
const oldFetch=global.fetch;
beforeEach(()=>{OAuthTokenExchangeService.getAuthInfo.mockReturnValue(auth);isAdminTestRequested.mockReturnValue(false);global.fetch=jest.fn(async()=>({ok:true,json:async()=>role('follower')}));});
afterEach(()=>{global.fetch=oldFetch;});
test('role parser refuses unverified or execution-enabled state',()=>{
 expect(parseCopyRole(role('master','real'))).toEqual({enabled:true,role:'master',accountType:'real',enrollmentEnabled:false});
 expect(parseCopyRole({...role('master'),executionEnabled:true})).toBeNull();
 expect(parseCopyRole(role('admin'))).toBeNull();
});
test('verified follower sees editable draft controls, unavailable metrics and disabled copy actions',async()=>{
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 await screen.findByRole('heading',{name:'Deriv Account Verified'});
 expect(screen.queryByRole('heading',{name:'Master Trader'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Start Copying'})).toBeDisabled();
 expect(screen.getByRole('button',{name:'Pause Copying'})).toBeDisabled();
 expect(screen.getByRole('button',{name:'Stop Copying'})).toBeDisabled();
 expect(screen.getByRole('radio',{name:/Fixed Stake/})).toBeChecked();
 fireEvent.change(screen.getByRole('spinbutton',{name:'Fixed Stake value'}),{target:{value:'1.25'}});
 fireEvent.click(screen.getByRole('radio',{name:/Stake Multiplier/}));
 expect(screen.getByRole('spinbutton',{name:'Fixed Stake value'})).toBeDisabled();
 fireEvent.change(screen.getByRole('spinbutton',{name:'Stake Multiplier value'}),{target:{value:'2'}});
 expect(screen.getByRole('spinbutton',{name:'Stake Multiplier value'})).toHaveValue(2);
 expect(screen.getByRole('spinbutton',{name:'Maximum Stake per Trade'})).toHaveValue(null);
 expect(screen.getByLabelText('Net Copy P/L not available')).toHaveTextContent('—');
 fireEvent.click(screen.getByRole('button',{name:'Transactions'}));
 expect(screen.getByText('No verified copied transactions available.')).toBeInTheDocument();
 expect(global.fetch).toHaveBeenCalledTimes(1);
});
test('verified master sees management only, switching accounts resets role and draft',async()=>{
 global.fetch.mockImplementation(async(url,options)=>({ok:true,json:async()=>JSON.parse(options.body).accountId==='CR123'?role('master','real'):role('follower')}));
 const {rerender}=render(<CopyTrading accountId='CR123' authorized onLogin={jest.fn()}/>);
 await screen.findByRole('heading',{name:'Master Trader'});
 expect(screen.getByRole('button',{name:'Start Broadcasting'})).toBeDisabled();
 expect(screen.queryByRole('region',{name:'Copy Settings'})).not.toBeInTheDocument();
 rerender(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 expect(screen.queryByRole('heading',{name:'Master Trader'})).not.toBeInTheDocument();
 await screen.findByRole('heading',{name:'Deriv Account Verified'});
 fireEvent.change(screen.getByRole('spinbutton',{name:'Fixed Stake value'}),{target:{value:'3'}});
 rerender(<CopyTrading accountId='VRTC456' authorized onLogin={jest.fn()}/>);
 await screen.findByRole('heading',{name:'Deriv Account Verified'});
 expect(screen.getByRole('spinbutton',{name:'Fixed Stake value'})).toHaveValue(null);
});
test('anonymous and simulated users do not contact role endpoint',()=>{
 const {rerender}=render(<CopyTrading accountId='' authorized={false} onLogin={jest.fn()}/>);
 expect(screen.getByRole('button',{name:'Sign in with Deriv'})).toBeEnabled();
 isAdminTestRequested.mockReturnValue(true);
 rerender(<CopyTrading accountId='CR123_ADMIN_TEST' authorized onLogin={jest.fn()}/>);
 expect(screen.getByText('Copy Trading is unavailable in Admin Test Kit.')).toBeInTheDocument();
 expect(global.fetch).not.toHaveBeenCalled();
});
test('unconfigured or rejected roles never render either console',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({success:true,enabled:false,executionEnabled:false})});
 const {rerender}=render(<CopyTrading accountId='CR123' authorized onLogin={jest.fn()}/>);
 await screen.findByText('Copy Trading is not configured on this website.');
 global.fetch.mockResolvedValueOnce({ok:false});
 rerender(<CopyTrading accountId='CR456' authorized onLogin={jest.fn()}/>);
 await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('Account verification unavailable.'));
 expect(screen.queryByRole('button',{name:'Start Copying'})).not.toBeInTheDocument();
});

test('default follower authorisation never solicits a token or contacts enrollment API',async()=>{
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 await screen.findByRole('heading',{name:'Follower Authorisation'});
 expect(screen.getByText('Authorisation is not available yet. Do not submit an API token.')).toBeInTheDocument();
 expect(screen.queryByLabelText('Deriv trade token')).not.toBeInTheDocument();
 expect(global.fetch).toHaveBeenCalledTimes(1);
});
test('capability-enabled fixture requires explicit consent, submits once and clears secret',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({...role('follower'),enrollmentEnabled:true})});
 global.fetch.mockResolvedValueOnce({ok:true,status:201,json:async()=>({success:true,executionEnabled:false,enrollment:{recordId:'11111111-2222-4333-8444-555555555555',accountId:'VRTC123',accountType:'demo',currency:'USD',state:'pending',credentialStored:true,consentVersion:'copy-trading-consent-v1',consentAt:'2026-12-17T00:00:00Z'}})});
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 const input=await screen.findByLabelText('Deriv trade token');
 const button=screen.getByRole('button',{name:'Register authorisation'});
 expect(input).toHaveAttribute('type','password');
 expect(button).toBeDisabled();
 fireEvent.change(input,{target:{value:'fixture-pat-only'}});
 fireEvent.click(screen.getByRole('checkbox',{name:/I consent/}));
 fireEvent.click(button);
 await screen.findByText('Authorisation registered — copying is still disabled.');
 expect(global.fetch).toHaveBeenCalledTimes(2);
 const [url,options]=global.fetch.mock.calls[1];
 expect(url).toBe('/api/copy-trading/enroll');
 expect(JSON.parse(options.body)).toEqual({accountId:'VRTC123',accountType:'demo',pat:'fixture-pat-only',consent:{accepted:true,version:'copy-trading-consent-v1',accountId:'VRTC123',accountType:'demo'}});
 expect(screen.queryByLabelText('Deriv trade token')).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Start Copying'})).toBeDisabled();
});
test('a changed OAuth token with the same expiry immediately invalidates old follower capability',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({...role('follower'),enrollmentEnabled:true})});
 const {rerender}=render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 await screen.findByLabelText('Deriv trade token');
 OAuthTokenExchangeService.getAuthInfo.mockReturnValue({...auth,access_token:'replacement-fixture'});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>role('follower')});
 rerender(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 expect(screen.queryByLabelText('Deriv trade token')).not.toBeInTheDocument();
 await screen.findByText('Authorisation is not available yet. Do not submit an API token.');
});

const pendingId='11111111-2222-4333-8444-555555555555';
const authStatus=(state,extra={})=>({success:true,executionEnabled:false,authorization:{accountId:'VRTC123',accountType:'demo',executionAuthorized:false,state,...extra}});
const pendingStatus=()=>authStatus('pending',{recordId:pendingId,consentVersion:'copy-trading-consent-v1',consentAt:'2026-12-17T00:00:00Z'});
test('status and confirmed revocation work when registration is disabled',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>role('follower')});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>pendingStatus()});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>authStatus('revoked',{recordId:pendingId,credentialStored:false,brokerTokenRevoked:false,revokedAt:'2026-12-17T01:00:00Z'})});
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Check authorisation'}));
 const revoke=await screen.findByRole('button',{name:'Revoke authorisation'});
 fireEvent.click(revoke);
 expect(global.fetch).toHaveBeenCalledTimes(2);
 fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
 expect(screen.queryByRole('group',{name:'Confirm revocation'})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Revoke authorisation'}));
 fireEvent.click(screen.getByRole('button',{name:'Confirm revocation'}));
 await screen.findByText('Website authorisation revoked. The stored token has been removed from the current record.');
 expect(JSON.parse(global.fetch.mock.calls[2][1].body)).toEqual({action:'revoke',accountId:'VRTC123',accountType:'demo',recordId:pendingId});
 expect(screen.queryByRole('button',{name:'Revoke authorisation'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Start Copying'})).toBeDisabled();
});
test('failed or mismatched status never reveals a revoke action',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>role('follower')});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>authStatus('pending',{...pendingStatus().authorization,accountId:'OTHER'})});
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Check authorisation'}));
 await screen.findByText('Authorisation status could not be verified. Check again before registering or revoking.');
 expect(screen.queryByRole('button',{name:'Revoke authorisation'})).not.toBeInTheDocument();
});
test('ambiguous revocation requires a fresh status check, not automatic retry',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>role('follower')});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>pendingStatus()});
 global.fetch.mockRejectedValueOnce(new Error('fixture failure'));
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Check authorisation'}));
 fireEvent.click(await screen.findByRole('button',{name:'Revoke authorisation'}));
 fireEvent.click(screen.getByRole('button',{name:'Confirm revocation'}));
 await screen.findByText('Revocation outcome could not be confirmed. Check the current status again.');
 expect(screen.queryByRole('button',{name:'Revoke authorisation'})).not.toBeInTheDocument();
 expect(global.fetch).toHaveBeenCalledTimes(3);
});

const savedSettings={mode:'fixed',fixedStake:'0.50',multiplier:null,maxStake:'2.00',maxConcurrent:3,stopLoss:'10.00',takeProfit:'5.00'};
const configuration=(revision,settings=savedSettings)=>({success:true,executionEnabled:false,configuration:{recordId:pendingId,accountId:'VRTC123',accountType:'demo',currency:'USD',revision,settingsVersion:1,settings,updatedAt:'2026-12-17T00:00:00Z',executionAuthorized:false}});
test('loads saved settings and saves validated changes with the verified revision',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>role('follower')});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>pendingStatus()});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>configuration(1)});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>configuration(2,{...savedSettings,fixedStake:'0.75'})});
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 expect(await screen.findByRole('button',{name:'Save Settings'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Check authorisation'}));
 await screen.findByRole('button',{name:'Revoke authorisation'});
 fireEvent.click(screen.getByRole('button',{name:'Load saved settings'}));
 await screen.findByText('Saved settings loaded.');
 expect(screen.getByRole('spinbutton',{name:'Fixed Stake value'})).toHaveValue(0.5);
 fireEvent.change(screen.getByRole('spinbutton',{name:'Fixed Stake value'}),{target:{value:'0.75'}});
 fireEvent.click(screen.getByRole('button',{name:'Save Settings'}));
 await screen.findByText('Settings saved — copying remains disabled.');
 expect(JSON.parse(global.fetch.mock.calls[3][1].body)).toEqual({action:'save',recordId:pendingId,accountId:'VRTC123',accountType:'demo',currency:'USD',expectedRevision:1,settings:{...savedSettings,fixedStake:'0.75'}});
 expect(screen.getByRole('button',{name:'Start Copying'})).toBeDisabled();
});
test('invalid settings never save; revision conflict requires fresh load',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>role('follower')});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>pendingStatus()});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>configuration(1)});
 global.fetch.mockResolvedValueOnce({ok:false,status:409,json:async()=>({success:false,code:'SETTINGS_CONFLICT'})});
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Check authorisation'}));
 await screen.findByRole('button',{name:'Revoke authorisation'});
 fireEvent.click(screen.getByRole('button',{name:'Load saved settings'}));
 await screen.findByText('Saved settings loaded.');
 fireEvent.change(screen.getByRole('spinbutton',{name:'Maximum Concurrent Contracts'}),{target:{value:'101'}});
 fireEvent.click(screen.getByRole('button',{name:'Save Settings'}));
 expect(screen.getByRole('alert')).toHaveTextContent('Enter a whole number from 1 to 100.');
 expect(global.fetch).toHaveBeenCalledTimes(3);
 fireEvent.change(screen.getByRole('spinbutton',{name:'Maximum Concurrent Contracts'}),{target:{value:'2'}});
 fireEvent.click(screen.getByRole('button',{name:'Save Settings'}));
 await screen.findByText('Settings changed or authorisation expired. Load settings again before saving.');
 expect(screen.getByRole('button',{name:'Save Settings'})).toBeDisabled();
});

test('master dashboard loads broker ledger and sends revision-bound broadcast controls',async()=>{
 const summary={followers:1,activeFollowers:1,copied:2,settled:2,open:0,unresolved:0,profitMinor:25,grossProfitMinor:50,grossLossMinor:25,stakeMinor:100,won:1,lost:1};
 const receipt=(state,revision)=>({success:true,dashboard:{accountId:'DOT100',accountType:'demo',role:'master',ledgerCurrency:'USD',broadcast:{configured:true,managed:true,state,revision},summary,
  followers:[{accountId:'DOT200',accountType:'demo',currency:'USD',state:'active',stakeMode:'fixed',fixedStakeMinor:50,copied:2,profitMinor:25,balanceShared:false}],
  activity:[],matchingFollowers:1,totalActivity:0,offset:0,tradeOffset:0,asOf:'2026-12-17T00:00:00Z'}});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({...role('master'),dashboardEnabled:true})});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>receipt('inactive',0)});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({success:true,broadcast:{configured:true,managed:true,state:'active',revision:1}})});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>receipt('active',1)});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({success:true,broadcast:{configured:true,managed:true,state:'paused',revision:2}})});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>receipt('paused',2)});
 render(<CopyTrading accountId='DOT100' authorized onLogin={jest.fn()}/>);
 await screen.findByText('Broker broadcasting: inactive');
 expect(screen.getByText('DOT200')).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Check balance DOT200'})).toBeDisabled();
 const start=screen.getByRole('button',{name:'Start Broadcasting'});
 expect(start).toBeDisabled();
 const custom=screen.getByRole('checkbox',{name:'Custom Trader'});
 const bulk=screen.getByRole('checkbox',{name:'Bulk Trader'});
 expect(custom).not.toBeChecked();
 fireEvent.click(custom);
 fireEvent.click(bulk);
 expect(start).toBeEnabled();
 fireEvent.click(screen.getByRole('button',{name:'Clear selection'}));
 expect(start).toBeDisabled();
 fireEvent.click(custom);
 expect(global.fetch).toHaveBeenCalledTimes(2);
 fireEvent.click(start);
 await screen.findByText('Broker broadcasting: active');
 expect(custom).toBeDisabled();
 expect(custom).toBeChecked();
 expect(bulk).not.toBeChecked();
 expect(JSON.parse(global.fetch.mock.calls[2][1].body)).toEqual({accountId:'DOT100',accountType:'demo',action:'broadcast',command:'start',expectedRevision:0});
 fireEvent.click(screen.getByRole('button',{name:'Pause All'}));
 await screen.findByText('Broker broadcasting: paused');
 expect(global.fetch.mock.calls[4][0]).toBe('/api/copy-trading/dashboard');
 const resume=screen.getByRole('button',{name:'Resume All'});
 expect(resume).toBeEnabled();
 fireEvent.click(custom);
 expect(resume).toBeDisabled();
 fireEvent.click(bulk);
 expect(resume).toBeEnabled();
});

test('Demo follower opts into broker-backed copying with saved settings and may pause',async()=>{
 const common={accountId:'VRTC123',recordId:pendingId,accountType:'demo',currency:'USD',settingsRevision:1,
  enrollmentState:'pending',consentSettingsRevision:null,consentCurrent:false,executionEnabled:false};
 const receipt=extra=>({success:true,executionEnabled:false,control:{...common,...extra}});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>role('follower')});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>pendingStatus()});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>receipt({revision:0,state:'inactive'})});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>receipt({revision:1,state:'active',consentSettingsRevision:1,consentCurrent:true})});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>receipt({revision:2,state:'paused'})});
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Check authorisation'}));
 await screen.findByRole('button',{name:'Revoke authorisation'});
 fireEvent.click(screen.getByRole('button',{name:'Refresh permission'}));
 await screen.findByText('Demo-copy permission: inactive.');
 expect(screen.getByRole('button',{name:'Start Copying'})).toBeDisabled();
 fireEvent.click(screen.getByRole('checkbox',{name:/explicitly authorise Deriv demo copying/}));
 fireEvent.click(screen.getByRole('button',{name:'Start Copying'}));
 await screen.findByText('Demo-copy permission: Saved and current.');
 expect(global.fetch.mock.calls[3][0]).toEqual('/api/copy-trading/demo-consent');
 expect(JSON.parse(global.fetch.mock.calls[3][1].body)).toEqual({accountId:'VRTC123',accountType:'demo',recordId:pendingId,action:'start',expectedRevision:0,expectedSettingsRevision:1,consentVersion:'demo-copy-consent-v1',accepted:true});
 fireEvent.click(screen.getByRole('button',{name:'Pause Copying'}));
 await screen.findByText('Demo-copy permission: paused.');
 expect(JSON.parse(global.fetch.mock.calls[4][1].body)).toEqual({accountId:'VRTC123',accountType:'demo',recordId:pendingId,action:'pause',expectedRevision:1});
});

const nativeRole=(available=true)=>({success:true,enabled:false,executionEnabled:false,provider:'legacy-native',nativeConnectionAvailable:available});
const legacyAccount={accountId:'CR700',accountType:'real',currency:'USD',scopes:['read','admin']};
const privateLegacyToken='fixture_private_legacy_700';
const readOnlyLegacyToken='fixture_readonly_legacy_700';
const nativeReceipt=data=>({ok:true,json:async()=>({success:true,provider:'legacy-native',...data})});
const legacyStatus=(extra={})=>({account:legacyAccount,allowCopiers:false,linksEnabled:true,copiers:[],traders:[],...extra});

async function connectNativeMaster(state=legacyStatus(),connected=legacyAccount){
 global.fetch.mockResolvedValueOnce(nativeReceipt({account:connected,linksEnabled:state.linksEnabled}));
 global.fetch.mockResolvedValueOnce(nativeReceipt(state));
 fireEvent.click(await screen.findByRole('button',{name:'Become a Master'}));
 const input=screen.getByLabelText('Private legacy management token');
 expect(input).toHaveAttribute('type','password');
 fireEvent.change(input,{target:{value:privateLegacyToken}});
 fireEvent.click(screen.getByRole('button',{name:'Connect legacy account'}));
 await screen.findByRole('heading',{name:'Master Trader'});
 return input;
}
test('native capability is explicit and never falls through to custom copy trading',async()=>{
 expect(parseCopyRole(nativeRole())).toEqual({enabled:false,provider:'legacy-native',nativeConnectionAvailable:true});
 expect(parseCopyRole({...nativeRole(),enabled:true})).toBeNull();
 expect(parseCopyRole({...nativeRole(),nativeConnectionAvailable:'true'})).toBeNull();
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>nativeRole(false)});
 render(<CopyTrading accountId='DOT900' authorized onLogin={jest.fn()}/>);
 await screen.findByText('Native Deriv copy trading is not configured on this website.');
 expect(screen.queryByRole('button',{name:'Become a Master'})).not.toBeInTheDocument();
 expect(global.fetch).toHaveBeenCalledTimes(1);
});
test('native master connects separately with only the private legacy credential; activation gate stays intact',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>nativeRole()});
 render(<CopyTrading accountId='DOT900' authorized onLogin={jest.fn()}/>);
 expect(await screen.findByRole('button',{name:'Become a Follower'})).toBeDisabled();
 const input=await connectNativeMaster(legacyStatus({linksEnabled:false}));
 expect(input).not.toBeInTheDocument();
 expect(screen.getByText('CR700')).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Enable Allow Copiers'})).toBeDisabled();
 expect(screen.queryByLabelText('Read-only master token')).not.toBeInTheDocument();
 expect(global.fetch.mock.calls.slice(1).map(([url,options])=>[url,options.headers.Authorization,JSON.parse(options.body)])).toEqual([
  ['/api/copy-trading/native','Bearer '+privateLegacyToken,{action:'connect'}],
  ['/api/copy-trading/native','Bearer '+privateLegacyToken,{action:'status',accountId:'CR700'}]
 ]);
 expect(screen.queryByRole('button',{name:'Start Broadcasting'})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Disconnect legacy account'}));
 expect(screen.queryByText('CR700')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Become a Master'}));
 expect(screen.getByLabelText('Private legacy management token')).toHaveValue('');
});
test('native master explicitly enables copying, checks broker status, verifies a separate share token and shows native reports',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>nativeRole()});
 render(<CopyTrading accountId='DOT900' authorized onLogin={jest.fn()}/>);
 await connectNativeMaster();
 const enable=screen.getByRole('button',{name:'Enable Allow Copiers'});
 expect(enable).toBeDisabled();
 fireEvent.click(screen.getByRole('checkbox',{name:/eligible future trades/}));
 expect(enable).toBeEnabled();
 global.fetch.mockResolvedValueOnce(nativeReceipt({accountId:'CR700',allowCopiers:true,changed:true}));
 global.fetch.mockResolvedValueOnce(nativeReceipt(legacyStatus({allowCopiers:true,copiers:[{accountId:'CR800'}]})));
 fireEvent.click(enable);
 await screen.findByText('Deriv confirmed Allow Copiers is enabled.');
 expect(screen.getByText('CR800')).toBeInTheDocument();
 expect(JSON.parse(global.fetch.mock.calls[3][1].body)).toEqual({action:'set-allow-copiers',accountId:'CR700',allowCopiers:true});
 expect(JSON.parse(global.fetch.mock.calls[4][1].body)).toEqual({action:'status',accountId:'CR700'});
 const share=screen.getByLabelText('Read-only master token');
 fireEvent.change(share,{target:{value:readOnlyLegacyToken}});
 global.fetch.mockResolvedValueOnce(nativeReceipt({master:{accountId:'CR700',accountType:'real',currency:'USD'},readOnly:true}));
 fireEvent.click(screen.getByRole('button',{name:'Verify master token'}));
 const copy=await screen.findByRole('button',{name:'Copy verified master token'});
 expect(share).toHaveValue('');
 expect(JSON.parse(global.fetch.mock.calls[5][1].body)).toEqual({action:'verify-master-token',accountId:'CR700',masterToken:readOnlyLegacyToken});
 expect(global.fetch.mock.calls[5][1].headers.Authorization).toBe('Bearer '+privateLegacyToken);
 const clipboard=Object.getOwnPropertyDescriptor(navigator,'clipboard');
 const writeText=jest.fn(async()=>{});
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
 try{
  fireEvent.click(copy);
  await screen.findByText('Read-only master token copied. Share it only with intended followers.');
  expect(writeText).toHaveBeenCalledWith(readOnlyLegacyToken);
 }finally{if(clipboard)Object.defineProperty(navigator,'clipboard',clipboard);else delete navigator.clipboard;}
 global.fetch.mockResolvedValueOnce(nativeReceipt({traderId:'CR700',statistics:{total_trades:22}}));
 fireEvent.click(screen.getByRole('button',{name:'Load performance'}));
 await screen.findByText('22');
 global.fetch.mockResolvedValueOnce(nativeReceipt({accountId:'CR700',allowCopiers:false,changed:true}));
 global.fetch.mockResolvedValueOnce(nativeReceipt(legacyStatus({copiers:[{accountId:'CR800'}]})));
 fireEvent.click(screen.getByRole('button',{name:'Disable Allow Copiers'}));
 await screen.findByText('Deriv confirmed Allow Copiers is disabled.');
 expect(screen.queryByRole('button',{name:'Copy verified master token'})).not.toBeInTheDocument();
 expect(screen.getByText('CR800')).toBeInTheDocument();
});
test('native master cannot enable while it follows another master or until uncertain changes are reconciled',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>nativeRole()});
 render(<CopyTrading accountId='DOT900' authorized onLogin={jest.fn()}/>);
 await connectNativeMaster(legacyStatus({traders:[{accountId:'CR999'}]}));
 expect(screen.getByRole('button',{name:'Enable Allow Copiers'})).toBeDisabled();
 expect(screen.getByRole('checkbox',{name:/eligible future trades/})).toBeDisabled();
 global.fetch.mockResolvedValueOnce(nativeReceipt(legacyStatus()));
 fireEvent.click(screen.getByRole('button',{name:'Refresh status'}));
 const consent=await screen.findByRole('checkbox',{name:/eligible future trades/});
 fireEvent.click(consent);
 global.fetch.mockResolvedValueOnce({ok:false,json:async()=>({success:false,code:'LEGACY_CHANGE_UNCONFIRMED'})});
 fireEvent.click(screen.getByRole('button',{name:'Enable Allow Copiers'}));
 await screen.findByText('Deriv did not confirm the change. Refresh status before making another change.');
 expect(screen.queryByRole('button',{name:'Enable Allow Copiers'})).not.toBeInTheDocument();
 expect(global.fetch).toHaveBeenCalledTimes(5);
 expect(screen.getByRole('button',{name:'Refresh status'})).toBeEnabled();
});
test('native master cannot share its management credential or a token verified for a different master',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>nativeRole()});
 render(<CopyTrading accountId='DOT900' authorized onLogin={jest.fn()}/>);
 await connectNativeMaster(legacyStatus({allowCopiers:true}));
 const input=screen.getByLabelText('Read-only master token');
 fireEvent.change(input,{target:{value:privateLegacyToken}});
 fireEvent.click(screen.getByRole('button',{name:'Verify master token'}));
 await screen.findByText('Use a separate token with only Read permission. Never share your management token.');
 expect(global.fetch).toHaveBeenCalledTimes(3);
 global.fetch.mockResolvedValueOnce(nativeReceipt({master:{accountId:'CR999',accountType:'real',currency:'USD'},readOnly:true}));
 fireEvent.change(input,{target:{value:readOnlyLegacyToken}});
 fireEvent.click(screen.getByRole('button',{name:'Verify master token'}));
 await screen.findByText('The token belongs to a different account. Check the account on Deriv.');
 expect(screen.queryByRole('button',{name:'Copy verified master token'})).not.toBeInTheDocument();
});
test('native master rejects demo accounts before any status or mutation and clears token draft',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>nativeRole()});
 global.fetch.mockResolvedValueOnce(nativeReceipt({account:{...legacyAccount,accountId:'VRTC700',accountType:'demo'},linksEnabled:true}));
 render(<CopyTrading accountId='DOT900' authorized onLogin={jest.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Become a Master'}));
 fireEvent.change(screen.getByLabelText('Private legacy management token'),{target:{value:privateLegacyToken}});
 fireEvent.click(screen.getByRole('button',{name:'Connect legacy account'}));
 await screen.findByText('Native master setup currently requires an eligible real Options account.');
 expect(screen.getByLabelText('Private legacy management token')).toHaveValue('');
 expect(global.fetch).toHaveBeenCalledTimes(2);
});
test('native master forgets verified account and credentials when website session changes',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>nativeRole()});
 const {rerender}=render(<CopyTrading accountId='DOT900' authorized onLogin={jest.fn()}/>);
 await connectNativeMaster(legacyStatus({allowCopiers:true}));
 OAuthTokenExchangeService.getAuthInfo.mockReturnValue({...auth,access_token:'new-site-session'});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>nativeRole()});
 rerender(<CopyTrading accountId='DOT900' authorized onLogin={jest.fn()}/>);
 expect(screen.queryByRole('heading',{name:'Master Trader'})).not.toBeInTheDocument();
 fireEvent.click(await screen.findByRole('button',{name:'Become a Master'}));
 expect(screen.getByLabelText('Private legacy management token')).toHaveValue('');
 expect(global.fetch).toHaveBeenCalledTimes(4);
});

test('bulk workspace selects a registered master, binds the token consent to its account and restores the relationship',async()=>{
 const master={masterId:'22222222-2222-4222-8222-222222222222',accountId:'DOTMASTER',accountType:'demo',currency:'USD',displayName:'Selected Master',active:true,acceptingFollowers:true,isDefault:true};
 let enrolled=false;
 global.fetch.mockImplementation(async(url,options)=>{
  if(url==='/api/copy-trading/role')return {ok:true,json:async()=>({...role('follower'),provider:'bulk',managementEnabled:true,enrollmentEnabled:true})};
  if(url==='/api/copy-trading/bulk-profile')return {ok:true,json:async()=>({success:true,executionEnabled:false,workspace:{accountId:'VRTC123',accountType:'demo',currency:'USD',profile:null,relationship:enrolled?{recordId:pendingId,master,consentAt:'2026-12-17T00:00:00Z'}:null,masters:[master],offset:0,hasMore:false}})};
  if(url==='/api/copy-trading/enroll'){
   enrolled=true;
   return {ok:true,status:201,json:async()=>({success:true,executionEnabled:false,enrollment:{recordId:pendingId,accountId:'VRTC123',accountType:'demo',currency:'USD',masterAccountId:'DOTMASTER',state:'pending',credentialStored:true,consentVersion:'copy-trading-consent-v1',consentAt:'2026-12-17T00:00:00Z'}})};
  }
  throw Error('unexpected endpoint');
 });
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Copy a trader'}));
 await screen.findByRole('button',{name:'Select master'});
 expect(screen.queryByLabelText('Deriv trade token')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Select master'}));
 fireEvent.change(await screen.findByLabelText('Deriv trade token'),{target:{value:'fixture-pat-only'}});
 fireEvent.click(screen.getByRole('checkbox',{name:/I consent.*DOTMASTER/}));
 fireEvent.click(screen.getByRole('button',{name:'Register authorisation'}));
 await screen.findByText(/You are registered to follow/);
 fireEvent.click(screen.getByRole('button',{name:'Personal trading'}));
 expect(screen.getByText(/Incoming copies/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'My trader'}));
 const [,opts]=global.fetch.mock.calls.find(([url])=>url==='/api/copy-trading/enroll');
 expect(JSON.parse(opts.body)).toEqual({accountId:'VRTC123',accountType:'demo',masterAccountId:'DOTMASTER',pat:'fixture-pat-only',consent:{accepted:true,version:'copy-trading-consent-v1',accountId:'VRTC123',accountType:'demo',masterAccountId:'DOTMASTER'}});
 expect(screen.queryByRole('button',{name:'Become a master'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Start Copying'})).toBeDisabled();
 expect(screen.queryByLabelText('Deriv trade token')).not.toBeInTheDocument();
});

test('bulk profile management disabled does not fetch a directory or request a token',async()=>{
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({...role('follower'),provider:'bulk',managementEnabled:false,enrollmentEnabled:false})});
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()}/>);
 await screen.findByText('Copy trading registration is not enabled on this website.');
 expect(global.fetch).toHaveBeenCalledTimes(1);
 expect(screen.queryByLabelText('Deriv trade token')).not.toBeInTheDocument();
});

test('bulk navigation opens personal tools without registering a master, authorising copies or buying',async()=>{
 const open=jest.fn();
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({...role('follower'),provider:'bulk',managementEnabled:true})});
 global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({success:true,executionEnabled:false,workspace:{
  accountId:'VRTC123',accountType:'demo',currency:'USD',profile:null,relationship:null,masters:[],offset:0,hasMore:false,
 }})});
 render(<CopyTrading accountId='VRTC123' authorized onLogin={jest.fn()} onOpenTrader={open}/>);
 expect(await screen.findByRole('button',{name:'Personal trading'})).toHaveAttribute('aria-pressed','true');
 for(const label of ['Custom Trader','Bulk Trader','Manual Trader'])fireEvent.click(screen.getByRole('button',{name:label}));
 expect(open.mock.calls).toEqual([['custom'],['bulk'],['manual']]);
 fireEvent.click(screen.getByRole('button',{name:'Become a master'}));
 expect(screen.getByRole('button',{name:'Register as master'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Copy a trader'}));
 expect(screen.getByText(/No masters are accepting/)).toBeInTheDocument();
 expect(screen.queryByLabelText('Deriv trade token')).not.toBeInTheDocument();
 expect(global.fetch).toHaveBeenCalledTimes(2);
});
