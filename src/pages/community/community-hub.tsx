import { BrandLogo } from '@/components/layout/app-logo/BrandLogo';
import { communityChannels, getCommunityChannels, type CommunityPlatform } from './community-config';
import './community-hub.scss';

function PlatformIcon({ platform }: { platform: CommunityPlatform }) {
    if (platform === 'telegram') return (
        <svg viewBox='0 0 24 24' fill='currentColor' aria-hidden='true'><path d='M21.93 3.47a1.1 1.1 0 0 0-1.14-.17L2.68 10.67a1.1 1.1 0 0 0 .08 2.07l4.46 1.49 1.72 5.41a1.05 1.05 0 0 0 1.73.44l2.54-2.41 4.46 3.29a1.1 1.1 0 0 0 1.72-.67l2.9-15.65a1.1 1.1 0 0 0-.36-1.17ZM9.74 14.37l-.38 3.63-1.22-3.85 9.8-6.48-8.2 6.7Z'/></svg>
    );
    if (platform === 'instagram') return (
        <svg viewBox='0 0 24 24' fill='none' aria-hidden='true'><rect x='2.5' y='2.5' width='19' height='19' rx='5.5' stroke='currentColor' strokeWidth='2.2'/><circle cx='12' cy='12' r='4.2' stroke='currentColor' strokeWidth='2.2'/><circle cx='17.2' cy='6.8' r='1.3' fill='currentColor'/></svg>
    );
    return <svg viewBox='0 0 24 24' fill='currentColor' aria-hidden='true'><path d='M12.04 2a9.94 9.94 0 0 0-8.57 14.96L2.2 21.8l4.98-1.24A9.95 9.95 0 1 0 12.04 2Zm5.8 14.08c-.24.68-1.41 1.3-1.95 1.38-.52.08-1.18.11-1.9-.12-.44-.14-1-.33-1.72-.64-3.03-1.3-5-4.34-5.15-4.54-.15-.2-1.23-1.64-1.23-3.13 0-1.49.78-2.22 1.06-2.52.28-.3.61-.38.81-.38h.58c.19 0 .44-.07.69.53.25.6.86 2.09.94 2.24.08.15.13.33.03.53-.1.2-.15.33-.3.5-.15.18-.32.4-.45.54-.15.15-.31.32-.13.62.18.3.79 1.3 1.7 2.11 1.17 1.04 2.16 1.37 2.46 1.52.3.15.48.13.66-.08.18-.2.76-.88.96-1.19.2-.3.4-.25.68-.15.28.1 1.77.83 2.07.98.3.15.5.23.58.36.08.13.08.76-.16 1.44Z'/></svg>;
}

export default function CommunityHub({ channels = communityChannels }: { channels?: ReturnType<typeof getCommunityChannels> }) {
    return (
        <section className='community-hub' aria-label='Community Hub'>
            <div className='community-hub__inner'>
                <section className='community-hub__welcome' aria-label='Community welcome'>
                    <div className='community-hub__brand'><BrandLogo width={104} height={28}/></div>
                    <div className='community-hub__intro'>
                        <h1>Connect with our community</h1>
                        <p>{channels.length ? 'Stay connected, discover new insights and never miss an update.' : 'No community links are available for this website yet.'}</p>
                    </div>
                    <svg className='community-hub__illustration' viewBox='0 0 168 72' fill='none' aria-hidden='true'>
                        <path d='M24 38C46 20 82 20 104 38C122 52 142 50 152 38' stroke='currentColor' strokeWidth='2' strokeDasharray='4 4' strokeLinecap='round'/>
                        <rect x='8' y='10' width='52' height='36' rx='14' fill='var(--community-mint)'/>
                        <g fill='#059669'><circle cx='24' cy='28' r='3'/><circle cx='34' cy='28' r='3'/><circle cx='44' cy='28' r='3'/></g>
                        <rect x='74' y='24' width='46' height='34' rx='12' fill='var(--community-lavender)'/>
                        <path d='M86 38H108M86 45H100' stroke='#8b5cf6' strokeWidth='2.5' strokeLinecap='round'/>
                        <circle cx='144' cy='26' r='16' fill='var(--community-peach)'/><circle cx='144' cy='26' r='6' fill='#d97706'/>
                    </svg>
                </section>
                {channels.length > 0 && (
                    <section className='community-hub__grid' aria-label='Official community channels'>
                        {channels.map(channel => (
                            <article key={channel.id} className={'community-hub__card community-hub__card--' + channel.id}>
                                <div className='community-hub__card-body'>
                                    <span className='community-hub__icon'><PlatformIcon platform={channel.id}/></span>
                                    <div className='community-hub__copy'><h2>{channel.title}</h2><p>{channel.description}</p></div>
                                </div>
                                <a className='community-hub__action' href={channel.href} target='_blank' rel='noopener noreferrer'>
                                    <span>{channel.action}</span>
                                    <svg width='19' height='19' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'><path d='M7 17 17 7M7 7h10v10'/></svg>
                                </a>
                            </article>
                        ))}
                    </section>
                )}
            </div>
        </section>
    );
}
