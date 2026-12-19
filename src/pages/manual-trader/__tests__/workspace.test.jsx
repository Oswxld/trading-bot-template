import React from 'react';
import {fireEvent,render,screen} from '@testing-library/react';
import {DBOT_TABS,TAB_HASHES,TAB_IDS} from '@/constants/bot-contents';
import ManualTrader from '../manual-trader';
jest.mock('@/hooks/useStore',()=>({useStore:()=>({client:{loginid:'VRTC1'}})}));
jest.mock('@/external/bot-skeleton',()=>({api_base:{}}));
jest.mock('@/services/derivws-accounts.service',()=>({DerivWSAccountsService:{getStoredAccounts:()=>[]}}));
jest.mock('@/services/oauth-token-exchange.service',()=>({OAuthTokenExchangeService:{getAccessToken:()=>null}}));
jest.mock('../manual-purchase',()=>({executeManualTrade:jest.fn()}));
jest.mock('@/services/admin-test-kit',()=>({isAdminTestActive:()=>false,isAdminTestTransportReady:()=>false}));
jest.mock('../../custom-trader/use-custom-market-preview',()=>({useCustomMarketPreview:jest.fn(()=>({analysis:require('../../custom-trader/market-analysis-model').emptyCustomAnalysis()}))}));
jest.mock('../../bulk-trader/use-bulk-market-analysis',()=>({useBulkMarketAnalysis:jest.fn()}));
jest.mock('../../chart/chart-wrapper',()=>({__esModule:true,default:({market,onMarketChange,show_digits_stats,prefix})=><div data-testid="shared-chart" data-market={market} data-prefix={prefix} data-digits={String(show_digits_stats)}><button onClick={()=>onMarketChange('1HZ100V')}>Change chart market</button></div>}));

test('Manual Trader has a stable hash and preserves existing tab hashes',()=>{
    expect(TAB_HASHES[DBOT_TABS.MANUAL_TRADER]).toBe('manual_trader');
    expect(TAB_IDS[DBOT_TABS.MANUAL_TRADER]).toBe('id-manual-trader');
    expect(TAB_HASHES.filter(hash=>hash!=='manual_trader')).toEqual(['dashboard','bot_builder','chart','analysis','bulk_trader','trading_bots','custom_trader','match_hunter','signals','copy_trading','tutorial','community']);
    for(const index of Object.values(DBOT_TABS))expect(TAB_IDS[index]).toBeTruthy();
});
test('workspace has chart, manual controls, reports and no executable purchases',()=>{
    render(<ManualTrader/>);
    expect(screen.getByRole('main',{name:'Manual Trader'})).toBeInTheDocument();
    expect(screen.getByRole('region',{name:'Live market chart'})).toBeInTheDocument();
    expect(screen.getByRole('complementary',{name:'Manual trading controls'})).toBeInTheDocument();
    expect(screen.getByRole('complementary',{name:'Trading reports'})).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Even'})).toBeDisabled();
    expect(screen.getByRole('button',{name:'Odd'})).toBeDisabled();
});

test('reuses the shared chart with a local market selection and native digit stats disabled',()=>{
    render(<ManualTrader/>);
    const chart=screen.getByTestId('shared-chart');
    expect(chart).toHaveAttribute('data-market','R_100');
    expect(chart).toHaveAttribute('data-prefix','manual-trader');
    expect(chart).toHaveAttribute('data-digits','false');
    fireEvent.click(screen.getByRole('button',{name:'Change chart market'}));
    expect(chart).toHaveAttribute('data-market','1HZ100V');
    expect(screen.getByRole('button',{name:'Even'})).toBeDisabled();
});

test('shared digit circles show ten historical frequency cells without invented values or extra controls',()=>{
    render(<ManualTrader/>);
    expect(screen.getAllByRole('img')).toHaveLength(10);
    expect(screen.getByRole('img',{name:'Digit 0, —'})).toBeInTheDocument();
    expect(screen.queryByText(/Recent digits/)).not.toBeInTheDocument();
    const preview=require('../../custom-trader/use-custom-market-preview').useCustomMarketPreview;
    expect(preview).toHaveBeenCalledWith('R_100',true);
    fireEvent.click(screen.getByRole('button',{name:'Change chart market'}));
    expect(preview).toHaveBeenLastCalledWith('1HZ100V',true);
});

test('contract search changes the action pair while keeping purchases disabled',()=>{
    render(<ManualTrader/>);
    fireEvent.click(screen.getByRole('button',{name:'Contract type: Even / Odd'}));
    fireEvent.change(screen.getByRole('searchbox',{name:'Search contract families'}),{target:{value:'matches'}});
    expect(screen.queryByRole('button',{name:'Over / Under'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Matches / Differs'}));
    expect(screen.getByRole('button',{name:'Matches'})).toBeDisabled();
    expect(screen.getByRole('button',{name:'Differs'})).toBeDisabled();
    expect(screen.getAllByRole('img')).toHaveLength(10);
});
test('rise/fall hides digit circles and unimplemented families stay unavailable',()=>{
    render(<ManualTrader/>);
    fireEvent.click(screen.getByRole('button',{name:'Contract type: Even / Odd'}));
    expect(screen.getByRole('button',{name:/Multipliers/})).toBeDisabled();
    expect(screen.getByRole('button',{name:/Higher \/ Lower/})).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'Rise / Fall'}));
    expect(screen.getByRole('button',{name:'Rise'})).toBeDisabled();
    expect(screen.getByRole('button',{name:'Fall'})).toBeDisabled();
    expect(screen.queryAllByRole('img')).toHaveLength(0);
});
test('contract menu handles empty search and Escape',()=>{
    render(<ManualTrader/>);
    const trigger=screen.getByRole('button',{name:'Contract type: Even / Odd'});
    fireEvent.click(trigger);
    const search=screen.getByRole('searchbox',{name:'Search contract families'});
    fireEvent.change(search,{target:{value:'not a contract'}});
    expect(screen.getByText('No matching contracts.')).toBeInTheDocument();
    fireEvent.keyDown(search,{key:'Escape'});
    expect(trigger).toHaveAttribute('aria-expanded','false');
    expect(trigger).toHaveFocus();
});

