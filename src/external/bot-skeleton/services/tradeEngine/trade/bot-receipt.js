// Only the Bot Builder buy acknowledgement can introduce a live report row.
// An account-wide open-contract feed may include orders from other tools.
const validId = id => /^[1-9]\d*$/.test(String(id)) && Number.isSafeInteger(Number(id));
const money = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
    Number.isFinite(Number(value));

export function botReceipt(buy, account, options, type) {
    if (!account?.loginid || !validId(buy?.contract_id) || !validId(buy.transaction_id) ||
        !money(buy.buy_price) || Number(buy.buy_price) <= 0) return null;
    return {
        accountID: account.loginid,
        contract_id: Number(buy.contract_id),
        transaction_ids: { buy: Number(buy.transaction_id) },
        buy_price: Number(buy.buy_price),
        currency: account.currency || options?.currency,
        date_start: buy.start_time ?? buy.purchase_time,
        underlying_symbol: options?.symbol,
        contract_type: type,
        ...(typeof buy.shortcode === 'string' && buy.shortcode.trim() ? { shortcode: buy.shortcode } : {}),
        status: 'open',
        is_sold: 0,
    };
}

export function matchBotContract(receipt, contract) {
    if (!receipt || !money(receipt.buy_price) || Number(receipt.buy_price) <= 0 ||
        !validId(receipt.contract_id) || !validId(receipt.transaction_ids?.buy) ||
        String(contract?.contract_id) !== String(receipt.contract_id)) return null;
    const buy = receipt.transaction_ids.buy;
    if (contract.transaction_ids?.buy != null && String(contract.transaction_ids.buy) !== String(buy)) return null;
    if ([contract.loginid, contract.account_id, contract.accountID].some(id =>
        id != null && String(id) !== receipt.accountID)) return null;
    const symbol = contract.underlying_symbol || contract.underlying;
    if ((contract.currency && receipt.currency && contract.currency !== receipt.currency) ||
        (contract.contract_type && receipt.contract_type && contract.contract_type !== receipt.contract_type) ||
        (symbol && receipt.underlying_symbol && symbol !== receipt.underlying_symbol) ||
        (contract.buy_price != null && Number(contract.buy_price) !== Number(receipt.buy_price))) return null;

    const sold = [1, '1', true].includes(contract.is_sold);
    if (!sold && ![0, '0', false].includes(contract.is_sold)) return null;
    if (sold && (contract.status === 'open' || !money(contract.sell_price) || !money(contract.profit) ||
        !validId(contract.transaction_ids?.buy) || !validId(contract.transaction_ids?.sell) ||
        Math.abs(Number(contract.sell_price) - Number(receipt.buy_price) - Number(contract.profit)) > 1e-6)) return null;

    const result = {
        ...contract,
        contract_id: Number(receipt.contract_id),
        transaction_ids: { ...contract.transaction_ids, buy: Number(buy) },
        currency: receipt.currency || contract.currency,
        contract_type: receipt.contract_type || contract.contract_type,
        underlying_symbol: receipt.underlying_symbol || symbol,
        buy_price: Number(receipt.buy_price),
        is_sold: sold ? 1 : 0,
    };
    if (sold) {
        result.sell_price = Number(contract.sell_price);
        result.profit = Number(contract.profit);
    }
    return result;
}
