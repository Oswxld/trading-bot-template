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
        ...(validId(options?.duration) && ['t', 's', 'm', 'h', 'd'].includes(options.duration_unit)
            ? { report_duration: Number(options.duration), report_unit: options.duration_unit } : {}),
        date_start: buy.start_time ?? buy.purchase_time,
        ...(validId(buy.purchase_time) ? { purchase_time: Number(buy.purchase_time) } : {}),
        underlying_symbol: options?.symbol,
        contract_type: type,
        ...(typeof buy.shortcode === 'string' && buy.shortcode.trim() ? { shortcode: buy.shortcode } : {}),
        status: 'open',
        is_sold: 0,
    };
}

function matchesReceipt(receipt, contract) {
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

    return true;
}

export function matchBotContract(receipt, contract) {
    if (!matchesReceipt(receipt, contract)) return null;
    const buy = receipt.transaction_ids.buy;
    const symbol = contract.underlying_symbol || contract.underlying;
    const sold = [1, '1', true].includes(contract.is_sold);
    if (!sold && ![0, '0', false].includes(contract.is_sold)) return null;
    if (sold) {
        const sale = contract.transaction_ids?.sell;
        if (contract.status === 'open' || !money(contract.sell_price) || Number(contract.sell_price) < 0 ||
            !money(contract.profit) || !validId(contract.transaction_ids?.buy) ||
            Math.abs(Number(contract.sell_price) - Number(receipt.buy_price) - Number(contract.profit)) > 1e-6 ||
            (contract.status === 'won' && Number(contract.profit) < 0) ||
            (contract.status === 'lost' && Number(contract.profit) > 0)) return null;
        // A terminal reply can omit the sale reference. Require the original
        // buy ID, explicit matching stake and final result. Never invent an ID.
        if (sale == null) {
            if (!money(contract.buy_price) || !['won', 'lost', 'sold'].includes(contract.status)) return null;
        } else if (!validId(sale) || String(sale) === String(buy)) return null;
    }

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

// Only call for a closed-trade row returned by this account's profit_table.
// Its transaction_id is the purchase reference. Payout is the quoted return,
// while sell_price is what the account actually received (including zero).
export function matchClosedBotTrade(receipt, row) {
    if (!receipt || !row || String(row.transaction_id) !== String(receipt.transaction_ids?.buy) ||
        !validId(row.sell_time) || !money(row.buy_price) || !money(row.sell_price) ||
        (row.is_sold != null && ![1, '1', true].includes(row.is_sold)) ||
        (row.purchase_time != null && (!validId(row.purchase_time) || Number(row.purchase_time) > Number(row.sell_time))) ||
        (receipt.purchase_time && Number(row.sell_time) < Number(receipt.purchase_time)) ||
        (row.transaction_ids?.buy != null && String(row.transaction_ids.buy) !== String(row.transaction_id))) return null;
    const profit = Number((Number(row.sell_price) - Number(row.buy_price)).toFixed(8));
    if (row.profit != null && (!money(row.profit) || Math.abs(Number(row.profit) - profit) > 1e-6)) return null;
    const status = row.status ?? (profit > 0 ? 'won' : profit < 0 ? 'lost' : 'sold');
    if (!['won', 'lost', 'sold'].includes(status)) return null;
    return matchBotContract(receipt, {
        contract_id: row.contract_id, transaction_ids: { buy: row.transaction_id },
        accountID: row.accountID ?? receipt.accountID, loginid: row.loginid, account_id: row.account_id,
        currency: row.currency, underlying_symbol: row.underlying_symbol ?? row.underlying,
        contract_type: row.contract_type, buy_price: row.buy_price, sell_price: row.sell_price,
        sell_time: Number(row.sell_time), profit, status, is_sold: 1,
    });
}

// Only for a report already settled on its authenticated socket. Price-only
// updates can omit financial fields, but any provided terms must agree.
export function matchesSettledReport(report, frame) {
    if (!report?.is_completed || ![true, 1, '1'].includes(frame?.is_sold) ||
        !validId(frame.transaction_ids?.buy) || frame.status === 'open') return false;
    if (frame.transaction_ids.sell != null && (!validId(frame.transaction_ids.sell) ||
        (report.transaction_ids?.sell != null && String(frame.transaction_ids.sell) !== String(report.transaction_ids.sell)))) return false;
    for (const field of ['buy_price', 'sell_price', 'profit']) {
        if (frame[field] != null && (!money(frame[field]) || !money(report[field]) ||
            Math.abs(Number(frame[field]) - Number(report[field])) > 1e-6)) return false;
    }
    if (frame.status && report.status && frame.status !== report.status &&
        frame.status !== 'sold' && report.status !== 'sold') return false;
    // Reuse the same identity checks without requiring a second full settlement.
    return !!matchesReceipt(report, frame);
}
