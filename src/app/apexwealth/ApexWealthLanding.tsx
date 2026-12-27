import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './apexwealth-landing.scss';

type Mode = 'home' | 'login' | 'register';
const illustration = {
  "showcase": "https://lh3.googleusercontent.com/aida/ALJJyrCoFynHYsog2ln9Tou2gUuInb5HIxrNcvzH3RUKwSzqpVn1mxGYpvI-M3tgO_yuXnZOr_0AV-L6FmVR1R29ogBkE8l4byCI0nsVFuLfm0iB2iQ3B4Nr37NUYQE3JnbYpAgv_bBPXFLJp8iAjwtIMNsjxAa4IPdcEW5w2oVirdljl-u7vKHvHkpH0xEWltVRfTFn3wzc2hmBPKsVJSvUXciz0huAjN6GbkYUqTReq8znsBhw-vE31-oJ75TurRs23CzEqBH3H74",
  "step1": "https://lh3.googleusercontent.com/aida/ALJJyrDSJYk7IzwNb6Ow4fi-wpaiPqlbRvlk5X1I-phIfyFwsltx5xdz2lYQxm-fsQcP7abFSJsEXNoAAVyO1GR_u-fEb8cJDwhHaG_ytQoYihIMUjioaN9dU0tQLp6CUpLzBMXlHe88xuFxKDBRyuagcaNjUQewk8gz4Mke9zGiUj6pwM1FD9UmYkjtli0JfiNyWYqe1RuENnBnaYU0qsMgOutHj0CrJidQpeOnEJx5fNzlmI3VA48yikU_HGLX9kVKA77J",
  "step2": "https://lh3.googleusercontent.com/aida/ALJJyrDUsk96SFnRt911l2kClwhfbpbSDIjW1WBEVxYPxxOT38L3rREfTcU23wkjBE2hQJ8Lh9Z7BJZvDUsbg0LR3oZw7DcvBTZ88MHGRmg4ETnA-dwIHck-0ip7lVYuvgAqvbv34FdvBBShhygvdQj4396ekpZvBopRqqDhf18k7oLM1svwJLkhtZY6FdaUzegO0Ebln7vNgZMA4BlkSBELVXjjTKj3ysjKIzAvMXoc8BeQXjMme614jaQ7PXVCK2iTFQ",
  "step3": "https://lh3.googleusercontent.com/aida/ALJJyrAKpnZik4aPpWkuy41UpCEbeFuPY-xX-FyPpTSdyTMTQ_fYOMsRNYVSRqRt7H379m49tZUFMlXdLskhlcTcSuAL9ew-rUvG2jcdV_18iEWRdb1X0rJY1OyqnI2bgZdkfrd9qmZUPhHoRgcAAa1dAF3CzJlbA8alnUEIwcYFOUN4tJ6JPIbBaQiRYy7FQ-L789LOYKb5eZbHwLG5Wohz4YspWGtQaHe_tBrndUEoQXsSSii6_gtlyYQR1nouR8BnqRNd39lYNx4Lqw",
  "security": "https://lh3.googleusercontent.com/aida/ALJJyrDCscTtnWQmG4OlYi1zrXGXKGQXUTKMWFnomwagRg2lBNycswz7RQNGpRRhJ1azKAGNdCAnjzkY2MC5wSmYi2izCix_WkrxSQ4YTNU5lxzve5rRD1XNVmOCUtxD4fhFV0QX6RuMrPnpZCfPfIILvK9SnEzXFD2BL3Kts9xEGH46vsOWLWOXUj25v3egN4m1EbyhXARTYm6wj2tlZtks0-UBICuvscqGyRq5i4dMgwu1lDQdb76pDfO3yawA5NP8Rg8S_8R-",
  "cta": "https://lh3.googleusercontent.com/aida/ALJJyrCaYeG7xa4gBELfph10L6s2QjdI1mQKLwc08vYOQxAl0dROoVdjOmLP6i1FasyfmQIacMDANQ904BkO67IzYKhDHFy05qO1fpUOfLY4JcT1FKyp2V6jxY67EnWwxbZwolwqGiNZgfpsnI6iImQb9Xj-2664FoNLEzp5pXmKPkfBVIjIjEb5E4vdFC1JqtNVOMbgUqM5MmqcU6WmZ384FD4X87_VeY-xBVZGxoblLKKv1CPUVh2tdvnKlgpig9PX9W8x1HZUYg",
  "dashboard": "/apexwealth-landing/hero.webp",
  "login": "/apexwealth-landing/auth.webp",
  "registration": "/apexwealth-landing/auth.webp"
};
type ArtworkKind = keyof typeof illustration;

