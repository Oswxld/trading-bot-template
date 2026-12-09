/** SheedyTraders brand artwork, with accessible text alongside it. */
type TBrandLogoProps = {
    width?: number;
    height?: number;
    fill?: string;
    className?: string;
};

export const BrandLogo = ({
    width = 180,
    height = 36,
    className = '',
}: TBrandLogoProps) => (
    <span className={`apex-brand-logo ${className}`} style={{ width, height }} aria-label='SheedyTraders'>
        <img
            className='apex-brand-logo__mark'
            src='/sheedytraders-mark.webp'
            alt=''
            width={height}
            height={height}
            decoding='async'
        />
        <span className='apex-brand-logo__text'>SheedyTraders</span>
    </span>
);
