/** DrawdownTrades brand artwork. */
type TBrandLogoProps = {
    width?: number;
    height?: number;
    fill?: string;
    className?: string;
};

export const BrandLogo = ({
    width = 210,
    height = 36,
    className = '',
}: TBrandLogoProps) => (
    <span className={`apex-brand-logo ${className}`} style={{ width, height }} aria-label='DrawdownTrades'>
        <img
            src='/drawdowntrades-logo.webp'
            alt='DrawdownTrades'
            width={height * 3}
            height={height}
            style={{ width: Math.min(width, height * 3), height, objectFit: 'contain' }}
            decoding='async'
        />
    </span>
);
