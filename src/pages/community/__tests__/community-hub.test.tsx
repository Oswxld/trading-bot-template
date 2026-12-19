import { render, screen } from '@testing-library/react';
import CommunityHub from '../community-hub';
import { getCommunityChannels, validateCommunityUrl } from '../community-config';

describe('Community Hub deployment configuration', () => {
    it('returns no channels for blank or invalid values', () => {
        expect(getCommunityChannels({ telegram: '', instagram: 'https://evil.test/profile' })).toEqual([]);
    });
    it('accepts profile and channel URLs and removes tracking queries', () => {
        const channels = getCommunityChannels({
            telegram: 'https://t.me/+Invite_123',
            instagram: 'https://www.instagram.com/example/?igsh=abc',
            whatsapp: 'https://whatsapp.com/channel/Example123',
        });
        expect(channels.map(c => c.href)).toEqual(['https://t.me/+Invite_123','https://www.instagram.com/example/','https://whatsapp.com/channel/Example123']);
    });
    it('rejects insecure and wrong-platform links', () => {
        for (const value of ['javascript:alert(1)','http://instagram.com/example','https://instagram.com.evil.test/example','https://evil.test@instagram.com/example','https://instagram.com/reel/123'])
            expect(validateCommunityUrl('instagram', value)).toBeNull();
        expect(validateCommunityUrl('whatsapp', 'https://wa.me/254700000000')).toBeNull();
    });
    it('renders only configured cards with secure external anchors', () => {
        render(<CommunityHub channels={getCommunityChannels({ telegram: 'https://t.me/example' })} />);
        expect(screen.getByRole('heading', { name: 'Connect with our community' })).toBeInTheDocument();
        const link = screen.getByRole('link', { name: 'Join Telegram' });
        expect(link).toHaveAttribute('href','https://t.me/example');
        expect(link).toHaveAttribute('target','_blank');
        expect(link).toHaveAttribute('rel','noopener noreferrer');
        expect(screen.queryByRole('link', { name: 'Follow on Instagram' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Join WhatsApp Channel' })).not.toBeInTheDocument();
    });
    it('shows an empty state without configured links', () => {
        render(<CommunityHub channels={[]} />);
        expect(screen.getByText('No community links are available for this website yet.')).toBeInTheDocument();
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
});
