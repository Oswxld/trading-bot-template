import {createCustomAnalysisWindow,emptyCustomAnalysis} from '../market-analysis-model';
import CustomLiveMarket from '../custom-live-market';
import {render,screen} from '@testing-library/react';
import React from 'react';
jest.mock('@/external/bot-skeleton',()=>({api_base:{}}));
jest.mock('@/services/admin-test-kit',()=>({isAdminTestActive:()=>false,isAdminTestTransportReady:()=>false}));
jest.mock('../../bulk-trader/use-bulk-market-analysis',()=>({useBulkMarketAnalysis:()=>({counts:Array(10).fill(0),sampleCount:0,topThree:[],lowest:null,recent:[],lastDigit:null,status:'Connecting',currentPrice:'—',even:0,odd:0,low:0,high:0})}));
const tick=(quote,epoch,pip_size=2)=>({quote,epoch,pip_size});
test('counts only accepted digits, retaining trailing zeros and reconciling overlapping history',()=>{
    const a=createCustomAnalysisWindow(10);
    expect(a.receive(tick(123.4,101))).toBe(true);
    expect(a.receive(tick(123.4,101))).toBe(false);
    expect(a.receive(tick(123.41,100))).toBe(false);
    a.receive(tick(123.42,102));
    a.hydrate({history:{prices:[123.49,123.4],times:[100,101]},pip_size:2});
    const s=a.snapshot('Live');
    expect(s.sampleCount).toBe(3);
    expect(s.recent).toEqual([9,0,2]);
    expect(s.currentPrice).toBe('123.42');
    expect(s.counts[0]).toBe(1);
    expect(s.even).toBe(2);
});
test('renders the ten shared circles, actual current quote and simulation label without order controls',()=>{
    const a=createCustomAnalysisWindow();a.receive(tick(123.4,101));
    render(<CustomLiveMarket running simulated market="R_100" marketName="Volatility 100 Index" accountId="test" mobile={false} analysis={a.snapshot('Live')}/>);
    expect(screen.getAllByRole('img')).toHaveLength(10);
    expect(screen.getByRole('img',{name:/Digit 0, 100.0%/})).toBeInTheDocument();
    expect(screen.getByText('123.40')).toBeInTheDocument();
    expect(screen.getByText('SIMULATED · Live')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
});
test('an empty window never presents invented frequencies',()=>{
    render(<CustomLiveMarket running={false} simulated={false} market="R_100" marketName="Volatility 100 Index" accountId="" mobile analysis={emptyCustomAnalysis()}/>);
    expect(screen.getAllByRole('img')).toHaveLength(10);
    expect(screen.getByRole('img',{name:'Digit 0, —'})).toBeInTheDocument();
});
