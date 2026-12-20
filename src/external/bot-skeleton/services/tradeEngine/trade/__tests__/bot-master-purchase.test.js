import Purchase from '../Purchase';
import OpenContract from '../OpenContract';
import Proposal from '../Proposal';
import { api_base } from '../../../api/api-base';
import { requestBulkApi } from '@/pages/bulk-trader/bulk-api-request';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { doUntilDone, recoverFromError } from '../../utils/helpers';
import { observeBotMasterQuote, readBotMasterPending } from '../bot-master-routing.mjs';

jest.mock('../../../api/api-base', () => ({ api_base: {} }));
jest.mock('@/services/derivws-accounts.service', () => ({
    DerivWSAccountsService: { fetchAccountsList: jest.fn() },
}));
jest.mock('@/services/oauth-token-exchange.service', () => ({
    OAuthTokenExchangeService: { getAccessToken: () => 'fixture-token' },
}));
jest.mock('@/services/admin-test-kit', () => ({ isAdminTestActive: () => false }));
jest.mock('@/services/trading-request-budget', () => ({ reserveExternalTradingRequests: jest.fn(() => true) }));
jest.mock('@/pages/bulk-trader/bulk-api-request', () => ({ requestBulkApi: jest.fn() }));
jest.mock('../../utils/broadcast', () => ({ contract: jest.fn(), contractStatus: jest.fn(), info: jest.fn(), log: jest.fn() }));
jest.mock('@/components/shared', () => ({ getRoundedNumber: x => x }));
jest.mock('../../utils/helpers', () => ({
    doUntilDone: jest.fn(action => action()),
    recoverFromError: jest.fn(action => action()),
    getUUID: () => 'unused',
    tradeOptionToBuy: (contract_type, options) => ({ buy: '1', price: options.amount,
        parameters: { amount: options.amount, basis: options.basis, contract_type, currency: options.currency,
            duration: options.duration, duration_unit: options.duration_unit, underlying_symbol: options.symbol,
            selected_tick: options.prediction, barrier: options.prediction } }),
}));

const accountId = 'FIXTURE100';
const operationId = '12345678-1234-4234-8234-123456789abc';
const flags = ['PUBLIC_MANUAL_MASTER_ROUTING_ENABLED', 'PUBLIC_MANUAL_REAL_MASTER_ROUTING_ENABLED'];
const originalFlags = flags.map(k => process.env[k]);
const originalFetch = global.fetch;
const uuidDescriptor = Object.getOwnPropertyDescriptor(global.crypto, 'randomUUID');
const buyReceipt = { contract_id: 123, transaction_id: 456, buy_price: .5 };
const closed = { contract_id: 123, transaction_ids: { buy: 456, sell: 789 }, currency: 'USD',
    buy_price: .5, sell_price: 0, profit: -.5, contract_type: 'DIGITMATCH', underlying_symbol: 'R_100', barrier: '5', is_sold: 1, status: 'lost' };
const jsonResponse = data => ({ ok: true, json: async () => data });

class Base {
    constructor() {
        this.accountInfo = api_base.account_info;
        this.options = { timeMachineEnabled: true, shouldRestartOnError: true };
        this.tradeOptions = { amount: .5, basis: 'stake', currency: 'USD', duration: 1, duration_unit: 't', symbol: 'R_100', prediction: 5 };
        this.$scope = { stopped: false };
        this.data = {};
        this.observer = { emit: jest.fn() };
        this.updateTotals = jest.fn();
        this.updateAndReturnTotalRuns = jest.fn(() => 1);
        this.state = { scope: 'BEFORE_PURCHASE' };
        this.store = { getState: () => this.state, dispatch: jest.fn(action => {
            if (typeof action === 'function') return action(this.store.dispatch, this.store.getState);
            if (action.type === 'PURCHASE_SUCCESSFUL') this.state.scope = 'DURING_PURCHASE';
            if (action.type === 'SELL') this.state.scope = 'STOP';
        }) };
    }
}
const Engine = Purchase(OpenContract(Base));

function setup(mode, { follower = false, unconfirmed = false, quoteEnabled = false } = {}) {
    flags.forEach(k => { process.env[k] = 'true'; });
    DerivWSAccountsService.fetchAccountsList.mockResolvedValue([{ account_id: accountId, account_type: mode, currency: 'USD' }]);
    const role = { success: true, enabled: true, executionEnabled: false, accountId, accountType: mode,
        role: follower ? 'follower' : 'master', analysisMasterQuoteEnabled:quoteEnabled, manualMasterOrderEnabled: !follower, manualRealMasterOrderEnabled: !follower };
    global.fetch = jest.fn(async path => path.endsWith('/role') ? jsonResponse(role) : jsonResponse(unconfirmed ?
        { success: false } : { success: true, accountId, accountType: mode, operationId, currency: 'USD', buyPrice: .5,
            contractId: '123', transactionId: '456', purchaseResponseCorrelated: true, brokerContractVerified: true,
            retryAllowed: false, copyExecutionAuthorized: false }));
    return new Engine();
}

beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('active_loginid', accountId);
    Object.defineProperty(global.crypto, 'randomUUID', { configurable: true, value: () => operationId });
    Object.assign(api_base, { api: { connection: { readyState: 1 }, send: jest.fn(async () => ({ buy: buyReceipt })) },
        account_id: accountId, account_info: { loginid: accountId, currency: 'USD' }, is_authorized: true,
        is_running: true, is_stopping: false });
    requestBulkApi.mockResolvedValue({ proposal_open_contract: closed });
});
afterEach(() => {
    flags.forEach((key, i) => { if (originalFlags[i] === undefined) delete process.env[key]; else process.env[key] = originalFlags[i]; });
    global.fetch = originalFetch;
    if (uuidDescriptor) Object.defineProperty(global.crypto, 'randomUUID', uuidDescriptor);
    else delete global.crypto.randomUUID;
    localStorage.clear();
    jest.restoreAllMocks();
});

function selectQuote(engine, basis='stake') {
    const now=1800000000000;
    jest.spyOn(Date,'now').mockReturnValue(now);
    engine.is_proposal_subscription_required=true;
    engine.tradeOptions={...engine.tradeOptions,basis,amount:basis==='stake'?.5:.95,duration:5};
    const pass={contract_type:'DIGITMATCH',purchase_reference:'fixture-ref'};
    const params={amount:engine.tradeOptions.amount,basis,contract_type:'DIGITMATCH',currency:'USD',duration:5,
        duration_unit:'t',underlying_symbol:'R_100',barrier:5,selected_tick:5};
    const socket=api_base.api.connection, api=api_base.api;
    const observation=observeBotMasterQuote({msg_type:'proposal',passthrough:pass,
        echo_req:{proposal:1,passthrough:pass,...params},proposal:{id:'selected-proposal',ask_price:.5,payout:.95}},
        {accountId,currency:'USD',api,socket,quotedAt:now});
    expect(observation).not.toBeNull();
    engine.selectMasterProposal=jest.fn(()=>observation);
    engine.selectProposal=jest.fn(()=>({id:'selected-proposal',askPrice:.5}));
    engine.masterDispatchTick={api,socket,symbol:'R_100',epoch:now/1000,quote:123.45};
    engine.renewProposalsOnPurchase=jest.fn();
    return now;
}

