import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './triggertrades-landing.scss';

type Mode = 'home' | 'login' | 'register';
const illustration = {
    "dashboard": "https://lh3.googleusercontent.com/aida/ALJJyrBATYtRiHKm9zPGkVqBJU14JE_a6dHmTbpKo__VRnY7kJATEFDjFzTjMd62oaW4Eax7kHf-IAwug5vF0z8PoWGLWtP6l6WSVSeGtosWYeZAqHZWrJk2L0oTlz7Np47j5abRwajGdK-BMoIyjpmZ4l2absaVuJvAZo4REbK8GgCI4Ek-WgfNCcKiOLM2MRUflnQ5LTioVTvV1qNs7igxqQPn18BWy6GAGxg1MyFXmww8NYiyoaVdXrYGjwglQdUye7acal7RmGM",
    "showcase": "https://lh3.googleusercontent.com/aida/ALJJyrCAkx9-zrSEU3_N6KoWnueRs8RkiP0bS_DR0UWsTIUp_w2N93uT6mJFrNVMrEAWMXz9Ws9GQ4UT2rxvkmY2gi-7gVRmDca_Bl3-oyMNHpiw6TfnXVWQpP-QXhyt0QBNNhMlguhYTifzl9xRiw7PlbCFst55GAF-VQxCXzq38Mi6ZU9wdDflp7tnuyucE3k7K5YafqHb38ifPuPn-5ctWmAUJ1WYJI3kwYquTqiiuLh-EoUy470_ahA_FWnwJsn6bp6ky4ESY1y6rV1oqA",
    "step1": "https://lh3.googleusercontent.com/aida/ALJJyrACraZJgUkN-5EIqqmcDMGZo0gyyLPzfAPfTjYNwzRZ08jYkwYt6AcJv4jRgVHZJdoVc9Sf9-zHJONVzmMUrtumHw-JuVob3g2BXA-k9eLqlhI51hD2_Hecv5w6R54KGu7VvkG4QYQXbGQJcfA2cJy7T9AJAJpKbmSOLdo5OcfmhjTMdhZ2e21dsZk0xzIO8hh5cxovSNa9EOnTCZAabQa1r_0oRvXU6OJqx2vX-SFDMs8XFsQrkPUQNGGIs-KrkEawjBi4",
    "step2": "https://lh3.googleusercontent.com/aida/ALJJyrCHoRzO-PPV__P-bNlkCL71P16nwm_ckM2sVYR3mfPIptO1FWRHa5urIYb6LEPSUeJWi7RkSHnsBfJ3aHUSiIByyENQdigZ5V62_vLChNK9A4o1wxismtXLo_K_88dCWnFfx6HoCcyvmV7evbPGdhpA1649d-WIkry6tadJUUVqA5ZPiXZS3uXBQ8rnL9VWscnlARKMM9u-aIfOGds_BvqHgVipuOeqG_iz91jyhLJp5v3Mug31aRlc_mLSlhLvde6rkw",
    "step3": "https://lh3.googleusercontent.com/aida/ALJJyrAtJ4LAsLQRYEH56PM_EVkiiflcHNZvBAqsk2eZH5KCcVwo0CvAoCcYKadP9rhmqEtjujK08j9E3J_uFBra11hKpaNKdTAKDlE-ma94I2HUoJJ6zCR9HuQaDQyYD604dOG7FHSfFabYAtjwxPNLve-nJQnkbDs31RTuHfwlfAaFhTaiBif6UnohdNJ3EThZyPLjcS4AET3uIexB8x-gXdgT0saHrHTZU1HhoYuPjfZQsX37_eKU7dVG9JdJT3qTnTlOy6hBYgxcqAM0nQw",
    "security": "https://lh3.googleusercontent.com/aida/ALJJyrAai5arluoL0x2NLj-ZHi3_vDnwKIrXqN3z-Z5XWmWGrTaNV9x0HHugW0zDkNl4sMvjaAE1FIB3KHCBvs7Xbf56FzsoCfwuZ0fV7fwSYIctOZ8F31DoFO71j5tOrZNBCAy92qiS_AUjWG1yLZ5GrYVTL6bc2sLNJnH8QPs__Pr6Db0GqpVX-HFMiWI_xQv-pofDCkJlYmY1sktFt_7FMzr3dYJaNLKNip475YMyXPSqDb1772FzhB4TUPSNKtRJpXyL7LXZIXNt",
    "cta": "https://lh3.googleusercontent.com/aida/ALJJyrCE-Y0iLeIIt87Rbmu8MNV5drnfDNn1v2VuRg8p7R0iBxF3xTMmXhY7ZI5p0MnahUyZzYGUF7HupUpvRv1QrseAIxPsfXPUXG1P-gY7EC-vbHan1ZckKRfs7SlOWerDTwYwhiLwlGkTzyD0mtOf3moUZvZqbktXNmD0iB9RqZfwozNB3MTniRTxO23rLqpce0ThnlUckjwyLF1aKTjp3SUSF7NTePnHftmYvBtAmev5B_7mC2gsr12rcFwGmz0xTuGk3zd1qtKrTA",
    "login": "https://lh3.googleusercontent.com/aida/ALJJyrAJaRDJyraU9374fbOiTELPaBY9XAZkIzJhV8xFTATt3Fi00mkMCRlM8cMDshf3RluX2qq8F0dXUHSXalH1cn8wUGIxtdpcn-0eQ9wpPTOLlZ3RhAAaDByZANGJa-LvTLWM3MQYMITabvXFqUsqBv05aksNfppcRU4g1dqzWxIGR9aeR_tErowijOLdX90pG67Nf0pFf_SJxS2NQST3CfKA_oCME-W8RAJ4DcHWRLy6UpLRjUWiKo9gDGRaFic8FXup",
    "registration": "https://lh3.googleusercontent.com/aida/ALJJyrBiZFU9e0LFS6OAILB9yUC2IG5YoCN0o2RwfCCWxS25izLxCR9MmmJ5MkuVSgv9rrv09MiF5LQ8yV3-LhIhzhjfhhBvcBTZcMjCoZcqI7szX96erOYy5Vj-i50HC9Ys6dVSNIQ3UFnDeNckTx486uEx1lH3FTUk8egQhYC9dnQTqQjb7H-zHh4VJGJCNyoJP2sOfmajdz7CjqotAexaRuFvdaH5rHkB675MgmKpT9WFfFUphHmw2cP_zeSEcuSAH6bT0nc"
};
type ArtworkKind = keyof typeof illustration;
const artworkAlt: Record<ArtworkKind, string> = {
    dashboard: 'White clay bull beside a graphite trading terminal', showcase: 'Illustrative 3D trading workstation',
    step1: 'Identity card with a crimson verification tick', step2: 'Interlocking crimson and silver rings',
    step3: 'Graphite trading terminal', security: 'Black shield with a crimson padlock',
    cta: 'Crimson and silver clay candlesticks', login: 'White bull and crimson candlesticks on black',
    registration: 'Interlocking crimson and silver orbital rings',
};
const tools = [
    ['◎', 'Automated Trading', 'Run rule-driven strategies with configurable stop limits.'],
    ['▤', 'Bulk Trader', 'Manage multiple trading orders from one workspace.'],
    ['≋', 'Custom Trader', 'Tailor entry conditions and contract durations around your rules.'],
    ['▥', 'Market Analysis', 'Inspect live tick movements and digit statistics.'],
    ['↗', 'Manual Trading', 'Execute individual contracts with clear order controls.'],
    ['⇄', 'Copy Trading', 'Connect to authorized master strategies where enabled.'],
];
const steps: { kind: ArtworkKind; title: string; description: string }[] = [
    { kind: 'step1', title: 'Create Your Account', description: 'Open a Deriv account or sign in with your existing profile.' },
    { kind: 'step2', title: 'Connect Your Deriv Account', description: 'Authorize TriggerTrades through Deriv OAuth without sharing your password.' },
    { kind: 'step3', title: 'Start Exploring Trading Tools', description: 'Explore live feeds and configure your strategy parameters.' },
];
const policy = {
    'Terms and conditions': 'TriggerTrades provides independent software tools for Deriv accounts. Users are responsible for their strategy settings, stake sizes and trading decisions.',
    'Privacy policy': 'TriggerTrades uses Deriv OAuth to connect your account. We do not request your Deriv password. Review the permissions shown by Deriv before authorizing access.',
    'Trading risk disclosure': 'Trading financial derivatives carries significant risk and may result in loss of capital. Returns are not guaranteed. Illustrations are not live market data.',
};
type PolicyTitle = keyof typeof policy;
const nav = [['home','Home'], ['features','Features'], ['how-it-works','How It Works']];
function readMode(): Mode {
    const view = new URLSearchParams(window.location.search).get('view');
    return view === 'login' || view === 'register' ? view : 'home';
}
function Artwork({ kind }: { kind: ArtworkKind }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [kind]);
    return <div className={'tt-art tt-art--' + kind}>
        {failed ? <div className="tt-art-fallback" role="img" aria-label={artworkAlt[kind]}><span aria-hidden="true">{kind === 'step1' || kind === 'security' ? '✓' : kind === 'step2' || kind === 'registration' ? '⇄' : '▥'}</span></div> :
            <img src={illustration[kind]} alt={artworkAlt[kind]} onError={() => setFailed(true)} referrerPolicy="no-referrer" decoding="async" loading={['dashboard','login','registration'].includes(kind) ? 'eager' : 'lazy'} />}
    </div>;
}
export default function TriggerTradesLanding({ authError = false }: { authError?: boolean }) {
    const [mode, setMode] = useState<Mode>(() => authError ? 'login' : readMode());
    const [menu, setMenu] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(authError ? 'We could not complete your sign-in. Please try again.' : '');
    const [policyTitle, setPolicyTitle] = useState<PolicyTitle>('Trading risk disclosure');
    useEffect(() => {
        if (authError) { setMode('login'); setError('We could not complete your sign-in. Please try again.'); }
    }, [authError]);
    useEffect(() => {
        const onPop = () => { setMode(readMode()); setMenu(false); setError(''); };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);
    useEffect(() => { const previous = document.title; document.title = mode === 'home' ? 'TriggerTrades — Trade with Precision' : (mode === 'login' ? 'Log In' : 'Register') + ' — TriggerTrades'; return () => { document.title = previous; }; }, [mode]);
    function changeMode(next: Mode) {
        if (busy) return;
        const url = new URL(window.location.href);
        if (next === 'home') url.searchParams.delete('view'); else url.searchParams.set('view', next);
        window.history.pushState(window.history.state, '', url.toString());
        setMode(next); setMenu(false); setError('');
        document.getElementById('tt-page')?.scrollTo({top: 0, behavior: 'auto'});
    }
    function go(id: string) {
        setMenu(false);
        if (id === 'home') { changeMode('home'); return; }
        if (mode !== 'home') {
            changeMode('home');
            window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({behavior:'smooth'}));
        } else document.getElementById(id)?.scrollIntoView({behavior:'smooth'});
    }
    async function authorize() {
        if (busy) return;
        setBusy(true); setError('');
        try {
            const url = await generateOAuthURL(mode === 'register' ? 'registration' : undefined);
            if (!url) throw new Error('OAuth unavailable');
            window.location.replace(url);
        } catch {
            setError('Could not connect to Deriv. Please try again.'); setBusy(false);
        }
    }
    const button = (label: string, target: Mode, secondary = false) => <button type="button" className={'tt-btn ' + (secondary ? 'tt-btn--secondary' : 'tt-btn--primary')} onClick={() => changeMode(target)} disabled={busy}>{label}</button>;
    const brand = <><img src="/trigger-logo.webp" alt="" /><strong>TriggerTrades</strong></>;
    return <div className="tt-page" id="tt-page">
        <header className="tt-header"><div className="tt-header-inner">
            <button className="tt-brand" type="button" onClick={() => changeMode('home')}>{brand}</button>
            {mode === 'home' ? <>
                <nav className="tt-nav" aria-label="Main navigation">{nav.map(([id,label]) => <button key={id} onClick={() => go(id)}>{label}</button>)}</nav>
                <div className="tt-header-actions">{button('Login','login',true)}{button('Get Started','register')}<button className="tt-menu-toggle" type="button" aria-label="Toggle menu" aria-expanded={menu} onClick={() => setMenu(v => !v)}>{menu ? '×' : '☰'}</button></div>
            </> : button('← Homepage','home',true)}
        </div>{menu && mode === 'home' && <nav className="tt-mobile-nav" aria-label="Mobile navigation">{nav.map(([id,label]) => <button key={id} onClick={() => go(id)}>{label}</button>)}{button('Login','login',true)}{button('Get Started','register')}</nav>}</header>
        {mode === 'home' ? <>
            <main>
                <section id="home" className="tt-wrap tt-hero">
                    <div className="tt-hero-copy"><span className="tt-tag">Integrated with Deriv OAuth</span><h1>Trade with Precision.</h1><p className="tt-intro">Explore powerful trading tools, automated strategies and market analysis in one intuitive platform.</p><div className="tt-actions">{button('Get Started →','register')}{button('Log In','login',true)}</div></div>
                    <div className="tt-card tt-hero-art"><Artwork kind="dashboard" /></div>
                </section>
                <section id="features" className="tt-section tt-dark-band"><div className="tt-wrap"><div className="tt-heading"><h2>Precision Tools for Every Strategy.</h2><p>Trading workspaces with configurable controls and direct Deriv account integration.</p></div><div className="tt-grid">{tools.map(([icon,title,desc]) => <article className="tt-dark-card tt-tool" key={title}><span className="tt-icon" aria-hidden="true">{icon}</span><h3>{title}</h3><p>{desc}</p></article>)}</div></div></section>
                <section className="tt-wrap tt-section"><article className="tt-card tt-showcase"><div className="tt-showcase-head"><div><h2>Engineered Workstation Architecture.</h2><p>Analytical views, trading controls and strategy management in one platform.</p></div><small>Illustrative 3D workstation</small></div><Artwork kind="showcase" /></article></section>
                <section id="how-it-works" className="tt-wrap tt-section tt-steps"><div className="tt-heading"><h2>Three Disciplined Steps.</h2><p>Connect your Deriv account and configure your workspace.</p></div><div className="tt-grid">{steps.map(({kind,title,description},i) => <article className="tt-card tt-step" key={kind}><Artwork kind={kind}/><span className="tt-step-count">Step {i+1}</span><h3>{title}</h3><p>{description}</p></article>)}</div></section>
                <section className="tt-wrap tt-section"><article className="tt-card tt-security"><Artwork kind="security"/><div><h2>User-Controlled Access &amp; Settings.</h2><p>TriggerTrades connects through Deriv OAuth without requesting your Deriv password. Review the permissions on Deriv and configure your trading settings in your workspace.</p><div className="tt-security-details"><div><strong>No Password Collection</strong><p>Sign in directly on Deriv.</p></div><div><strong>Account Permissions</strong><p>Review access before authorizing.</p></div></div></div></article></section>
                <section className="tt-wrap tt-section tt-cta-wrap"><article className="tt-dark-card tt-cta"><div><h2>Your Next Move Starts Here.</h2><p>Connect your Deriv account and explore automation, market analysis and manual execution.</p>{button('Get Started →','register')}</div><Artwork kind="cta" /></article></section>
            </main>
            <footer className="tt-footer"><div className="tt-wrap"><div className="tt-footer-grid"><div><div className="tt-brand">{brand}</div><p>Independent third-party trading technology platform integrating with Deriv via OAuth.</p></div><nav aria-label="Footer links"><strong>Quick Links</strong>{nav.map(([id,label]) => <button key={id} onClick={() => go(id)}>{label}</button>)}<button onClick={() => changeMode('login')}>Login</button></nav><nav aria-label="Legal"><strong>Legal</strong>{(Object.keys(policy) as PolicyTitle[]).map(title => <button key={title} onClick={() => {setPolicyTitle(title); (document.getElementById('tt-policy') as HTMLDialogElement | null)?.showModal();}}>{title}</button>)}</nav></div><p className="tt-disclaimer"><strong>Trading risk disclosure:</strong> Trading financial derivatives involves significant risk of loss and returns are not guaranteed.</p><small>© {new Date().getFullYear()} TriggerTrades. All rights reserved.</small></div></footer>
        </> : <main className="tt-wrap tt-auth"><div className="tt-card tt-auth-art"><Artwork key={mode} kind={mode === 'login' ? 'login' : 'registration'}/></div><section className="tt-card tt-auth-card" aria-label="Deriv authentication">
            <span className="tt-tag">{mode === 'login' ? 'Deriv OAuth 2.0' : 'Get Started'}</span>
            <h1>{mode === 'login' ? 'Welcome Back' : 'Begin Your Trading Journey'}</h1>
            <p>{mode === 'login' ? 'Continue with your Deriv account to access your TriggerTrades tools.' : 'Create your Deriv account and connect via OAuth to access automated trading, Bulk Trader and market analysis.'}</p>
            {error && <p className="tt-error" role="alert">{error}</p>}
            <button type="button" className="tt-btn tt-btn--primary" disabled={busy} onClick={() => void authorize()}>{busy ? 'Connecting to Deriv…' : mode === 'login' ? 'Continue with Deriv' : 'Create a Deriv Account'}</button>
            {button(mode === 'login' ? 'Create an Account' : 'Already have an account? Log In', mode === 'login' ? 'register' : 'login', true)}
            <small>{mode === 'login' ? 'Authentication happens on Deriv’s official portal. TriggerTrades never requests your password.' : 'New accounts are created directly on Deriv and linked via OAuth authorization.'}</small>
            <small className="tt-risk-note">Trading financial derivatives involves risk. Returns are not guaranteed.</small>
        </section></main>}
        <dialog id="tt-policy" className="tt-card tt-policy" aria-labelledby="tt-policy-title"><h2 id="tt-policy-title">{policyTitle}</h2><p>{policy[policyTitle]}</p><form method="dialog"><button className="tt-btn tt-btn--primary" type="submit">Close</button></form></dialog>
    </div>;
}
