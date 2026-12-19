import React from 'react';
import { act, fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';

jest.mock('@/external/bot-skeleton', () => ({
    api_base: {
        api: null, account_id: '', account_info: {},
        is_authorized: false, is_running: false, active_symbols: [],
    },
}));
jest.mock('@/hooks/useStore', () => ({ useStore: jest.fn() }));
jest.mock('@/services/derivws-accounts.service', () => ({
    DerivWSAccountsService: {
        getStoredAccounts: jest.fn(),
        fetchAccountsList: jest.fn(),
    },
}));
jest.mock('@/services/oauth-token-exchange.service', () => ({
    OAuthTokenExchangeService: { getAccessToken: jest.fn() },
}));
jest.mock('@/services/trading-request-budget', () => ({
    tradingBudgetSnapshot: jest.fn(() => ({
        minuteUsed: 0, minuteLimit: 240, hourUsed: 0, hourLimit: 12000,
    })),
}));
jest.mock('../bulk-api-request', () => ({ requestBulkApi: jest.fn() }));
jest.mock('../bulk-reports', () => ({
    __esModule: true, default: jest.fn(() => null),
}));

jest.mock('../../manual-trader/manual-master-transport.mjs',()=>({
    ...jest.requireActual('../../manual-trader/manual-master-transport.mjs'),
    resolveManualPurchaseRoute:jest.fn(),
}));

import { resolveManualPurchaseRoute } from '../../manual-trader/manual-master-transport.mjs';
import { api_base } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { requestBulkApi } from '../bulk-api-request';
import BulkTrader from '../bulk-trader';
import BulkReports from '../bulk-reports';

const renderLegacy = () => {
    const result = render(<BulkTrader />);
    return result;
};

const makeApi = () => {
    const listeners = new Set();
    return {
        connection: { readyState: 1 },
        send: jest.fn(),
        emit: data => listeners.forEach(listener => listener({ data })),
        onMessage: () => ({
            subscribe: listener => {
                listeners.add(listener);
                return { unsubscribe: jest.fn(() => listeners.delete(listener)) };
            },
        }),
    };
};
const init = ({ id, cachedAccount = null, clientVirtual = 1, isAuthorized = true } = {}) => {
    localStorage.setItem('active_loginid', id);
    api_base.api = makeApi();
    api_base.account_id = id;
    api_base.account_info = { loginid: id, currency: 'USD' };
    api_base.is_authorized = isAuthorized;
    api_base.is_running = false;
    api_base.active_symbols = [];
    DerivWSAccountsService.getStoredAccounts.mockReturnValue(cachedAccount ? [cachedAccount] : []);
    OAuthTokenExchangeService.getAccessToken.mockReturnValue(null);
    useStore.mockReturnValue({
        client: {
            loginid: id, currency: 'USD', balance: '100',
            accounts: { [id]: { loginid: id, currency: 'USD', is_virtual: clientVirtual } },
            is_logged_in: true,
        },
    });
    let proposalCount = 0, purchaseCount = 0;
    requestBulkApi.mockImplementation(({ payload }) => {
        if (payload.contracts_for) return Promise.resolve({
            contracts_for: { available: [
                { contract_type: 'DIGITDIFF' }, { contract_type: 'DIGITMATCH' },
                { contract_type: 'DIGITUNDER' }, { contract_type: 'DIGITOVER' },
                { contract_type: 'DIGITEVEN' }, { contract_type: 'DIGITODD' },
                { contract_type: 'PUT' }, { contract_type: 'CALL' },
            ] },
        });
        if (payload.active_symbols) return Promise.resolve({ active_symbols: [] });
        if (payload.balance) return Promise.resolve({
            balance: { loginid: id, currency: 'USD', balance: 100 },
        });
        if (payload.proposal) return Promise.resolve({
            proposal: { id: 'p' + (123 + proposalCount++), ask_price: 0.5 },
        });
        if (payload.buy) return Promise.resolve({
            buy: { contract_id: 873352 + purchaseCount++, buy_price: 0.5 },
        });
        if (payload.proposal_open_contract) return Promise.resolve({});
        return Promise.resolve({});
    });
};
describe('Bulk Trader Matches / Differs button interactions (mock broker only)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        localStorage.clear();
        sessionStorage.clear();
        window.confirm = jest.fn(() => false);
    });
    afterEach(() => {
        cleanup();
        localStorage.clear();
        sessionStorage.clear();
    });

    it('restores demo button access without a cached OAuth list and submits a mocked Differs purchase', async () => {
        init({ id: 'VRTC7001' });
        window.confirm.mockReturnValue(true);
        renderLegacy();
        fireEvent.change(screen.getByLabelText('Trade type'),{target:{value:'DIGITDIFF'}});
        const button = screen.getByRole('button', { name: /Execute ×/ });
        expect(button).toBeEnabled();
        fireEvent.click(button);
        await waitFor(() => expect(requestBulkApi).toHaveBeenCalledWith(expect.objectContaining({
            payload:{buy:'1',price:.5,parameters:{amount:.5,basis:'stake',contract_type:'DIGITDIFF',currency:'USD',duration:1,duration_unit:'t',underlying_symbol:'R_100',barrier:'4'}}
        })));
        expect(requestBulkApi.mock.calls.some(([{payload}])=>payload.proposal&&payload.subscribe)).toBe(false);
        expect(window.confirm).not.toHaveBeenCalled();
    });

    it('directly submits Matches for a cached demo account', async () => {
        init({
            id: 'VRTC7001',
            cachedAccount: { account_id: 'VRTC7001', currency: 'USD', account_type: 'demo' },
        });
        renderLegacy();
        const button = screen.getByRole('button', { name: 'Execute ×1' });
        expect(button).toBeEnabled();
        fireEvent.click(button);
        expect(window.confirm).not.toHaveBeenCalled();
        await waitFor(() => expect(requestBulkApi).toHaveBeenCalledWith(
            expect.objectContaining({ payload: expect.objectContaining({ buy: expect.anything() }) })
        ));
    });

    it('verifies a real-account balance before direct mocked execution', async () => {
        init({
            id: 'CR7001', clientVirtual: 0,
            cachedAccount: { account_id: 'CR7001', currency: 'USD', account_type: 'real' },
        });
        renderLegacy();
        expect(screen.getByRole('button', { name: 'Execute ×1' })).toBeEnabled();
        fireEvent.click(screen.getByRole('button', { name: 'Execute ×1' }));
        await waitFor(() => expect(requestBulkApi).toHaveBeenCalledWith(
            expect.objectContaining({ payload: { balance: 1 } })
        ));
        expect(window.confirm).not.toHaveBeenCalled();
        await waitFor(() => expect(requestBulkApi).toHaveBeenCalledWith(
            expect.objectContaining({ payload: expect.objectContaining({ buy: expect.anything() }) })
        ));
        const payloads = requestBulkApi.mock.calls.map(([options]) => options.payload);
        expect(payloads.findIndex(p => p.balance)).toBeLessThan(payloads.findIndex(p => p.buy));
    });

    it('explains a missing authenticated account without silently placing an order', async () => {
        init({ id: 'VRTC7001', isAuthorized: false });
        renderLegacy();
        const button = screen.getByRole('button', { name: /Execute ×/ });
        expect(button).toBeEnabled();
        fireEvent.click(button);
        expect(await screen.findByText(/Select a verified authenticated Deriv account/)).toBeInTheDocument();
        expect(window.confirm).not.toHaveBeenCalled();
    });

    it('keeps actual recent digits independent of trade type and updates on each new tick', async () => {
        init({ id: 'VRTC7001' });
        renderLegacy();
        await waitFor(() => expect(api_base.api.send.mock.calls.some(
            ([payload]) => Boolean(payload.ticks_history)
        )).toBe(true));
        const request = api_base.api.send.mock.calls.find(([payload]) => payload.ticks_history)[0];
        act(() => api_base.api.emit({
            msg_type: 'history', req_id: request.req_id, pip_size: 2,
            subscription: { id: 'history-stream' },
            history: { prices: [100.01, 100.02, 100.05, 100.07, 100.08, 100.09], times: [1, 2, 3, 4, 5, 6] },
        }));
        const digits = () => [...document.querySelectorAll('.bulk-trader__recent span')].map(node => node.textContent).join('');
        expect(digits()).toBe('125789');
        expect(screen.getByLabelText('Recent market digits')).toBeInTheDocument();
        const circles = document.querySelectorAll('.bulk-trader__digit');
        expect(circles).toHaveLength(10);
        expect(document.querySelectorAll('.bulk-trader__ring-track')).toHaveLength(10);
        expect(document.querySelectorAll('.bulk-trader__ring-arc')).toHaveLength(4);
        expect(document.querySelectorAll('.bulk-trader__tick-indicator svg')).toHaveLength(1);
        expect(circles[9]).toHaveAttribute('aria-label',expect.stringContaining('latest tick'));
        expect(circles[1].querySelector('.bulk-trader__ring-arc')).toHaveAttribute('d','M 6 50 A 44 44 0 0 1 94 50');
        fireEvent.change(screen.getByLabelText('Trade type'), { target: { value: 'DIGITOVER' } });
        fireEvent.change(screen.getByLabelText('Digit'), { target: { value: '7' } });
        expect(digits()).toBe('125789');
        act(() => api_base.api.emit({ msg_type: 'tick', subscription: { id: 'history-stream' },
            tick: { symbol: 'R_100', quote: 100.10, pip_size: 2, epoch: 7 } }));
        expect(digits()).toBe('1257890');
        expect(screen.getByLabelText('Latest digit 0')).toHaveClass('bulk-trader__recent-latest');
        expect(document.querySelectorAll('.bulk-trader__tick-indicator svg')).toHaveLength(1);
        expect(document.querySelectorAll('.bulk-trader__digit')[0]).toHaveAttribute('aria-label',expect.stringContaining('latest tick'));
        expect(document.querySelectorAll('.bulk-trader__digit')[9].getAttribute('aria-label')).not.toContain('latest tick');
    });

    it.each([
        ['Differs', 'DIGITDIFF'],
        ['Over', 'DIGITOVER'],
        ['Even', 'DIGITEVEN'],
        ['Rise', 'CALL'],
    ])('keeps the mobile workspace visible and updates the persistent batch summary for %s', async (button, type) => {
        const previousWidth = window.innerWidth;
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
        try {
            init({ id: 'VRTC7001' });
            window.confirm.mockReturnValue(true);
            renderLegacy();
            const reportsToggle = screen.getByRole('button', { name: /^Reports$/ });
            expect(reportsToggle).toHaveAttribute('aria-expanded', 'false');
            expect(document.querySelector('.bulk-trader')).not.toHaveClass('bulk-trader--reports-open');

            fireEvent.change(screen.getByLabelText('Trade type'), { target: { value: type } });
            const tradeButton = screen.getByRole('button', { name: /Execute ×/ });
            await waitFor(() => expect(tradeButton).toBeEnabled());
            fireEvent.click(tradeButton);
            expect(window.confirm).not.toHaveBeenCalled();
            await waitFor(() => expect(screen.getByTestId('mobile-purchase-count')).toHaveTextContent('1/1'));
            expect(reportsToggle).toHaveAttribute('aria-expanded','false');
            expect(document.querySelector('.bulk-trader')).not.toHaveClass('bulk-trader--reports-open');
            fireEvent.click(reportsToggle);
            expect(screen.getByRole('button',{name:/Hide reports/})).toBeInTheDocument();
        } finally {
            Object.defineProperty(window, 'innerWidth', { configurable: true, value: previousWidth });
        }
    });

    it('does not open reports for an invalid configuration', async () => {
        const previousWidth = window.innerWidth;
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
        try {
            init({ id: 'VRTC7001' });
            renderLegacy();
            fireEvent.change(screen.getByLabelText('Number of runs at once'), { target: { value: '0' } });
            fireEvent.click(screen.getByRole('button', { name: /Execute ×/ }));
            expect(window.confirm).not.toHaveBeenCalled();
            expect(screen.getByRole('button', { name: /^Reports$/ }))
                .toHaveAttribute('aria-expanded', 'false');
            expect(document.querySelector('.bulk-trader')).not.toHaveClass('bulk-trader--reports-open');
        } finally {
            Object.defineProperty(window, 'innerWidth', { configurable: true, value: previousWidth });
        }
    });

    it('allows another demo batch immediately after a rejected direct buy', async () => {
        init({ id: 'VRTC7001' });
        window.confirm.mockReturnValue(true);
        const normalRequest = requestBulkApi.getMockImplementation();
        let attempts = 0;
        requestBulkApi.mockImplementation(options => {
            if (options.payload.buy && attempts++ === 0) {
                return Promise.reject(Object.assign(new Error('Deriv rejected the first buy'), {
                    bulkRequest: { kind: 'api_rejected', requestType: 'buy', dispatched: true },
                }));
            }
            return normalRequest(options);
        });

        renderLegacy();
        const button = screen.getByRole('button', { name: 'Execute ×1' });
        fireEvent.click(button);
        await waitFor(() => expect(screen.getByText(/Completed[.] 1[/]1 operations/)).toBeInTheDocument());
        expect(button).toBeEnabled();

        fireEvent.click(button);
        expect(window.confirm).not.toHaveBeenCalled();
        await waitFor(() => expect(requestBulkApi.mock.calls.some(([{ payload }]) => payload.buy)).toBe(true));
    });

    it('continues a demo batch through two ordinary broker rejections', async () => {
        init({ id: 'VRTC7001' });
        window.confirm.mockReturnValue(true);
        const normalRequest = requestBulkApi.getMockImplementation();
        let proposals = 0;
        requestBulkApi.mockImplementation(options => {
            if (options.payload.buy && proposals++ < 2) {
                return Promise.reject(Object.assign(new Error('Quote rejected'), {
                    bulkRequest: { kind: 'api_rejected', requestType: 'buy', dispatched: true },
                }));
            }
            return normalRequest(options);
        });
        renderLegacy();
        fireEvent.change(screen.getByLabelText('Number of runs at once'), { target: { value: '3' } });
        fireEvent.click(screen.getByRole('button', { name: /Execute ×/ }));

        await waitFor(() => expect(requestBulkApi.mock.calls.filter(([{ payload }]) => payload.buy)).toHaveLength(3), { timeout: 4000 });
        await waitFor(() => expect(requestBulkApi.mock.calls.filter(([{ payload }]) => payload.buy)).toHaveLength(3), { timeout: 4000 });
        await waitFor(() => expect(screen.getByText(/Completed[.] 3[/]3 operations/)).toBeInTheDocument(), { timeout: 4000 });
    });

    it('explains a second tap while a batch is still processing, without duplicating buys', async () => {
        init({ id: 'VRTC7001' });
        window.confirm.mockReturnValue(true);
        const normalRequest = requestBulkApi.getMockImplementation();
        let confirmBuy;
        requestBulkApi.mockImplementation(options => {
            if (options.payload.buy) {
                return new Promise(resolve => { confirmBuy = resolve; });
            }
            return normalRequest(options);
        });
        renderLegacy();
        const button = screen.getByRole('button', { name: 'Execute ×1' });
        fireEvent.click(button);
        await waitFor(() => expect(typeof confirmBuy).toBe('function'));
        fireEvent.click(button);
        expect(screen.getByText(/previous batch is still processing/i)).toBeInTheDocument();
        expect(window.confirm).not.toHaveBeenCalled();
        expect(requestBulkApi.mock.calls.filter(([{ payload }]) => payload.buy)).toHaveLength(1);
        await act(async () => confirmBuy({ buy: { contract_id: 45678, buy_price: 0.5 } }));
        await waitFor(() => expect(screen.getByText(/Completed[.] 1[/]1 operations/)).toBeInTheDocument());
    });

    it('uses the sell transaction as a fast recovery signal and accepts verified balance independently',async()=>{
        init({id:'VRTC7001'});
        const normal=requestBulkApi.getMockImplementation();
        requestBulkApi.mockImplementation(options=>options.payload.proposal_open_contract?
            Promise.resolve({proposal_open_contract:{contract_id:options.payload.contract_id,status:'won',profit:.4,is_sold:1}}):normal(options));
        renderLegacy();
        fireEvent.click(screen.getByRole('button',{name:'Execute ×1'}));
        await waitFor(()=>expect(screen.getByText(/Completed[.] 1[/]1 operations/)).toBeInTheDocument());
        act(()=>api_base.api.emit({msg_type:'balance',balance:{loginid:'VRTC7001',currency:'USD',balance:100.4}}));
        expect(screen.queryByLabelText('Selected account wallet balance')).not.toBeInTheDocument();
        expect(BulkReports.mock.calls[BulkReports.mock.calls.length-1][0].balance).toBe(100.4);
        act(()=>api_base.api.emit({msg_type:'transaction',transaction:{action:'sell',contract_id:873352}}));
        await waitFor(()=>expect(JSON.parse(sessionStorage.getItem('bulk-trader:records:VRTC7001'))[0]).toMatchObject({status:'won',profit:.4}),{timeout:3500});
        expect(requestBulkApi.mock.calls.filter(([{payload}])=>payload.buy)).toHaveLength(1);
    });
    it('allows a fresh batch while known open contracts are still settling',async()=>{
        init({id:'VRTC7001'});
        renderLegacy();
        const button=screen.getByRole('button',{name:'Execute ×1'});
        fireEvent.click(button);
        await waitFor(()=>expect(screen.getByText(/Completed[.] 1[/]1 operations/)).toBeInTheDocument());
        fireEvent.click(button);
        await waitFor(()=>expect(requestBulkApi.mock.calls.filter(([{payload}])=>payload.buy)).toHaveLength(2));
        await waitFor(()=>expect(screen.getByText(/Completed[.] 1[/]1 operations/)).toBeInTheDocument());
        const rows=JSON.parse(sessionStorage.getItem('bulk-trader:records:VRTC7001'));
        expect(rows.find(row=>row.contractId==='873352')).toMatchObject({status:'open'});
    });
    it('does not dispatch more orders while the combined 50-open ceiling is full',async()=>{
        init({id:'VRTC7001'});
        const old=Array.from({length:50},(_,i)=>({localId:'old:'+i,contractId:String(900000+i),status:'open',price:.5,timestamp:Date.now(),symbol:'R_100',settlementCheckAfter:Date.now()+60000}));
        sessionStorage.setItem('bulk-trader:records:VRTC7001',JSON.stringify(old));
        renderLegacy();
        fireEvent.click(screen.getByRole('button',{name:'Execute ×1'}));
        // One-shot execution must close immediately instead of waiting for slots.
        await waitFor(()=>expect(screen.getByText(/Completed[.] 0[/]1 operations/)).toBeInTheDocument());
        expect(screen.getByText(/1 skipped; not queued/)).toBeInTheDocument();
        expect(screen.queryByRole('button',{name:/^Stop ·/})).not.toBeInTheDocument();
        expect(requestBulkApi.mock.calls.filter(([{payload}])=>payload.buy)).toHaveLength(0);
    });
    it('rejects over 50 executions even when the input is set programmatically',()=>{
        init({id:'VRTC7001'});renderLegacy();
        const input=screen.getByLabelText('Number of runs at once');
        expect(input).toHaveAttribute('max','50');
        fireEvent.change(input,{target:{value:'51'}});
        expect(screen.getByRole('button',{name:/Execute ×/})).toBeDisabled();
        expect(screen.getByText(/Maximum 50 trades per batch/)).toBeInTheDocument();
        expect(requestBulkApi.mock.calls.some(([{payload}])=>payload.buy)).toBe(false);
    });

    it('permits a NEW demo batch despite an unconfirmed historical row, without replaying the old buy', async () => {
        init({ id: 'VRTC7001' });
        window.confirm.mockReturnValue(true);
        sessionStorage.setItem('bulk-trader:records:VRTC7001', JSON.stringify([
            { localId: 'old-batch:0', status: 'unconfirmed', reason: 'Previous buy acknowledgement missing' },
        ]));
        renderLegacy();
        fireEvent.click(screen.getByRole('button', { name: 'Execute ×1' }));
        expect(window.confirm).not.toHaveBeenCalled();
        await waitFor(() => expect(requestBulkApi.mock.calls.filter(([{ payload }]) => payload.buy)).toHaveLength(1));
    });

    it('still blocks a new real-money batch while a previous purchase is unconfirmed', async () => {
        init({
            id: 'CR7001', clientVirtual: 0,
            cachedAccount: { account_id: 'CR7001', currency: 'USD', account_type: 'real' },
        });
        sessionStorage.setItem('bulk-trader:records:CR7001', JSON.stringify([
            { localId: 'old-batch:0', status: 'unconfirmed', reason: 'Previous buy acknowledgement missing' },
        ]));
        renderLegacy();
        fireEvent.click(screen.getByRole('button', { name: 'Execute ×1' }));
        expect(screen.getByText(/earlier purchase has no confirmation/i)).toBeInTheDocument();
        expect(window.confirm).not.toHaveBeenCalled();
        expect(requestBulkApi.mock.calls.some(([{ payload }]) => payload.buy)).toBe(false);
    });

    it.each([['Over 4','DIGITOVER','4'],['Under 4','DIGITUNDER','4'],['Under 8','DIGITUNDER','8'],
        ['Over 3','DIGITOVER','3'],['Under 7','DIGITUNDER','7'],['Over 2','DIGITOVER','2']])
    ('dispatches %s with its own digit and no second confirmation', async (label, type, digit) => {
        init({ id: 'VRTC7001' });
        render(<BulkTrader />);
        fireEvent.click(screen.getByRole('button', { name: label }));
        await waitFor(() => expect(requestBulkApi).toHaveBeenCalledWith(expect.objectContaining({
            payload: expect.objectContaining({buy:'1',parameters:expect.objectContaining({contract_type:type,barrier:digit})})
        })));
        await waitFor(() => expect(requestBulkApi.mock.calls.some(([{payload}]) => payload.buy)).toBe(true));
        expect(window.confirm).not.toHaveBeenCalled();
    });

    it('updates only the selected-digit shortcuts', () => {
        init({ id: 'VRTC7001' });
        render(<BulkTrader />);
        fireEvent.change(screen.getByLabelText('Digit'), { target: {value:'6'} });
        for (const name of ['Over 6','Under 6','Under 8','Over 3','Under 7','Over 2'])
            expect(screen.getByRole('button',{name})).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Digit'), { target: {value:'9'} });
        expect(screen.getByRole('button',{name:'Over 9'})).toBeDisabled();
    });

    it('renders broker-provided payout multipliers without submitting a buy', async () => {
        init({ id: 'VRTC7001' });
        const normalRequest = requestBulkApi.getMockImplementation();
        requestBulkApi.mockImplementation(options => options.payload.proposal && !options.payload.subscribe
            ? Promise.resolve({proposal:{id:'display-only',ask_price:.5,payout:.95}})
            : normalRequest(options));
        render(<BulkTrader />);
        await waitFor(() => expect(screen.getByRole('button',{name:'Under 8'})).toHaveTextContent('1.90×'), {timeout:3000});
        expect(requestBulkApi.mock.calls.some(([{payload}]) => payload.buy)).toBe(false);
    });

    it('uses a single batch even when legacy automation settings are persisted',async()=>{
        init({id:'VRTC7001'});
        localStorage.setItem('bulk-trader:configuration:v1:'+encodeURIComponent('authenticated:VRTC7001'),JSON.stringify({quantity:'2',maxTrades:'5',batchMode:'continuous',maxOpen:'2000',stopLossEnabled:true,stopLoss:'5'}));
        render(<BulkTrader/>);
        expect(screen.queryByLabelText('Batch Mode')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Maximum Trades')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Stop Loss')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button',{name:'Execute ×2'}));
        await waitFor(()=>expect(screen.getByText(/Completed[.] 2[/]2 operations/)).toBeInTheDocument());
        const buys=requestBulkApi.mock.calls.filter(([{payload}])=>payload.buy);
        expect(buys).toHaveLength(2);expect(new Set(buys.map(([{reqId}])=>reqId)).size).toBe(2);
    });
    it('editing the digit does not buy, but the quick digit submits the selected contract once',async()=>{
        init({id:'VRTC7001'});
        render(<BulkTrader/>);
        fireEvent.change(screen.getByLabelText('Trade type'),{target:{value:'DIGITOVER'}});
        fireEvent.change(screen.getByLabelText('Digit'),{target:{value:'3'}});
        expect(requestBulkApi.mock.calls.some(([{payload}])=>payload.buy)).toBe(false);
        expect(screen.getByRole('button',{name:'Execute Over 9'})).toBeDisabled();
        fireEvent.click(screen.getByRole('button',{name:'Execute Over 6'}));
        expect(screen.getByLabelText('Digit')).toHaveValue('6');
        await waitFor(()=>expect(requestBulkApi.mock.calls.filter(([{payload}])=>payload.buy)).toHaveLength(1));
        expect(requestBulkApi.mock.calls.find(([{payload}])=>payload.buy)[0].payload.parameters).toMatchObject({contract_type:'DIGITOVER',barrier:'6'});
    });
    it('keeps one shared terminal configuration and one live analysis workspace', () => {
        init({id:'VRTC7001'});
        render(<BulkTrader/>);
        expect(screen.getByLabelText('Bulk Trader')).toHaveClass('bulk-trader--terminal');
        const config=screen.getByLabelText('Trading configuration');
        const analysis=screen.getByLabelText('Live digit analysis and execution');
        expect(config).toContainElement(screen.getByLabelText('Number of runs at once'));
        expect(analysis).toContainElement(screen.getByLabelText('Analysis ticks'));
        expect(analysis).toContainElement(screen.getByRole('button',{name:'Under 8'}));
        expect(analysis.querySelectorAll('.bulk-trader__digit')).toHaveLength(10);
        fireEvent.change(screen.getByLabelText('Digit'),{target:{value:'6'}});
        expect(screen.getByLabelText('Digit')).toHaveValue('6');
        expect(screen.getByRole('button',{name:'Over 6'})).toBeInTheDocument();
        expect(screen.getByRole('button',{name:'Execute Matches 6'})).toHaveAttribute('aria-pressed','true');
    });

    it('keeps the mobile stop control outside the activity workspace and quick digits in configuration',async()=>{
        const previousWidth=window.innerWidth;
        Object.defineProperty(window,'innerWidth',{configurable:true,value:390});
        try{
            init({id:'VRTC7001'});
            const normal=requestBulkApi.getMockImplementation();
            let confirmBuy;
            requestBulkApi.mockImplementation(options=>options.payload.buy?new Promise(resolve=>{confirmBuy=resolve;}):normal(options));
            render(<BulkTrader/>);
            expect(screen.getByLabelText('Quick digit execution').querySelectorAll('button')).toHaveLength(10);
            const footer=screen.getByLabelText('Mobile execution dock');
            expect(footer).not.toBeDisabled();
            expect(footer.querySelector('.bulk-trader__mobile-dock-stop')).toBeDisabled();
            fireEvent.click(screen.getByRole('button',{name:/^Execute ×1/}));
            await waitFor(()=>expect(typeof confirmBuy).toBe('function'));
            const stop=screen.getByRole('button',{name:/^Stop ·/});
            expect(footer).toContainElement(stop);
            expect(screen.getByRole('button',{name:/^Execute ×1/})).toBeDisabled();
            fireEvent.click(stop);
            await act(async()=>confirmBuy({buy:{contract_id:987654,buy_price:.5}}));
        }finally{Object.defineProperty(window,'innerWidth',{configurable:true,value:previousWidth});}
    });
    it('opens each mobile report directly from its compact shortcut',()=>{
        const previousWidth=window.innerWidth;
        Object.defineProperty(window,'innerWidth',{configurable:true,value:390});
        try{
            init({id:'VRTC7001'});
            render(<BulkTrader/>);
            const strip=screen.getByLabelText('Mobile trading reports');
            expect(strip).toHaveTextContent('0 runs');
            expect(strip).toHaveTextContent('— WR');
            expect(strip.closest('.bulk-trader__workspace')).toBeNull();
            for(const [index,label] of ['Summary','Transactions','Journal'].entries()){
                fireEvent.click(screen.getByRole('button',{name:'Open '+label+' report'}));
                const lastProps=BulkReports.mock.calls.at(-1)[0];
                expect(lastProps).toMatchObject({reportsOpen:true,mobileInitialSection:index});
                fireEvent.click(screen.getByRole('button',{name:'Hide reports'}));
            }
        }finally{Object.defineProperty(window,'innerWidth',{configurable:true,value:previousWidth});}
    });
    it('uses a single persistent mobile dock with shared settings and opens reports on demand', async () => {
        const previousWidth=window.innerWidth;
        Object.defineProperty(window,'innerWidth',{configurable:true,value:390});
        try {
            init({id:'VRTC7001'});
            render(<BulkTrader/>);
            const root=screen.getByLabelText('Bulk Trader');
            expect(root).toHaveClass('bulk-trader--mobile-terminal');
            const dock=screen.getByLabelText('Trading execution controls');
            expect(root).toContainElement(dock);
            expect(root.querySelectorAll('.bulk-trader__execution-dock')).toHaveLength(1);
            expect(root.querySelectorAll('.bulk-trader__market-control')).toHaveLength(1);
            const mobileTop=screen.getByLabelText('Mobile market and contract controls');
            expect(mobileTop).toContainElement(screen.getByLabelText('Trade type'));
            expect(mobileTop).toContainElement(screen.getByLabelText('Analysis ticks'));
            expect(mobileTop).toContainElement(screen.getByLabelText('Duration (ticks)'));
            expect(root.querySelectorAll('.bulk-trader__mobile-arc-track')).toHaveLength(10);
            expect(dock.querySelectorAll('.bulk-trader__dispatch-button')).toHaveLength(6);
            const shortcuts=screen.getByLabelText('1-Click Instant Dispatch');
            expect(shortcuts.querySelectorAll('button')[0]).toHaveTextContent('O4');
            expect(screen.getByRole('button',{name:'Under 8'})).toHaveTextContent('U8');
            expect(screen.getByRole('button',{name:'Over 2'})).toHaveTextContent('O2');
            expect(screen.getByText(/Quick digits · tap to execute/)).toBeInTheDocument();
            fireEvent.change(screen.getByLabelText('Digit'),{target:{value:'6'}});
            expect(screen.getByRole('button',{name:'Over 6'})).toHaveTextContent('O6');
            expect(screen.getByRole('button',{name:'Under 6'})).toHaveTextContent('U6');
            expect(screen.queryByLabelText('Batch Mode')).not.toBeInTheDocument();
            fireEvent.change(screen.getByLabelText('Number of runs at once'),{target:{value:'1'}});
            fireEvent.click(screen.getByRole('button',{name:'Under 8'}));
            await waitFor(()=>expect(screen.getByTestId('mobile-purchase-count')).toHaveTextContent('1/1'));
            expect(root).not.toHaveClass('bulk-trader--reports-open');
            const footer=screen.getByLabelText('Mobile execution dock');
            expect(footer.closest('.bulk-trader__workspace')).toBeNull();
            expect(footer.querySelector('progress')).toHaveAttribute('value','1');
            expect(root.querySelectorAll('.bulk-trader__execution-dock')).toHaveLength(1);
            fireEvent.click(screen.getByRole('button',{name:'Reports'}));
            expect(root).toHaveClass('bulk-trader--reports-open');
        } finally {
            Object.defineProperty(window,'innerWidth',{configurable:true,value:previousWidth});
        }
    });

    it('desktop report opens on an eligible run and stays closed when manually hidden during execution',async()=>{
        const previousWidth=window.innerWidth;
        Object.defineProperty(window,'innerWidth',{configurable:true,value:1440});
        try{
            init({id:'VRTC7001'});
            const normal=requestBulkApi.getMockImplementation();
            let verifyBalance;
            let firstBalance=true;
            // Hold only the first preflight response. The capacity scheduler
            // independently verifies funds again before dispatch; answer that
            // request normally instead of leaving a second promise unresolved.
            requestBulkApi.mockImplementation(options=>{
                if(options.payload.balance&&firstBalance){
                    firstBalance=false;
                    return new Promise(resolve=>{verifyBalance=resolve;});
                }
                return normal(options);
            });
            render(<BulkTrader/>);
            const root=screen.getByLabelText('Bulk Trader');
            const config=screen.getByLabelText('Trading configuration');
            const market=screen.getByLabelText('Live digit analysis');
            const slot=root.querySelector('.bt-desktop-report-slot');
            const toggle=root.querySelector('.bulk-trader__report-toggle');
            expect(slot.parentElement).toBe(config.parentElement);
            expect(market.parentElement.parentElement).toBe(slot.parentElement);
            expect(toggle).toHaveAttribute('aria-expanded','false');
            fireEvent.click(toggle);
            expect(toggle).toHaveAttribute('aria-expanded','true');
            fireEvent.click(toggle);
            fireEvent.click(screen.getByRole('button',{name:/Execute ×/}));
            await waitFor(()=>expect(typeof verifyBalance).toBe('function'));
            expect(toggle).toHaveAttribute('aria-expanded','true');
            expect(BulkReports.mock.calls.at(-1)[0]).toMatchObject({desktopSummaryRequest:1,reportsOpen:true});
            fireEvent.click(toggle);
            await act(async()=>verifyBalance({balance:{loginid:'VRTC7001',currency:'USD',balance:100}}));
            await waitFor(()=>expect(requestBulkApi.mock.calls.some(([{payload}])=>payload.buy)).toBe(true));
            expect(requestBulkApi.mock.calls.filter(([{payload}])=>payload.balance).length).toBeGreaterThanOrEqual(2);
            expect(toggle).toHaveAttribute('aria-expanded','false');
            expect(screen.getByLabelText('Live digit analysis')).toBe(market);
        }finally{Object.defineProperty(window,'innerWidth',{configurable:true,value:previousWidth});}
    });

});

