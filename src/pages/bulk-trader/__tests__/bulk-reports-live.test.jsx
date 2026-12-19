import React from 'react';
import { render, screen, within, fireEvent } from '@testing-library/react';

jest.mock('@/components/draggable/draggable-resize-wrapper', () => ({
    __esModule: true,
    default: ({ children }) => <section>{children}</section>,
}));
jest.mock('@/components/run-panel/run-panel', () => ({
    StatisticsSummary: () => null,
}));
jest.mock('@/components/market/market-icon', () => ({
    MarketIcon: ({ type }) => <span data-testid='market-icon'>{type}</span>,
}));
jest.mock('@/components/trade-type/trade-type-icon', () => ({
    TradeTypeIcon: ({ type }) => <span data-testid='trade-icon'>{type}</span>,
}));
jest.mock('@deriv/quill-icons', () => ({
    LegacyRadioOnIcon: () => <span data-testid='entry-radio'>●</span>,
    LegacyRadioOffIcon: () => <span data-testid='exit-radio'>○</span>,
}));
jest.mock('@/components/transactions/transaction-loaders', () => ({
    TransactionFieldLoader: () => <svg data-testid='deriv-transaction-shimmer' />,
}));

import BulkReports, { TradesTable } from '../bulk-reports';

const record = overrides => ({
    localId: 'batch:0',
    number: 1,
    timestamp: new Date('2026-11-11T01:42:28.000Z').getTime(),
    contractId: '38613361799',
    symbol: 'R_100',
    symbolName: 'Volatility 100 Index',
    contractType: 'Matches',
    entrySpot: '510.91',
    exitSpot: null,
    price: 0.5,
    profit: null,
    status: 'open',
    ...overrides,
});

