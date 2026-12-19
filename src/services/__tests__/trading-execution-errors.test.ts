import { dismissTradingExecutionError, getTradingExecutionErrors, notifyTradingExecutionError, subscribeTradingExecutionErrors } from '../trading-execution-errors';

beforeEach(() => getTradingExecutionErrors().forEach(item => dismissTradingExecutionError(item.id)));

test('errors persist, deduplicate and can be individually dismissed', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeTradingExecutionErrors(listener);
    notifyTradingExecutionError('Custom Trader', 'Disconnected');
    notifyTradingExecutionError('Custom Trader', 'Disconnected');
    notifyTradingExecutionError('Bulk Trader', new Error('Insufficient balance'));
    expect(getTradingExecutionErrors().map(item => item.message)).toEqual(['Insufficient balance', 'Disconnected']);
    expect(listener).toHaveBeenCalledTimes(2);
    dismissTradingExecutionError(getTradingExecutionErrors()[0].id);
    expect(getTradingExecutionErrors().map(item => item.message)).toEqual(['Disconnected']);
    unsubscribe();
});
