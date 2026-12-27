import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './pipprinter-landing.scss';

type Mode = 'home' | 'login' | 'register';
const illustration = {
    "dashboard": "/pipprinter-landing/dashboard.webp",
    "showcase": "/pipprinter-landing/showcase.webp",
    "step1": "/pipprinter-landing/step1.webp",
    "step2": "/pipprinter-landing/step2.webp",
    "step3": "/pipprinter-landing/step3.webp",
    "security": "/pipprinter-landing/security.webp",
    "cta": "/pipprinter-landing/cta.webp",
    "login": "/pipprinter-landing/login.webp",
    "registration": "/pipprinter-landing/registration.webp"
};
type ArtworkKind = keyof typeof illustration;
const artworkAlt: Record<ArtworkKind, string> = {
    dashboard: 'Emerald-green clay bull beside a graphite trading terminal', showcase: 'Illustrative 3D trading workstation',
    step1: 'Porcelain verification card with a green checkmark', step2: 'Interlocking emerald-green and silver rings',
    step3: 'Graphite trading terminal', security: 'Graphite shield with an emerald-green padlock',
    cta: 'Green, red and silver clay trading candlesticks', login: 'Emerald-green bull beside a graphite terminal and metallic shield',
    registration: 'Emerald-green and silver orbital rings around a trading analytics device',
};
const tools = [
    ['◎', 'Automated Trading', 'Configure rule-based bots with clear entry conditions and configurable risk limits.'],
    ['▤', 'Bulk Trader', 'Prepare and dispatch multiple structured contracts from one panel.'],
    ['≋', 'Custom Trader', 'Tailor contract parameters, stake sizing and trigger logic.'],
    ['▥', 'Market Analysis', 'Read live price action, digit distributions and candlestick momentum.'],
    ['↗', 'Manual Trading', 'Execute individual contracts with clear order controls.'],
    ['⇄', 'Copy Trading', 'Connect to authorized master strategies where enabled.'],
];
const steps: { kind: ArtworkKind; title: string; description: string }[] = [
    { kind: 'step1', title: 'Create Your Account', description: 'Open a Deriv account or sign in with your existing profile.' },
    { kind: 'step2', title: 'Connect Your Deriv Account', description: 'Authorize Pipprinter through Deriv OAuth without sharing your password.' },
    { kind: 'step3', title: 'Explore Trading Tools', description: 'Explore live feeds and configure your strategy parameters.' },
];
const policy = {
    'Terms and conditions': 'Pipprinter provides independent software tools for Deriv accounts. Users are responsible for their strategy settings, stake sizes and trading decisions.',
    'Privacy policy': 'Pipprinter uses Deriv OAuth to connect your account. We do not request your Deriv password. Review the permissions shown by Deriv before authorizing access.',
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
    return <div className={'pp-art pp-art--' + kind}>
        {failed ? <div className="pp-art-fallback" role="img" aria-label={artworkAlt[kind]}><span aria-hidden="true">{kind === 'step1' || kind === 'security' ? '✓' : kind === 'step2' || kind === 'registration' ? '⇄' : '▥'}</span></div> :
            <img src={illustration[kind]} alt={artworkAlt[kind]} onError={() => setFailed(true)} decoding="async" loading={['dashboard','login','registration'].includes(kind) ? 'eager' : 'lazy'} />}
    </div>;
}
export default function PipprinterLanding({ authError = false }: { authError?: boolean }) {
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
    useEffect(() => { const previous = document.title; document.title = mode === 'home' ? 'Pipprinter — Built for Your Next Trade' : (mode === 'login' ? 'Log In' : 'Register') + ' — Pipprinter'; return () => { document.title = previous; }; }, [mode]);
    function changeMode(next: Mode) {
        if (busy) return;
        const url = new URL(window.location.href);
        if (next === 'home') url.searchParams.delete('view'); else url.searchParams.set('view', next);
        window.history.pushState(window.history.state, '', url.toString());
        setMode(next); setMenu(false); setError('');
        document.getElementById('pp-page')?.scrollTo({top: 0, behavior: 'auto'});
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
    const button = (label: string, target: Mode, secondary = false) => <button type="button" className={'pp-btn ' + (secondary ? 'pp-btn--secondary' : 'pp-btn--primary')} onClick={() => changeMode(target)} disabled={busy}>{label}</button>;
    const brand = <><img src="/pipprinter-mark.jpg" alt="" /><strong>Pipprinter</strong></>;
    return <div className="pp-page" id="pp-page">
        <header className="pp-header"><div className="pp-header-inner">
            <button className="pp-brand" type="button" onClick={() => changeMode('home')}>{brand}</button>
            {mode === 'home' ? <>
                <nav className="pp-nav" aria-label="Main navigation">{nav.map(([id,label]) => <button key={id} onClick={() => go(id)}>{label}</button>)}</nav>
                <div className="pp-header-actions">{button('Login','login',true)}{button('Get Started','register')}<button className="pp-menu-toggle" type="button" aria-label="Toggle menu" aria-expanded={menu} onClick={() => setMenu(v => !v)}>{menu ? '×' : '☰'}</button></div>
            </> : button('← Homepage','home',true)}
        </div>{menu && mode === 'home' && <nav className="pp-mobile-nav" aria-label="Mobile navigation">{nav.map(([id,label]) => <button key={id} onClick={() => go(id)}>{label}</button>)}{button('Login','login',true)}{button('Get Started','register')}</nav>}</header>
        {mode === 'home' ? <>
            <main>
                <section id="home" className="pp-wrap pp-hero">
                    <div className="pp-hero-copy"><span className="pp-tag">Integrated with Deriv OAuth</span><h1>Built for Your Next Trade.</h1><p className="pp-intro">Discover automated strategies, market analysis and flexible trading tools in one connected workspace.</p><div className="pp-actions">{button('Get Started →','register')}{button('Log In','login',true)}</div></div>
                    <div className="pp-card pp-hero-art"><Artwork kind="dashboard" /></div>
                </section>
                <section id="features" className="pp-section pp-dark-band"><div className="pp-wrap"><div className="pp-heading"><h2>Precision Tools for Every Style</h2><p>Structured execution, live market telemetry, and flexible controls built around your Deriv account.</p></div><div className="pp-grid">{tools.map(([icon,title,desc]) => <article className="pp-dark-card pp-tool" key={title}><span className="pp-icon" aria-hidden="true">{icon}</span><h3>{title}</h3><p>{desc}</p></article>)}</div></div></section>
                <section className="pp-wrap pp-section"><article className="pp-card pp-showcase"><div className="pp-showcase-head"><div><h2>One Workspace. More Possibilities.</h2><p>Switch between live market charts, automated runners, and manual execution in one workspace.</p></div><small>Illustrative 3D workstation</small></div><Artwork kind="showcase" /></article></section>
                <section id="how-it-works" className="pp-wrap pp-section pp-steps"><div className="pp-heading"><h2>Three Steps to Your Workspace</h2><p>Connect your Deriv account and configure your workspace.</p></div><div className="pp-grid">{steps.map(({kind,title,description},i) => <article className="pp-card pp-step" key={kind}><Artwork kind={kind}/><span className="pp-step-count">Step {i+1}</span><h3>{title}</h3><p>{description}</p></article>)}</div></section>
                <section className="pp-wrap pp-section"><article className="pp-card pp-security"><Artwork kind="security"/><div><h2>Your Account. Your Control.</h2><p>Pipprinter connects through Deriv OAuth without requesting your Deriv password. Review the permissions on Deriv and configure your trading settings in your workspace.</p><div className="pp-security-details"><div><strong>No Password Collection</strong><p>Sign in directly on Deriv.</p></div><div><strong>Account Permissions</strong><p>Review access before authorizing.</p></div></div></div></article></section>
                <section className="pp-wrap pp-section pp-cta-wrap"><article className="pp-dark-card pp-cta"><div><h2>Make Your Next Move.</h2><p>Connect your Deriv account and explore a more structured trading workspace.</p>{button('Get Started →','register')}</div><Artwork kind="cta" /></article></section>
            </main>
            <footer className="pp-footer"><div className="pp-wrap"><div className="pp-footer-grid"><div><div className="pp-brand">{brand}</div><p>Independent third-party trading technology platform integrating with Deriv via OAuth.</p></div><nav aria-label="Footer links"><strong>Quick Links</strong>{nav.map(([id,label]) => <button key={id} onClick={() => go(id)}>{label}</button>)}<button onClick={() => changeMode('login')}>Login</button></nav><nav aria-label="Legal"><strong>Legal</strong>{(Object.keys(policy) as PolicyTitle[]).map(title => <button key={title} onClick={() => {setPolicyTitle(title); (document.getElementById('pp-policy') as HTMLDialogElement | null)?.showModal();}}>{title}</button>)}</nav></div><p className="pp-disclaimer"><strong>Trading risk disclosure:</strong> Trading financial derivatives involves significant risk of loss and returns are not guaranteed.</p><small>© {new Date().getFullYear()} Pipprinter. All rights reserved.</small></div></footer>
        </> : <main className="pp-wrap pp-auth"><div className="pp-card pp-auth-art"><div className="pp-auth-art-heading"><div className="pp-brand">{brand}</div><span className="pp-auth-art-tag">{mode === 'login' ? 'Deriv OAuth' : 'Official Flow'}</span></div><Artwork key={mode} kind={mode === 'login' ? 'login' : 'registration'}/><p className="pp-auth-art-note">{mode === 'login' ? 'Authorize on Deriv to access your trading workspace.' : 'Create your Deriv profile through the official onboarding flow, then connect to Pipprinter.'}</p></div><section className="pp-card pp-auth-card" aria-label="Deriv authentication">
            <span className="pp-tag">{mode === 'login' ? 'Deriv OAuth 2.0' : 'Get Started'}</span>
            <h1>{mode === 'login' ? 'Welcome Back.' : 'Start Your Trading Journey.'}</h1>
            <p>{mode === 'login' ? 'Sign in directly with Deriv OAuth. You will be redirected to Deriv to authorize Pipprinter without entering a password on this site.' : 'Your trading account is created directly on Deriv through its official registration flow. Once set up, return here to authorize your workspace.'}</p>
            {error && <p className="pp-error" role="alert">{error}</p>}
            <button type="button" className="pp-btn pp-btn--primary" disabled={busy} onClick={() => void authorize()}>{busy ? 'Connecting to Deriv…' : mode === 'login' ? 'Continue with Deriv' : 'Create a Deriv Account'}</button>
            {button(mode === 'login' ? 'Create an Account' : 'Already have an account? Log In', mode === 'login' ? 'register' : 'login', true)}
            <small>{mode === 'login' ? 'Authentication happens on Deriv’s official portal. Pipprinter never requests your password.' : 'New accounts are created directly on Deriv and linked via OAuth authorization.'}</small>
            <small className="pp-risk-note">Trading financial derivatives involves risk. Returns are not guaranteed.</small>
        </section></main>}
        <dialog id="pp-policy" className="pp-card pp-policy" aria-labelledby="pp-policy-title"><h2 id="pp-policy-title">{policyTitle}</h2><p>{policy[policyTitle]}</p><form method="dialog"><button className="pp-btn pp-btn--primary" type="submit">Close</button></form></dialog>
    </div>;
}
