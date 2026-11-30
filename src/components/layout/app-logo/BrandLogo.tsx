/** Nickprotraders brand artwork, with accessible text alongside it. */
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
    <span className={`apex-brand-logo ${className}`} style={{ width, height }} aria-label='Nickprotraders'>
        <img
            className='apex-brand-logo__mark'
            src='/nickprotraders-logo.webp'
            alt=''
            width={height * 1.5}
            height={height}
            decoding='async'
        />
        <span className='apex-brand-logo__text'>Nickprotraders</span>
    </span>
);
