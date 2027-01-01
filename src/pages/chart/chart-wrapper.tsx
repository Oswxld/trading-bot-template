import Chart from './chart';
import './chart.scss';

interface ChartWrapperProps {
    prefix?: string;
    show_digits_stats: boolean;
    market?: string;
    onMarketChange?: (symbol: string) => void;
}

const ChartWrapper = ({ prefix = 'chart', show_digits_stats, market, onMarketChange }: ChartWrapperProps) => (
    <Chart key={prefix} show_digits_stats={show_digits_stats} market={market} onMarketChange={onMarketChange} />
);

export default ChartWrapper;