describe('shared Bot Builder master purchase', () => {
    it('attaches authenticated echo evidence to the same displayed proposal selected by Blockly',()=>{
        const engine=new (Proposal(Base))();
        engine.data.proposals=[];
        engine.getPurchaseReference=()=> 'observed-ref';
        engine.checkProposalReady=jest.fn();
        let receive;
        api_base.api.onMessage=()=>({subscribe:fn=>{receive=fn;return {unsubscribe:jest.fn()};}});
        api_base.pushSubscription=jest.fn();
        engine.observeProposals();
        const pass={contract_type:'DIGITMATCH',purchase_reference:'observed-ref'};
        const frame={msg_type:'proposal',passthrough:pass,echo_req:{proposal:1,passthrough:pass,
            amount:.95,basis:'payout',contract_type:'DIGITMATCH',currency:'USD',duration:5,
            duration_unit:'t',underlying_symbol:'R_100',barrier:'5'},proposal:{id:'observed-id',ask_price:.5,payout:.95}};
        receive({data:frame});
        expect(engine.selectProposal('DIGITMATCH')).toEqual({id:'observed-id',askPrice:.5});
        expect(engine.selectMasterProposal('DIGITMATCH')).toMatchObject({id:'observed-id',basis:'payout',amount:.95,ask:.5,payout:.95});
        expect(engine.checkProposalReady).toHaveBeenCalled();
        engine.data.proposals[0].payout=.94;
        expect(engine.selectMasterProposal('DIGITMATCH')).toBeNull();
    });

    for (const mode of ['demo','real']) {
        it(`routes ${mode} digit bot purchases once and reconciles an already closed contract with actual IDs`, async () => {
            const engine = setup(mode);
            await engine.purchase('DIGITMATCH');
            await Promise.resolve();
            expect(global.fetch).toHaveBeenCalledTimes(2);
            const [path, options] = global.fetch.mock.calls[1];
            expect(path).toBe(mode === 'demo' ? '/api/copy-trading/manual-master-order' : '/api/copy-trading/real-master-order');
            expect(JSON.parse(options.body)).toMatchObject({ accountId, accountType: mode, operationId,
                payload: { price: .5, parameters: { contract_type: 'DIGITMATCH', barrier: '5', duration: 1 } } });
            expect(engine.updateAndReturnTotalRuns).toHaveBeenCalledTimes(1);
            expect(requestBulkApi).toHaveBeenCalledWith(expect.objectContaining({ payload: { proposal_open_contract: 1, contract_id: 123 } }));
            expect(engine.updateTotals).toHaveBeenCalledWith(closed);
            engine.acceptOpenContract(closed);
            expect(engine.updateTotals).toHaveBeenCalledTimes(1);
            expect(readBotMasterPending(localStorage, accountId)).toBeNull();
            expect(api_base.api.send).not.toHaveBeenCalled();
            expect(doUntilDone).not.toHaveBeenCalled();
            expect(recoverFromError).not.toHaveBeenCalled();
        });
    }

    for (const contract_type of ['CALL', 'PUT']) {
        it(`routes barrier-free ${contract_type} from the shared Blockly engine and settles the actual receipt`, async () => {
            const engine = setup('real');
            engine.tradeOptions = {...engine.tradeOptions, prediction: undefined, duration: 5};
            const settlement = {...closed, contract_type, barrier:'123.45'};
            requestBulkApi.mockResolvedValue({proposal_open_contract:settlement});
            await engine.purchase(contract_type);
            await Promise.resolve();
            const order = JSON.parse(global.fetch.mock.calls[1][1].body).payload.parameters;
            expect(order).toMatchObject({contract_type, duration:5, duration_unit:'t'});
            expect(order).not.toHaveProperty('barrier');
            expect(order).not.toHaveProperty('selected_tick');
            expect(engine.updateTotals).toHaveBeenCalledWith(settlement);
            expect(readBotMasterPending(localStorage, accountId)).toBeNull();
            expect(api_base.api.send).not.toHaveBeenCalled();
            expect(recoverFromError).not.toHaveBeenCalled();
        });
    }

    it('never retries or falls back on ambiguous server confirmation, even with legacy recovery enabled', async () => {
        const engine = setup('demo', { unconfirmed: true });
        await expect(engine.purchase('DIGITMATCH')).rejects.toMatchObject({ code: 'CopyMasterOrderBlocked' });
        await expect(engine.purchase('DIGITMATCH')).rejects.toMatchObject({ code: 'CopyMasterOrderBlocked' });
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(readBotMasterPending(localStorage, accountId).status).toBe('buying');
        expect(api_base.api.send).not.toHaveBeenCalled();
        expect(recoverFromError).not.toHaveBeenCalled();
    });

    it('keeps the acknowledged receipt after Stop and reconciles it read-only on a later Run', async () => {
        const engine = setup('demo');
        const original = global.fetch.getMockImplementation();
        let release, entered;
        const sent = new Promise(resolve => { entered = resolve; });
        global.fetch.mockImplementation(async (path, options) => {
            if (path.endsWith('/role')) return original(path, options);
            const answer = await original(path, options);
            return new Promise(resolve => { release = () => resolve(answer); entered(); });
        });
        const purchase = engine.purchase('DIGITMATCH');
        await sent;
        api_base.is_running = false;
        engine.$scope.stopped = true;
        release();
        await purchase;
        expect(readBotMasterPending(localStorage, accountId)).toMatchObject({status:'open',contractId:123,transactionId:456});
        expect(engine.updateAndReturnTotalRuns).not.toHaveBeenCalled();
        api_base.is_running = true;
        const next = new Engine();
        await expect(next.purchase('DIGITMATCH')).rejects.toThrow(/Press Run again/);
        expect(readBotMasterPending(localStorage, accountId)).toBeNull();
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(api_base.api.send).not.toHaveBeenCalled();
    });

    for (const mode of ['demo','real']) {
        for(const basis of ['stake','payout']) {
            it(`preserves the selected ${basis} quote in ${mode} mode with an actual confirmed ask`, async()=>{
                const engine=setup(mode,{quoteEnabled:true});
                const now=selectQuote(engine,basis);
                await engine.purchase('DIGITMATCH');
                await Promise.resolve();
                expect(global.fetch).toHaveBeenCalledTimes(2);
                const body=JSON.parse(global.fetch.mock.calls[1][1].body);
                expect(body.payload).toMatchObject({buy:'1',price:.5,parameters:{amount:.5,basis:'stake',duration:5,barrier:'5'}});
                expect(body.quote).toEqual({ask:.5,payout:.95,quotedAt:now,tickEpoch:now/1000,spot:123.45,
                    ...(basis==='payout'?{requestedPayout:.95}:{})});
                expect(readBotMasterPending(localStorage,accountId)).toBeNull();
                expect(engine.updateTotals).toHaveBeenCalledWith(closed);
                expect(engine.renewProposalsOnPurchase).toHaveBeenCalledTimes(1);
                expect(api_base.api.send).not.toHaveBeenCalled();
                expect(recoverFromError).not.toHaveBeenCalled();
            });
        }
    }

    it('blocks quote-dependent masters when the quote flag is disabled',async()=>{
        const engine=setup('demo');
        selectQuote(engine);
        await expect(engine.purchase('DIGITMATCH')).rejects.toMatchObject({code:'CopyMasterOrderBlocked'});
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(api_base.api.send).not.toHaveBeenCalled();
        expect(readBotMasterPending(localStorage,accountId)).toBeNull();
    });

    it('never switches to another tick while checking the master role',async()=>{
        const engine=setup('demo',{quoteEnabled:true});
        selectQuote(engine);
        const original=global.fetch.getMockImplementation();
        global.fetch.mockImplementation(async(path,options)=>{
            const response=await original(path,options);
            if(path.endsWith('/role'))engine.masterDispatchTick={...engine.masterDispatchTick,epoch:engine.masterDispatchTick.epoch+1};
            return response;
        });
        await expect(engine.purchase('DIGITMATCH')).rejects.toMatchObject({code:'CopyMasterOrderBlocked'});
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(readBotMasterPending(localStorage,accountId)).toBeNull();
    });

    it('clears only a definitively unsent stale quote and never falls back to a direct buy',async()=>{
        const engine=setup('demo',{quoteEnabled:true});
        selectQuote(engine);
        const original=global.fetch.getMockImplementation();
        global.fetch.mockImplementation(async(path,options)=>path.endsWith('/role')?original(path,options):jsonResponse({
            success:false,code:'MASTER_QUOTE_STALE',noPurchaseSent:true,retryAllowed:false,copyExecutionAuthorized:false,
            accountId,accountType:'demo',operationId,currency:'USD',
        }));
        await expect(engine.purchase('DIGITMATCH')).rejects.toMatchObject({code:'CopyMasterOrderBlocked'});
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(readBotMasterPending(localStorage,accountId)).toBeNull();
        expect(api_base.api.send).not.toHaveBeenCalled();
        expect(recoverFromError).not.toHaveBeenCalled();
    });

    it('retains an unknown quoted purchase as pending and prevents repeat attempts',async()=>{
        const engine=setup('demo',{quoteEnabled:true,unconfirmed:true});
        selectQuote(engine,'payout');
        await expect(engine.purchase('DIGITMATCH')).rejects.toMatchObject({code:'CopyMasterOrderBlocked'});
        expect(readBotMasterPending(localStorage,accountId).status).toBe('buying');
        await expect(engine.purchase('DIGITMATCH')).rejects.toMatchObject({code:'CopyMasterOrderBlocked'});
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(api_base.api.send).not.toHaveBeenCalled();
    });

    it('keeps ordinary quote-selected follower strategies on the original proposal-ID route',async()=>{
        const engine=setup('demo',{quoteEnabled:true,follower:true});
        selectQuote(engine,'payout');
        await engine.purchase('DIGITMATCH');
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(api_base.api.send).toHaveBeenCalledWith({buy:'selected-proposal',price:.5});
        expect(recoverFromError).toHaveBeenCalledTimes(1);
        expect(engine.renewProposalsOnPurchase).toHaveBeenCalledTimes(1);
    });

    it('keeps a verified non-master on its existing direct purchase/recovery path', async () => {
        const engine = setup('real', { follower: true });
        await engine.purchase('DIGITMATCH');
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(api_base.api.send).toHaveBeenCalledTimes(1);
        expect(recoverFromError).toHaveBeenCalledTimes(1);
        expect(engine.contractId).toBe(123);
    });

    it('keeps the Admin Test Kit out of live account/token route checks', async () => {
        const engine = setup('demo');
        api_base.api.isAdminSimulation = true;
        await engine.purchase('DIGITMATCH');
        expect(DerivWSAccountsService.fetchAccountsList).not.toHaveBeenCalled();
        expect(global.fetch).not.toHaveBeenCalled();
        expect(api_base.api.send).toHaveBeenCalledTimes(1);
    });
});