test('stake and duration controls are editable but cannot execute a purchase',()=>{
    render(<ManualTrader/>);
    const stake=screen.getByRole('spinbutton',{name:'Stake amount'});
    expect(stake).toHaveValue(1);
    fireEvent.click(screen.getByRole('button',{name:'Increase stake'}));
    expect(stake).toHaveValue(1.1);
    fireEvent.click(screen.getByRole('button',{name:'5 tick duration'}));
    expect(screen.getByRole('spinbutton',{name:'Duration value'})).toHaveValue(5);
    fireEvent.change(stake,{target:{value:'0'}});
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a positive stake');
    expect(screen.getByRole('button',{name:'Payout'})).toBeDisabled();
    expect(screen.getByRole('button',{name:'Even'})).toBeDisabled();
});
test('digit controls follow the family and display invalid boundary actions',()=>{
    render(<ManualTrader/>);
    expect(screen.queryByRole('button',{name:'Select digit 0'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Contract type: Even / Odd'}));
    fireEvent.click(screen.getByRole('button',{name:'Over / Under'}));
    fireEvent.click(screen.getByRole('button',{name:'Select digit 9'}));
    expect(screen.getByText(/Over 9 is unavailable/)).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Over'})).toHaveAttribute('title','Invalid barrier');
    expect(screen.getByRole('button',{name:'Under'})).toBeDisabled();
});
test('switching from minute duration to a digit family restores tick duration',()=>{
    render(<ManualTrader/>);
    fireEvent.click(screen.getByRole('button',{name:'Contract type: Even / Odd'}));
    fireEvent.click(screen.getByRole('button',{name:'Rise / Fall'}));
    fireEvent.change(screen.getByRole('combobox',{name:'Duration unit'}),{target:{value:'m'}});
    expect(screen.getByRole('combobox',{name:'Duration unit'})).toHaveValue('m');
    fireEvent.click(screen.getByRole('button',{name:'Contract type: Rise / Fall'}));
    fireEvent.click(screen.getByRole('button',{name:'Matches / Differs'}));
    expect(screen.getByRole('combobox',{name:'Duration unit'})).toHaveValue('t');
    expect(screen.getByRole('spinbutton',{name:'Duration value'})).toHaveValue(1);
    expect(screen.getByRole('button',{name:'Select digit 5'})).toHaveAttribute('aria-pressed','true');
});

test('report navigation replaces placeholders and protects reset when empty',()=>{
    render(<ManualTrader/>);
    expect(screen.getByText('No manual trades recorded yet.')).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Reset reports'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'Transactions'}));
    expect(screen.getByText('No transactions yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Journal'}));
    expect(screen.getByText('No journal entries yet')).toBeInTheDocument();
    expect(screen.getByText('Total payout')).toBeInTheDocument();
});

test('manual purchase actions are outside the scrollable trading workspace',()=>{
    render(<ManualTrader/>);
    const main=screen.getByRole('main',{name:'Manual Trader'});
    const dock=screen.getByRole('region',{name:'Purchase actions'});
    const scroll=main.querySelector('.mt-workspace-scroll');
    expect(scroll).toContainElement(screen.getByRole('region',{name:'Live market chart'}));
    expect(scroll).toContainElement(screen.getByRole('complementary',{name:'Manual trading controls'}));
    expect(scroll).not.toContainElement(dock);
    expect(dock).toContainElement(screen.getByRole('button',{name:'Even'}));
    expect(screen.getAllByRole('button',{name:'Even'})).toHaveLength(1);
});

test('mobile reports open full-screen and return without resetting trade settings',()=>{
    const old=window.matchMedia;
    window.matchMedia=jest.fn(query=>({matches:query.includes('1023'),addEventListener:jest.fn(),removeEventListener:jest.fn()}));
    try{
        render(<ManualTrader/>);
        expect(screen.queryByRole('complementary',{name:'Trading reports'})).not.toBeInTheDocument();
        fireEvent.change(screen.getByRole('spinbutton',{name:'Stake amount'}),{target:{value:'3.5'}});
        fireEvent.click(screen.getByRole('button',{name:/Show Reports/}));
        const dialog=screen.getByRole('dialog',{name:'Manual Trader reports'});
        expect(dialog).toHaveAttribute('aria-modal','true');
        fireEvent.click(screen.getByRole('button',{name:'Transactions'}));
        expect(screen.getByText('No transactions yet')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button',{name:'Back to trading'}));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('spinbutton',{name:'Stake amount'})).toHaveValue(3.5);
        fireEvent.click(screen.getByRole('button',{name:/Show Reports/}));
        fireEvent.keyDown(document,{key:'Escape'});
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }finally{window.matchMedia=old;}
});