const tools = [
    ['≋', 'Custom Trader', 'Automation', 'Build personalized automated trading strategies.', 'green'],
    ['▤', 'Bulk Trader', 'Multi-Order', 'Manage multiple trading orders from one workspace.', 'dark'],
    ['↗', 'Manual Trader', 'Direct Control', 'Take direct control of trading decisions.', 'gold'],
    ['▥', 'Market Analysis', 'Live Insights', 'Explore digit statistics and market movements.', 'sage'],
    ['◎', 'Match Hunter', 'Digit Scanner', 'Explore digit-based trading opportunities.', 'green'],
    ['⇄', 'Copy Trading', 'Configurable Limits', 'Connect with authorized master strategies where enabled.', 'gold'],
];
const steps: { kind: ArtworkKind; title: string; description: string }[] = [
    { kind: 'step1', title: 'Create or Verify Your Deriv Account', description: 'Use your existing Deriv profile or open a new account directly on Deriv.' },
    { kind: 'step2', title: 'Authorize via Deriv OAuth', description: 'Authorize access through Deriv without sharing your password.' },
    { kind: 'step3', title: 'Configure & Trade Your Way', description: 'Explore trading tools from your authenticated workspace.' },
];
const navigation = [['home', 'Home'], ['features', 'Features'], ['how-it-works', 'How It Works'], ['about', 'About']];

function Artwork({ kind }: { kind: ArtworkKind }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [kind]);
    return <div className={'ax-art ax-art--' + kind}>
        {!failed ? <img src={illustration[kind]} alt={kind === 'dashboard' || kind === 'showcase' ? 'Claymorphic ApexWealth trading workspace illustration' : kind === 'security' ? 'Illustration of secure authorization' : ''} onError={() => setFailed(true)} referrerPolicy="no-referrer" loading={kind === 'dashboard' || kind === 'security' ? 'eager' : 'lazy'} /> :
            (kind === 'dashboard' || kind === 'showcase') ? <div className="ax-preview" aria-label="Illustrative dashboard preview">
                <div className="ax-preview-head"><img src="/apex-wealth-mark.webp" alt="" /><strong>Trading workspace</strong><span>Preview</span></div>
                <div className="ax-preview-chart" aria-hidden="true">{[19,31,25,45,35,49,48,65,57,76,64,87,76,93].map((h, i) => <i key={i} style={{ height: h + '%', background: i % 4 === 2 ? '#65e000' : '#2563eb' }} />)}</div>
                <div className="ax-preview-digits" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <span key={i}>{i}</span>)}</div>
                <div className="ax-preview-bottom"><span>Market analysis</span><span>Trading controls</span></div>
            </div> : kind === 'security' ? <div className="ax-security-art" aria-hidden="true"><div>✓</div><strong>Deriv OAuth</strong><span>Secure account connection</span></div> :
            <div className="ax-art-fallback" aria-hidden="true"><span>{kind === 'step1' ? '＋' : kind === 'step2' || kind === 'registration' ? '↔' : kind === 'step3' ? '▦' : '▥'}</span></div>}
        {(kind === 'dashboard' || kind === 'showcase' || kind === 'step3') && <small className="ax-art-caption">Illustrative dashboard · Not live market data</small>}{(kind === 'login' || kind === 'registration') && <small className="ax-art-caption">Illustration only · Authorization is handled by Deriv</small>}
    </div>;
}