describe.each([{mode:'demo',accountId:'VRTC7001',clientVirtual:1,flag:'PUBLIC_MANUAL_MASTER_ROUTING_ENABLED'},
    {mode:'real',accountId:'CR7001',clientVirtual:0,flag:'PUBLIC_MANUAL_REAL_MASTER_ROUTING_ENABLED'}])('Bulk Trader $mode master server routing',({mode,accountId,clientVirtual,flag})=>{
    let originalFlag;
    beforeEach(()=>{
        originalFlag=process.env[flag];
        process.env[flag]='true';
        jest.clearAllMocks();localStorage.clear();sessionStorage.clear();
        init({id:accountId,cachedAccount:{account_id:accountId,currency:'USD',account_type:mode},clientVirtual});
    });
    afterEach(()=>{
        cleanup();localStorage.clear();sessionStorage.clear();
        if(originalFlag===undefined)delete process.env[flag];
        else process.env[flag]=originalFlag;
    });
    it('persists unique server operation IDs before dispatch; reports excess orders skipped and sends no socket buys',async()=>{
        const sent=[];
        resolveManualPurchaseRoute.mockImplementation(async({canSend})=>({
            kind:'server',isCurrent:canSend,prepare:(payload,operationId)=>async()=>{
                const record=JSON.parse(sessionStorage.getItem('bulk-trader:records:'+accountId)).find(row=>row.operationId===operationId);
                expect(record).toMatchObject({status:'buying',price:.5});
                sent.push({operationId,payload});
                return {buy:{contract_id:700000+sent.length,buy_price:payload.price}};
            },
        }));
        renderLegacy();
        fireEvent.change(screen.getByLabelText('Number of runs at once'),{target:{value:'12'}});
        fireEvent.click(screen.getByRole('button',{name:/Execute ×/}));
        await waitFor(()=>expect(screen.getByText(/Completed[.] 10[/]12 operations/)).toBeInTheDocument(),{timeout:4000});
        expect(sent).toHaveLength(10);
        expect(resolveManualPurchaseRoute).toHaveBeenCalledWith(expect.objectContaining({accountId,mode}));
        expect(new Set(sent.map(x=>x.operationId)).size).toBe(10);
        expect(sent.every(x=>x.payload.buy==='1'&&x.payload.parameters.contract_type==='DIGITMATCH')).toBe(true);
        expect(requestBulkApi.mock.calls.filter(([{payload}])=>payload.buy)).toHaveLength(0);
        expect(JSON.parse(sessionStorage.getItem('bulk-trader:records:'+accountId)).filter(row=>row.operationId&&row.status==='open')).toHaveLength(10);
    });
    it('does not retry ambiguous server orders or accept a second batch while unresolved',async()=>{
        const send=jest.fn(async()=>{throw Error('Server purchase could not be confirmed.');});
        resolveManualPurchaseRoute.mockImplementation(async({canSend})=>({kind:'server',isCurrent:canSend,prepare:()=>send}));
        renderLegacy();
        const button=screen.getByRole('button',{name:/Execute ×1/});
        fireEvent.click(button);
        await waitFor(()=>expect(screen.getByText(/Stopped[.] 1[/]1 operations/)).toBeInTheDocument());
        const record=JSON.parse(sessionStorage.getItem('bulk-trader:records:'+accountId))[0];
        expect(record).toMatchObject({status:'unconfirmed',operationId:expect.any(String)});
        fireEvent.click(button);
        expect(screen.getByText(/earlier purchase has no confirmation/i)).toBeInTheDocument();
        expect(send).toHaveBeenCalledTimes(1);
        expect(requestBulkApi.mock.calls.filter(([{payload}])=>payload.buy)).toHaveLength(0);
    });
    it('a failed route is blocked before buying; verified followers retain direct buys',async()=>{
        resolveManualPurchaseRoute.mockRejectedValueOnce(Error('Master purchase route unavailable. No purchase sent.'));
        renderLegacy();
        const button=screen.getByRole('button',{name:/Execute ×1/});
        fireEvent.click(button);
        await waitFor(()=>expect(screen.getByText(/Master purchase route unavailable/)).toBeInTheDocument());
        expect(requestBulkApi.mock.calls.filter(([{payload}])=>payload.buy)).toHaveLength(0);
        resolveManualPurchaseRoute.mockImplementation(async({canSend})=>({kind:'direct',isCurrent:canSend}));
        fireEvent.click(button);
        await waitFor(()=>expect(requestBulkApi.mock.calls.filter(([{payload}])=>payload.buy)).toHaveLength(1));
    });
    it.each([['Under 8','DIGITUNDER','8'],['Over 2','DIGITOVER','2']])('routes quick %s through the verified master purchase path',async(label,type,barrier)=>{
        const sent=[];
        resolveManualPurchaseRoute.mockImplementation(async({canSend})=>({kind:'server',isCurrent:canSend,prepare:(payload,operationId)=>async()=>{
            sent.push({payload,operationId});return {buy:{contract_id:700001,buy_price:payload.price}};
        }}));
        renderLegacy();
        fireEvent.click(screen.getByRole('button',{name:'Execute '+label}));
        await waitFor(()=>expect(screen.getByText(/Completed[.] 1[/]1 operations/)).toBeInTheDocument());
        expect(sent).toHaveLength(1);
        expect(sent[0].payload.parameters).toMatchObject({contract_type:type,barrier});
        expect(resolveManualPurchaseRoute).toHaveBeenCalledWith(expect.objectContaining({accountId,mode}));
        expect(requestBulkApi.mock.calls.filter(([{payload}])=>payload.buy)).toHaveLength(0);
    });
});
