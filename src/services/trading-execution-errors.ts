export type TradingExecutionError = { id: number; source: string; message: string };
let items: TradingExecutionError[] = [];
let sequence = 0;
const listeners = new Set<() => void>();
const publish = () => listeners.forEach(listener => listener());
export const getTradingExecutionErrors = () => items;
export const subscribeTradingExecutionErrors = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};
export function notifyTradingExecutionError(source: string, error: unknown) {
    const message = (typeof error === 'string' ? error : error instanceof Error ? error.message : '')?.trim()
        || 'Trading could not continue. Check the selected account, connection and trade settings.';
    if (items.some(item => item.source === source && item.message === message)) return;
    items = [{ id: ++sequence, source, message }, ...items];
    publish();
}
export function dismissTradingExecutionError(id: number) {
    items = items.filter(item => item.id !== id);
    publish();
}
