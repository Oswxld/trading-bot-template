/** Pitprinter brand artwork, with accessible text alongside it. */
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
    <span className={`apex-brand-logo ${className}`} style={{ width, height }} aria-label='Pitprinter'>
        <img
            className='apex-brand-logo__mark'
            src='/pitprinter-icon.webp'
            alt=''
            width={height}
            height={height}
            decoding='async'
        />
        <span className='apex-brand-logo__text'>Pitprinter</span>
    </span>
);