describe('Bulk Trader native Deriv-style transactions display', () => {
    it('shows the known entry and buy price but animates pending exit and P/L in detailed summary', () => {
        render(<TradesTable records={[record()]} currency='USD' detailed />);
        const table = screen.getByRole('table');
        expect(within(table).getByText('2026-11-11 01:42:28 GMT')).toBeInTheDocument();
        expect(within(table).getByText('38613361799')).toBeInTheDocument();
        expect(within(table).getByText('510.91')).toBeInTheDocument();
        expect(within(table).getByText('0.50')).toBeInTheDocument();
        expect(within(table).getAllByTestId('deriv-transaction-shimmer')).toHaveLength(2);
    });

    it('uses the same two-line Deriv transaction format in compact view', () => {
        render(<TradesTable records={[record()]} currency='USD' />);
        const table = screen.getByRole('table');
        expect(within(table).getByText('Entry/Exit spot')).toBeInTheDocument();
        expect(within(table).getByText('Buy price and P/L')).toBeInTheDocument();
        expect(within(table).getByText('510.91')).toBeInTheDocument();
        expect(within(table).getByText('0.50 USD')).toBeInTheDocument();
        expect(within(table).getByTestId('entry-radio')).toBeInTheDocument();
        expect(within(table).getByTestId('exit-radio')).toBeInTheDocument();
        expect(within(table).getAllByTestId('deriv-transaction-shimmer')).toHaveLength(2);
    });

    it('animates all unknown fields during proposal and buying, with no fake contract reference', () => {
        for (const phase of ['quoting', 'buying']) {
            const { unmount } = render(
                <TradesTable records={[record({
                    status: phase, contractId: null, entrySpot: null, price: null,
                })]} currency='USD' detailed />
            );
            expect(screen.getAllByTestId('deriv-transaction-shimmer')).toHaveLength(5);
            expect(screen.queryByText('38613361799')).not.toBeInTheDocument();
            unmount();
        }
    });

    it('replaces animations with verified entry, exit and red P/L after a Deriv loss', () => {
        render(<TradesTable records={[record({
            status: 'lost', profit: -0.5, exitSpot: '510.91',
        })]} currency='USD' detailed />);
        const table = screen.getByRole('table');
        expect(within(table).getAllByText('510.91')).toHaveLength(2);
        expect(within(table).getByText('-0.50')).toHaveClass('bulk-reports__loss');
        expect(within(table).queryByTestId('deriv-transaction-shimmer')).not.toBeInTheDocument();
    });

    it('never makes a rejected or unconfirmed purchase look settled', () => {
        render(<TradesTable records={[record({
            status: 'unconfirmed', contractId: null, price: null,
            entrySpot: null, reason: 'No buy acknowledgement',
        })]} currency='USD' detailed />);
        expect(screen.getByText('Unconfirmed')).toBeInTheDocument();
        expect(screen.queryByTestId('deriv-transaction-shimmer')).not.toBeInTheDocument();
    });
    it('opens mobile activity collapsed, expands tabs, and collapses without resetting trades', () => {
        const reset=jest.fn(), toggle=jest.fn();
        render(<BulkReports records={[record({status:'won',profit:.4,exitSpot:'510.92'})]}
            journal={[{id:1,timestamp:Date.now(),message:'Verified settlement'}]} accountId='VRTC1'
            currency='USD' balance={100} isRunning={true} onReset={reset}
            reportsOpen={true} onReportsToggle={toggle} terminalLayout terminalMobile
            terminalSessionKey='session-1' terminalMobileSummary={{profit:.4,confirmed:1,settled:1,open:0,total:5,completed:1,running:true}} />);
        const panel=screen.getByRole('complementary',{name:'Bulk Trader Reports'});
        expect(panel).toHaveClass('bulk-reports__panel--terminal-mobile-collapsed');
        expect(screen.getByText('+0.40 USD')).toBeInTheDocument();
        expect(screen.queryByRole('button',{name:'Transactions'})).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button',{name:'Expand activity summary'}));
        expect(panel).toHaveClass('bulk-reports__panel--terminal-mobile-expanded');
        fireEvent.click(screen.getByRole('button',{name:'Transactions'}));
        expect(screen.getByRole('table')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button',{name:'Journal'}));
        expect(screen.getByText('Verified settlement')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button',{name:'Collapse activity summary'}));
        expect(panel).toHaveClass('bulk-reports__panel--terminal-mobile-collapsed');
        expect(reset).not.toHaveBeenCalled();
        expect(toggle).not.toHaveBeenCalled();
    });

});

describe('Standalone compact report summary',()=>{
    const setup=records=>render(<BulkReports records={records} journal={[]} currency='USD'
        accountId='VRTC7001' reportsOpen onReportsToggle={jest.fn()} onReset={jest.fn()}
        terminalLayout simpleLayout reportTitle='Trading reports' />);
    it('opens Summary first, without duplicate header controls, and counts verified results only',()=>{
        setup([record({localId:'win',contractId:'1',status:'won',profit:.4}),
            record({localId:'loss',contractId:'2',status:'lost',profit:-.5}),
            record({localId:'open',contractId:'3',status:'open',profit:null}),
            record({localId:'uncertain',contractId:null,status:'unconfirmed',price:null}),
            record({localId:'missing',contractId:'4',status:'won',profit:null})]);
        expect(screen.getByRole('button',{name:'Summary'})).toHaveAttribute('aria-current','page');
        expect(screen.queryByRole('button',{name:'Hide Bulk Trader reports'})).not.toBeInTheDocument();
        expect(screen.queryByText('Bulk Trader Reports')).not.toBeInTheDocument();
        const panel=screen.getByRole('region',{name:'Overall recorded results'});
        expect(within(panel).getByText('-0.10 USD')).toHaveClass('bulk-reports__loss');
        expect(within(panel).getByText('50.0%')).toBeInTheDocument();
        expect(within(panel).getByRole('alert')).toHaveTextContent('2 order(s) require verification');
        fireEvent.click(screen.getByRole('button',{name:'Transactions'}));
        expect(screen.getByRole('table')).toBeInTheDocument();
        expect(screen.queryByRole('region',{name:'Overall recorded results'})).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button',{name:'Journal'}));
        expect(screen.getByText('There are no messages to display.')).toBeInTheDocument();
    });
    it('shows a no-trades state without inventing win rate',()=>{
        setup([]);
        const panel=screen.getByRole('region',{name:'Overall recorded results'});
        expect(within(panel).getByText('0.00 USD',{selector:'strong'})).toBeInTheDocument();
        expect(within(panel).getByText('—')).toBeInTheDocument();
        expect(within(panel).getByText('No trades recorded yet.')).toBeInTheDocument();
    });
});

describe('Standalone mobile full-screen reports',()=>{
    const props={records:[record({status:'won',profit:.4,exitSpot:'510.94'})],journal:[{timestamp:Date.now(),message:'Verified settlement'}],currency:'USD',
        accountId:'VRTC7001',reportsOpen:true,onReportsToggle:jest.fn(),onReset:jest.fn(),terminalLayout:true,terminalMobile:true,simpleLayout:true,
        reportTitle:'Trading reports',isRunning:true,onStop:jest.fn(),stopLabel:'Stop · 1/5'};
    it('uses a body portal, starts at Summary, and keeps the live stop accessible from every tab',()=>{
        const {container}=render(<BulkReports {...props}/>);
        const modal=screen.getByRole('dialog',{name:'Trading activity'});
        expect(modal.parentElement).toBe(document.body);
        expect(container).not.toContainElement(modal);
        expect(modal).toHaveAttribute('aria-modal','true');
        expect(within(modal).getByRole('button',{name:'Summary'})).toHaveAttribute('aria-current','page');
        expect(within(modal).queryByRole('button',{name:'Expand activity summary'})).not.toBeInTheDocument();
        fireEvent.click(within(modal).getByRole('button',{name:'Transactions'}));
        fireEvent.click(within(modal).getByRole('button',{name:'View Detail'}));
        expect(within(modal).getByText('Reference')).toBeInTheDocument();
        fireEvent.click(within(modal).getByRole('button',{name:'Stop · 1/5'}));
        expect(props.onStop).toHaveBeenCalledTimes(1);
        fireEvent.click(within(modal).getByRole('button',{name:/Back to transactions/}));
        expect(within(modal).getByText('Entry/Exit spot')).toBeInTheDocument();
        fireEvent.click(within(modal).getByRole('button',{name:'Journal'}));
        expect(within(modal).getByText('Verified settlement')).toBeInTheDocument();
        fireEvent.click(within(modal).getByRole('button',{name:'Back to trading'}));
        expect(props.onReportsToggle).toHaveBeenCalledWith(false);
        expect(props.onReset).not.toHaveBeenCalled();
    });
    it('opens the requested mobile section directly and preserves it across live session updates',()=>{
        const {rerender}=render(<BulkReports {...props} mobileInitialSection={2} terminalSessionKey='first'/>);
        const modal=screen.getByRole('dialog',{name:'Trading activity'});
        expect(within(modal).getByRole('button',{name:'Journal'})).toHaveAttribute('aria-current','page');
        expect(within(modal).getByText('Verified settlement')).toBeInTheDocument();
        rerender(<BulkReports {...props} mobileInitialSection={2} terminalSessionKey='second'/>);
        expect(within(modal).getByRole('button',{name:'Journal'})).toHaveAttribute('aria-current','page');
        rerender(<BulkReports {...props} reportsOpen={false} mobileInitialSection={2}/>);
        rerender(<BulkReports {...props} mobileInitialSection={1}/>);
        expect(screen.getByRole('button',{name:'Transactions'})).toHaveAttribute('aria-current','page');
        expect(screen.getByRole('table')).toBeInTheDocument();
    });
    it('opts only the standalone themed mobile portal into the soft palette',()=>{
        const {rerender}=render(<BulkReports {...props} softTraderTheme/>);
        expect(screen.getByRole('dialog',{name:'Trading activity'})).toHaveClass('bulk-reports__fullscreen--soft-trader');
        rerender(<BulkReports {...props} softTraderTheme={false}/>);
        expect(screen.getByRole('dialog',{name:'Trading activity'})).not.toHaveClass('bulk-reports__fullscreen--soft-trader');
    });
    it('closes the full-screen report without leaving a stale detail window',()=>{
        const {rerender}=render(<BulkReports {...props}/>);
        fireEvent.click(screen.getByRole('button',{name:'Transactions'}));
        fireEvent.click(screen.getByRole('button',{name:'View Detail'}));
        rerender(<BulkReports {...props} reportsOpen={false}/>);
        expect(screen.queryByRole('dialog',{name:'Trading activity'})).not.toBeInTheDocument();
        expect(screen.queryByText('Transaction details')).not.toBeInTheDocument();
        rerender(<BulkReports {...props}/>);
        expect(screen.getByRole('button',{name:'Summary'})).toHaveAttribute('aria-current','page');
    });
});

 describe('Bulk desktop report selection',()=>{
    it('selects Summary for explicit desktop runs, not ordinary report updates',()=>{
        const props={records:[],journal:[],accountId:'VRTC7001',currency:'USD',reportsOpen:true,onReportsToggle:jest.fn(),onReset:jest.fn(),terminalLayout:true,simpleLayout:true,bulkClayReports:true,bulkClayPerformance:true,bulkRun:{id:null,status:'Idle'}};
        const {rerender}=render(<BulkReports {...props} desktopSummaryRequest={0}/>);
        fireEvent.click(screen.getByRole('button',{name:'Journal'}));
        rerender(<BulkReports {...props} desktopSummaryRequest={0} journal={[{timestamp:1,message:'live event'}]}/>);
        expect(screen.getByRole('button',{name:'Journal'})).toHaveAttribute('aria-current','page');
        rerender(<BulkReports {...props} desktopSummaryRequest={1}/>);
        expect(screen.getByRole('button',{name:'Summary'})).toHaveAttribute('aria-current','page');
        fireEvent.click(screen.getByRole('button',{name:'Transactions'}));
        rerender(<BulkReports {...props} desktopSummaryRequest={1} reportsOpen={false}/>);
        rerender(<BulkReports {...props} desktopSummaryRequest={1}/>);
        expect(screen.getByRole('button',{name:'Transactions'})).toHaveAttribute('aria-current','page');
        rerender(<BulkReports {...props} desktopSummaryRequest={2}/>);
        expect(screen.getByRole('button',{name:'Summary'})).toHaveAttribute('aria-current','page');
    });
});
