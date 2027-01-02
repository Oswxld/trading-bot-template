import { ProposalOpenContract } from '@deriv/api-types';

type TDateType = string | number | undefined;

export type TContractInfo = Omit<
    ProposalOpenContract,
    'date_start' | 'entry_tick' | 'entry_tick_time' | 'exit_tick' | 'exit_tick_time' |
    'entry_spot' | 'entry_spot_time' | 'exit_spot' | 'exit_spot_time'
> & {
    accountID?: number | string;
    is_completed?: boolean;
    run_id?: string;
    date_start?: TDateType;
    entry_spot?: string | number;
    entry_spot_time?: number;
    exit_spot?: string | number;
    exit_spot_time?: number;
    entry_tick?: TDateType;
    entry_tick_time?: TDateType;
    exit_tick?: TDateType;
    exit_tick_time?: TDateType;
    underlying_symbol?: string;
};

export interface TSummaryCardProps {
    contract_info?: ProposalOpenContract | null;
    is_contract_loading: boolean;
    is_bot_running?: boolean;
}
