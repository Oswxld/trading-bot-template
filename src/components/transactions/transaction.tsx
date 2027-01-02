import { transactionFields } from '@/stores/bot-report-spots';
import React from 'react';
import classNames from 'classnames';
import { TransactionFieldLoader, TransactionIconLoader } from './transaction-loaders';
import Money from '@/components/shared_ui/money';
import { TContractInfo } from '@/components/summary/summary-card.types';
import { popover_zindex } from '@/constants/z-indexes';
import { getContractTypeName, observer as botObserver } from '@/external/bot-skeleton';
import { isDbotRTL } from '@/external/bot-skeleton/utils/workspace';
import { getSymbolDisplayNameSync } from '@/utils/symbol-display-name';
import { LegacyRadioOffIcon, LegacyRadioOnIcon } from '@deriv/quill-icons';
import { Localize, localize } from '@deriv-com/translations';
import { MarketIcon } from '../market/market-icon';
import Popover from '../shared_ui/popover';
import { TradeTypeIcon } from '../trade-type/trade-type-icon';

type TTransactionIconWithText = {
    icon: React.ReactElement;
    title: string;
    message?: React.ReactNode;
    className?: string;
};

type TPopoverItem = {
    icon?: React.ReactElement;
    title: string;
    children: React.ReactNode;
};

type TPopoverContent = {
    contract: TContractInfo;
};

type TTransaction = {
    contract?: (TContractInfo & { settlement_delayed?: boolean }) | null;
    onClickTransaction?: (transaction_id: null | number) => void;
    active_transaction_id?: number | null;
};

const TransactionIconWithText = ({ icon, title, message, className }: TTransactionIconWithText) => (
    <React.Fragment>
        <Popover
            className={classNames(className, 'transactions__icon')}
            alignment={isDbotRTL() ? 'right' : 'left'}
            message={title}
            zIndex={popover_zindex.TRANSACTION.toString()}
        >
            {icon}
        </Popover>
        {message}
    </React.Fragment>
);

const PopoverItem = ({ icon, title, children }: TPopoverItem) => (
    <div className='transactions__popover-item'>
        {icon && <div className='transaction__popover-icon'>{icon}</div>}
        <div className='transactions__popover-details'>
            <div className='transactions__popover-title'>{title}</div>
            {children}
        </div>
    </div>
);

const PopoverContent = ({ contract, fields }: TPopoverContent & { fields: ReturnType<typeof transactionFields> }) => (
    <div className='transactions__popover-content'>
        {contract.transaction_ids && (
            <PopoverItem title={<Localize i18n_default_text='Reference IDs' />}>
                {contract.transaction_ids.buy && (
                    <div className='transactions__popover-value'>
                        {`${contract.transaction_ids.buy} ${localize('(Buy)')}`}
                    </div>
                )}
                {contract.transaction_ids.sell && (
                    <div className='transactions__popover-value'>
                        {`${contract.transaction_ids.sell} ${localize('(Sell)')}`}
                    </div>
                )}
            </PopoverItem>
        )}
        {contract.tick_count && (
            <PopoverItem title={localize('Duration')}>
                <div className='transactions__popover-value'>{`${contract.tick_count} ${localize('ticks')}`}</div>
            </PopoverItem>
        )}
        {(contract.barrier && (
            <PopoverItem title={localize('Barrier')}>
                <div className='transactions__popover-value'>{contract.barrier}</div>
            </PopoverItem>
        )) ||
            (contract.high_barrier && contract.low_barrier && (
                <PopoverItem title={localize('Barriers')}>
                    <div className='transactions__popover-value'>{`${contract.high_barrier} ${localize(
                        '(High)'
                    )}`}</div>
                    <div className='transactions__popover-value'>{`${contract.low_barrier} ${localize('(Low)')}`}</div>
                </PopoverItem>
            ))}
        {fields.start && (
            <PopoverItem title={localize('Start time')}>
                <div className='transactions__popover-value'>{fields.start}</div>
            </PopoverItem>
        )}
        {fields.entry != null && (
            <PopoverItem title={localize('Entry spot')}>
                <div className='transactions__popover-value'>{fields.entry}</div>
                {fields.entryTime && <div className='transactions__popover-value'>{fields.entryTime}</div>}
            </PopoverItem>
        )}
        {fields.exit != null && (
            <PopoverItem title={localize('Exit spot')}>
                <div className='transactions__popover-value'>{fields.exit}</div>
                {fields.exitTime && <div className='transactions__popover-value'>{fields.exitTime}</div>}
            </PopoverItem>
        )}
    </div>
);

