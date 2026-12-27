import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './triggertrades-landing.scss';

type Mode = 'home' | 'login' | 'register';
const illustration = {
    "dashboard": "/triggertrades-landing/dashboard.webp",
    "showcase": "/triggertrades-landing/showcase.webp",
    "step1": "/triggertrades-landing/step1.webp",
    "step2": "/triggertrades-landing/step2.webp",
    "step3": "/triggertrades-landing/step3.webp",
    "security": "/triggertrades-landing/security.webp",
    "cta": "/triggertrades-landing/cta.webp",
    "login": "/triggertrades-landing/login.webp",
    "registration": "/triggertrades-landing/registration.webp"
};
type ArtworkKind = keyof typeof illustration;
const artworkAlt: Record<ArtworkKind, string> = {
    dashboard: 'White clay bull beside a graphite trading terminal', showcase: 'Illustrative 3D trading workstation',
    step1: 'Porcelain verification card with a crimson tick', step2: 'Interlocking crimson and silver rings',
    step3: 'Graphite trading terminal', security: 'Black shield with a crimson padlock',
    cta: 'Crimson, silver and black sculpted candleholders', login: 'White bull and crimson candlesticks on black',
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
            <img src={illustration[kind]} alt={artworkAlt[kind]} width={kind === 'showcase' ? 1672 : 1448} height={kind === 'showcase' ? 941 : 1086} onError={() => setFailed(true)} decoding="async" loading={['dashboard','login','registration'].includes(kind) ? 'eager' : 'lazy'} />}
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