export default function ApexWealthLanding({ authError = false }: { authError?: boolean }) {
    const [mode, setMode] = useState<Mode>(authError ? 'login' : 'home');
    const [menu, setMenu] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(authError ? 'We could not complete your sign-in. Please try again.' : '');
    useEffect(() => {
        if (authError) {
            setMode('login');
            setError('We could not complete your sign-in. Please try again.');
        }
    }, [authError]);
    function changeMode(next: Mode) {
        if (busy) return;
        setMode(next); setMenu(false); setError('');
        document.getElementById('ax-page')?.scrollTo({ top: 0, behavior: 'auto' });
    }
    function go(section: string) {
        setMenu(false);
        if (mode !== 'home') {
            setMode('home');
            window.requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView({ behavior: 'smooth' }));
        } else document.getElementById(section)?.scrollIntoView({ behavior: 'smooth' });
    }
    async function authorize() {
        if (busy) return;
        setBusy(true); setError('');
        try {
            const url = await generateOAuthURL(mode === 'register' ? 'registration' : undefined);
            if (!url) throw new Error('OAuth unavailable');
            window.location.replace(url);
        } catch {
            setError('Could not connect to Deriv. Open the production website and try again.');
            setBusy(false);
        }
    }
    const button = (label: string, target: Mode, secondary = false) => <button type="button" className={'ax-btn ' + (secondary ? 'ax-btn--secondary' : 'ax-btn--primary')} onClick={() => changeMode(target)}>{label}</button>;
    const brand = <><img src="/apex-wealth-mark.webp" alt="" /><span><strong>ApexWealth</strong><small>{mode === 'home' ? 'Integrated with Deriv' : 'Official Deriv OAuth portal'}</small></span></>;
    return <div id="ax-page" className="ax-page">
        <header className="ax-header"><div className="ax-header-inner">
            <button type="button" onClick={() => changeMode('home')} className="ax-brand">{brand}</button>
            {mode === 'home' ? <>
                <nav className="ax-nav" aria-label="Main navigation">{navigation.map(([id, label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}</nav>
                <div className="ax-header-actions">{button('Login', 'login', true)}{button('Register', 'register')}<button type="button" className="ax-menu-toggle" aria-expanded={menu} aria-label="Toggle menu" onClick={() => setMenu(v => !v)}>{menu ? '×' : '☰'}</button></div>
            </> : <button type="button" className="ax-btn ax-btn--secondary" disabled={busy} onClick={() => changeMode('home')}>← Back to Home</button>}
        </div>{menu && mode === 'home' && <nav className="ax-mobile-nav" aria-label="Mobile navigation">{navigation.map(([id, label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}{button('Login to Dashboard', 'login', true)}{button('Register', 'register')}</nav>}</header>
        {mode === 'home' ? <>
            <main>
                <section id="home" className="ax-wrap ax-hero">
                    <div className="ax-hero-copy">
                        <span className="ax-pill">✓ Integrated with Deriv</span>
                        <h1>Elevate Your Trading.<br/><em>Take Control.</em></h1>
                        <p className="ax-intro">Experience a powerful trading workspace designed to bring automation, market analysis and customizable trading strategies together.</p>
                        <div className="ax-actions">{button('Get Started →', 'register')}{button('Login to Dashboard', 'login', true)}</div>
                    </div>
                    <div className="ax-card ax-hero-visual"><Artwork kind="dashboard" /></div>
                </section>
                <section id="features" className="ax-section ax-tinted"><div className="ax-wrap">
                    <div className="ax-section-heading"><h2>Six Precision Modules Built for Deriv</h2><p>Explore trading modules with distinct workflows and configurable controls.</p></div>
                    <div className="ax-grid">{tools.map(([icon, title, sub, desc, color]) => <article className="ax-card ax-tool" key={title}><div><span className={'ax-icon ax-icon--' + color} aria-hidden="true">{icon}</span><div><h3>{title}</h3><small>{sub}</small></div></div><p>{desc}</p></article>)}</div>
                </div></section>
                <section className="ax-section ax-wrap"><div className="ax-section-heading"><h2>Your Entire Trading Workspace, <em>Unified.</em></h2><p>Explore market charts, digit indicators, strategy controls and analytics in one workspace.</p></div><article className="ax-card ax-showcase"><Artwork kind="showcase" /></article></section>
                <section id="how-it-works" className="ax-section ax-wrap"><div className="ax-section-heading"><h2>Get Connected in Three Simple Steps.</h2><p>Move from Deriv sign-in to your ApexWealth workspace.</p></div>
                    <div className="ax-grid">{steps.map(({kind,title,description},i) => <article className="ax-card ax-step" key={kind}><Artwork kind={kind}/><div className="ax-step-label"><span className="ax-pill">Step {String(i + 1).padStart(2, '0')}</span></div><h3>{title}</h3><p>{description}</p></article>)}</div>
                </section>
                <section id="about" className="ax-section ax-tinted"><div className="ax-wrap"><article className="ax-card ax-about"><Artwork kind="security"/><div><h2>Your Account. Your Control.</h2><p>ApexWealth connects through official Deriv OAuth without requiring you to share your Deriv password. You can revoke access through your Deriv account settings.</p><div className="ax-trust ax-trust--two"><div><strong>Zero Password Collection</strong><small>Sign in on Deriv's official domain.</small></div><div><strong>Scoped Permissions</strong><small>Only authenticated accounts enter the dashboard.</small></div></div>{button('Connect with Deriv OAuth →','login')}</div></article></div></section>
                <section className="ax-wrap ax-cta-wrap"><div className="ax-cta"><div><h2>Take Your Trading to the Next Level.</h2><p>Authorize your Deriv account and explore ApexWealth’ automation and analysis tools.</p><div className="ax-actions">{button('Create Account','register',true)}{button('Login to ApexWealth','login',true)}</div></div><Artwork kind="cta"/></div></section>
            </main>
            <footer className="ax-footer"><div className="ax-wrap"><div className="ax-footer-main"><div className="ax-brand">{brand}</div><nav aria-label="Footer navigation">{navigation.map(([id,label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}</nav><div className="ax-footer-access"><button type="button" onClick={() => changeMode('login')}>Deriv Login</button><button type="button" onClick={() => changeMode('register')}>Create Deriv Account</button></div></div><p><strong>Trading risk disclosure:</strong> Trading financial derivatives carries significant risk and may result in loss of capital. Past performance does not guarantee future results. ApexWealth is an independent third-party platform and does not guarantee profits. Deriv provides the underlying trading services.</p><small>© {new Date().getFullYear()} ApexWealth · Independent third-party platform integrated with Deriv.</small></div></footer>
        </> : <main className="ax-auth ax-wrap">
            <div className="ax-auth-context"><div className="ax-card ax-auth-art"><Artwork key={mode} kind={mode === 'login' ? 'login' : 'registration'}/></div><div className="ax-auth-description"><h1>{mode === 'login' ? 'Precision Workspace Access' : 'Start with Official Deriv Access'}</h1><p>ApexWealth never requests or stores your Deriv password. Only authenticated Deriv sessions can proceed to the trading dashboard.</p></div></div>
            <section className="ax-card ax-auth-card" aria-label="Deriv authentication">
                <div className="ax-auth-tabs" role="group" aria-label="Authentication mode"><button type="button" aria-pressed={mode === 'login'} disabled={busy} onClick={() => changeMode('login')}>Login via Deriv</button><button type="button" aria-pressed={mode === 'register'} disabled={busy} onClick={() => changeMode('register')}>Register on Deriv</button></div>
                <h2>{mode === 'login' ? 'Welcome Back to ApexWealth' : 'Begin Your Trading Journey'}</h2>
                <p>{mode === 'login' ? 'Authorize your Deriv account via official OAuth 2.0 to access the ApexWealth dashboard.' : 'New accounts are created directly on Deriv’s official sign-up portal, then connected to ApexWealth.'}</p>
                <div className="ax-auth-list">{(mode === 'login' ? ['Official Deriv OAuth 2.0 authorization','No Deriv password requested or stored','Revoke API permissions on Deriv'] : ['Open the official Deriv sign-up flow','Verify your email and create your Deriv profile','Authorize ApexWealth to access tools']).map((item,i) => <div key={item}><span>{mode === 'login' ? '✓' : i + 1}</span>{item}</div>)}</div>
                {error && <p className="ax-error" role="alert">{error}</p>}
                <button type="button" className="ax-btn ax-btn--primary ax-auth-submit" onClick={() => void authorize()} disabled={busy}>{busy ? 'Connecting to Deriv…' : mode === 'login' ? 'Login with Deriv →' : 'Register with Deriv →'}</button>
                <button type="button" disabled={busy} className="ax-btn ax-btn--secondary" onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Create an Account' : 'Already have an account? Login'}</button>
                <small className="ax-auth-note">You will continue on Deriv's official authorization website.</small>
            </section>
        </main>}
    </div>;
}