const Transaction = ({ contract, active_transaction_id, onClickTransaction }: TTransaction) => {
    const fields = transactionFields(contract ?? {});
    return (
        <Popover
            zIndex={popover_zindex.TRANSACTION.toString()}
            alignment={isDbotRTL() ? 'right' : 'left'}
            className='transactions__item-wrapper'
            is_open={!!(contract && active_transaction_id === contract?.transaction_ids?.buy)}
            message={contract && <PopoverContent contract={contract} fields={fields} />}
        >
            <div
                data-testid='dt_transactions_item'
                className='transactions__item'
                onClick={() => onClickTransaction && onClickTransaction(contract?.transaction_ids?.buy || null)}
            >
                <div className='transactions__cell transactions__trade-type'>
                    <div className='transactions__loader-container'>
                        {contract ? (
                            <TransactionIconWithText
                                icon={
                                    <MarketIcon
                                        type={(contract as any).underlying_symbol || (contract as any).underlying}
                                    />
                                }
                                title={
                                    contract.display_name ||
                                    getSymbolDisplayNameSync(
                                        (contract as any).underlying_symbol || (contract as any).underlying || ''
                                    )
                                }
                            />
                        ) : (
                            <TransactionIconLoader />
                        )}
                    </div>
                    <div className='transactions__loader-container'>
                        {contract ? (
                            <TransactionIconWithText
                                icon={<TradeTypeIcon type={contract.contract_type || ''} size='sm' />}
                                title={getContractTypeName(contract)}
                            />
                        ) : (
                            <TransactionIconLoader />
                        )}
                    </div>
                </div>
                <div className='transactions__cell transactions__entry-spot'>
                    <TransactionIconWithText
                        icon={<LegacyRadioOnIcon height={10} width={10} />}
                        title={localize('Entry spot')}
                        message={fields.entry ?? (contract?.is_completed ? '—' : <TransactionFieldLoader />)}
                    />
                </div>
                <div className='transactions__cell transactions__exit-spot'>
                    <TransactionIconWithText
                        icon={<LegacyRadioOffIcon height={10} width={10} />}
                        title={localize('Exit spot')}
                        message={fields.exit ?? (contract?.is_completed ? '—' : <TransactionFieldLoader />)}
                    />
                </div>
                <div className='transactions__cell transactions__stake'>
                    {contract ? (
                        <Money amount={contract.buy_price} currency={contract.currency} show_currency />
                    ) : (
                        <TransactionFieldLoader />
                    )}
                </div>
                <div className='transactions__cell transactions__profit'>
                    {contract?.is_completed ? (
                        <div
                            className={classNames({
                                'transactions__profit--win': contract?.profit && contract?.profit >= 0,
                                'transactions__profit--loss': contract?.profit && contract?.profit < 0,
                            })}
                        >
                            <Money amount={Math.abs(contract.profit ?? 0)} currency={contract.currency} show_currency />
                        </div>
                    ) : (
                        contract?.settlement_delayed ? (
                            <button
                                type='button'
                                className='transactions__retry'
                                onClick={event => {
                                    event.stopPropagation();
                                    botObserver.emit('bot.retry_status', contract.contract_id);
                                }}
                            >
                                <Localize i18n_default_text='Check status' />
                            </button>
                        ) : contract ? (
                            <span className='transactions__pending'><Localize i18n_default_text='Pending' /></span>
                        ) : <TransactionFieldLoader />
                    )}
                </div>
            </div>
        </Popover>
    );
};

export default Transaction;
