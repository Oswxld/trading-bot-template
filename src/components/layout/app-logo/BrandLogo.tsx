/** Alphapips brand artwork, with accessible text alongside it. */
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
    <span className={`apex-brand-logo ${className}`} style={{ width, height }} aria-label='Alphapips'>
        <img
            className='apex-brand-logo__mark'
            src='/alphapips-brand.webp'
            alt=''
            width={height * 1.5}
            height={height}
            decoding='async'
        />
        <span className='apex-brand-logo__text'>Alphapips</span>
    </span>
);
