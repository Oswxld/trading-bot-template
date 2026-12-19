export type CommunityPlatform = 'telegram' | 'instagram' | 'whatsapp';
export type CommunityUrls = Partial<Record<CommunityPlatform, string | undefined>>;

export function validateCommunityUrl(platform: CommunityPlatform, value: string | undefined): string | null {
    const raw = value?.trim();
    if (!raw || raw.length > 1024 || /[\s\\]/.test(raw)) return null;
    try {
        const u = new URL(raw);
        if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return null;
        const path = u.pathname;
        const valid =
            platform === 'instagram'
                ? ['instagram.com', 'www.instagram.com'].includes(u.hostname) &&
                  /^\/[A-Za-z0-9._]+\/?$/.test(path) &&
                  !/^\/(p|reel|reels|stories|explore|accounts|direct)\/?$/i.test(path)
                : platform === 'telegram'
                  ? ['t.me', 'telegram.me'].includes(u.hostname) &&
                    /^\/(?:[A-Za-z0-9_]+|\+[A-Za-z0-9_-]+|joinchat\/[A-Za-z0-9_-]+)\/?$/.test(path) &&
                    !/^\/(share|proxy|socks|login)\/?$/i.test(path)
                  : ['whatsapp.com', 'www.whatsapp.com'].includes(u.hostname) &&
                    /^\/channel\/[A-Za-z0-9_-]+\/?$/.test(path);
        if (!valid) return null;
        u.search = '';
        return u.href;
    } catch {
        return null;
    }
}

const platforms = [
    { id: 'telegram', title: 'Telegram Community', description: 'Join our community for trading discussions, insights and announcements.', action: 'Join Telegram' },
    { id: 'instagram', title: 'Instagram', description: 'Explore our latest content, trading education and community highlights.', action: 'Follow on Instagram' },
    { id: 'whatsapp', title: 'WhatsApp Channel', description: 'Get important announcements and community updates directly on WhatsApp.', action: 'Join WhatsApp Channel' },
] as const;

export function getCommunityChannels(values: CommunityUrls) {
    return platforms.flatMap(platform => {
        const href = validateCommunityUrl(platform.id, values[platform.id]);
        return href ? [{ ...platform, href }] : [];
    });
}

export const communityChannels = getCommunityChannels({
    telegram: process.env.PUBLIC_COMMUNITY_TELEGRAM_URL,
    instagram: process.env.PUBLIC_COMMUNITY_INSTAGRAM_URL,
    whatsapp: process.env.PUBLIC_COMMUNITY_WHATSAPP_CHANNEL_URL,
});
export const hasCommunityChannels = communityChannels.length > 0;
