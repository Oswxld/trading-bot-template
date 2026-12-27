import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './drawdown-landing.scss';

type Mode = 'home' | 'login' | 'register';
const illustration = {
  "showcase": "https://lh3.googleusercontent.com/aida/ALJJyrBhFYEecCKaGXeJgskM7nPjFNNroBTokOe-vAlC1wAWMx0m9gBqsBFEN4HGvxc-hMmvlL3hXq39tNd1rDo222N_NN4zcWHTqq9nlOhkAqiADcIq0uAa1YMI1xgl_45VmBAy2uVaLwm8Dw8tOQyp0W_PlfuMuYZHcyuHG0iSdwmEIgU6EeFnvbj06snO8AzIxRtEAK0MCXBhC2xjCbg8etYEDDOVno3G-uddVrXu1fMdUKda2iz7dyYQKvF2r2ZA53B7HlkyQA",
  "step1": "https://lh3.googleusercontent.com/aida/ALJJyrDyhj1SvTk0EZuiQ_g6OmDuIsq70Ax9s7lQekkSTde0UULraAqoqIt8dTlQUQymfjMhIy9K7EM2peqWo9uq321qfMPenLjQvuSaHJ-8UPJ6M6mxcvzwdxedrZnliKJTYvaisqbS9aeoNJsIIeLqe0Ef2ohd771VDxrOn5gzHjbfRwNzT0cC3t-oNlXTpj17WGY5niRnhszIDLF06zO2ihwjb5HFxovoXL6kWwQIzBYlsqn28YCIpfsTz1UhonPuxw",
  "step2": "https://lh3.googleusercontent.com/aida/ALJJyrB8b5I8SUXTiroM-xUsao3JwwAf4JGMzJGhl06PeXX9nulYO22XhjnZsXOvx1wlGdBuy2ubtv5wED0f5R-fBamcyS-SiY6tSHReHPvU8aJZI-riAr8UY8dFXVtXRtYaQEfusM8bJ3hQ1bfjer4kSGCjQcASf9Ca1Hhb4p0nSJe825UNloiBYjYbe3PLY11ZFG-zLpa5wPUZBcNKX8Qzc1W5cIJGfOyzcVS6_kmwVboPzN4-N97vrI1iI0l447Q",
  "step3": "https://lh3.googleusercontent.com/aida/ALJJyrDeTUVsEMbPuxeMknQXvJI_zVN8lkJErhsJ57vp0SYPltYclt5sbjybDMmqOrdNlOMmZ6UN-LiSbZxcwlKiGnWIcbvZMVT1deI_TjddG9_P0hOpZ9Z-Qjw2dhfKTi00wZsXG2w48D3QzkxFvVb80TgNyzR4f1FznQ_f3cl2TavkqwkAYnwvaH7C8U7qYUGUimhzVxhpMBg4aguqOGujAa_pa5HaangnPL3YU3dc3r9SKwPl-PXxxdzfDE9RrUs9pCVuzCnfhHA",
  "security": "https://lh3.googleusercontent.com/aida/ALJJyrDg8uhYIAuGStcPQHyyi40cp8QOp8UeUVOgoML7P4gxcKnYl84vN2x7NmJNyX9TVVUAYi0WIL06NDdHsE2skP2eCZtElWqqpcpAtO2Eq2noz5goj-7HKXpLPaD7Dex7aRcjncmqD-t9ZpCiJiBtyRfv29BfoPXWBJ-bW-lQU5DassKlFOI6XIXmD0AUxnFn5b6nLqE0zvH0upNt60MBc7NMgB9GgD6skaoTgD43AcJBSnJIz1eLhL0a6uRVIyV1Jp3n9A",
  "cta": "https://lh3.googleusercontent.com/aida/ALJJyrCvsKUACqf-w4nm6SO3XPEbR83xZVGWXyJHTpEr2to9EZYIVzfpYmf_LCfv7znidg4SdWF7UgMpeV7WZ-LW62NWP47iD4TeAZODTabN0-MydI5JVGPVp5Qewv_9IiP91NwT0ARlJ_aZD_TGJaXGeJ1_B17zOc9J4FC97pKB6_gHLMkPst588y16dIDLVA7akJx6r4lZ4nWLDw313goNo4fhLiSCuKW-blzyTFfwhC9EcoUi78QgtVRcegMPGW7icrR4jA",
  "dashboard": "/drawdown-landing/hero-dashboard.webp",
  "registration": "/drawdown-landing/registration-rings.webp"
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
    { kind: 'step1', title: 'Create an Account', description: 'Use your existing Deriv profile or open a new account directly on Deriv.' },
    { kind: 'step2', title: 'Connect Your Account', description: 'Authorize access through Deriv without sharing your password.' },
    { kind: 'step3', title: 'Explore Your Dashboard', description: 'Explore trading tools from your authenticated workspace.' },
];
const navigation = [['home', 'Home'], ['features', 'Features'], ['how-it-works', 'How It Works'], ['about', 'About']];

function Artwork({ kind }: { kind: ArtworkKind }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [kind]);
    return <div className={'dd-art dd-art--' + kind}>
        {!failed ? <img src={illustration[kind]} alt={kind === 'dashboard' || kind === 'showcase' ? 'Claymorphic DrawdownTrades trading workspace illustration' : kind === 'security' ? 'Illustration of secure authorization' : ''} onError={() => setFailed(true)} referrerPolicy="no-referrer" loading={kind === 'dashboard' || kind === 'security' ? 'eager' : 'lazy'} /> :
            (kind === 'dashboard' || kind === 'showcase') ? <div className="dd-preview" aria-label="Illustrative dashboard preview">
                <div className="dd-preview-head"><img src="/drawdowntrades-logo.webp" alt="" /><strong>Trading workspace</strong><span>Preview</span></div>
                <div className="dd-preview-chart" aria-hidden="true">{[19,31,25,45,35,49,48,65,57,76,64,87,76,93].map((h, i) => <i key={i} style={{ height: h + '%', background: i % 4 === 2 ? '#f97316' : '#2563eb' }} />)}</div>
                <div className="dd-preview-digits" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <span key={i}>{i}</span>)}</div>
                <div className="dd-preview-bottom"><span>Market analysis</span><span>Trading controls</span></div>
            </div> : kind === 'security' ? <div className="dd-security-art" aria-hidden="true"><div>✓</div><strong>Deriv OAuth</strong><span>Secure account connection</span></div> :
            <div className="dd-art-fallback" aria-hidden="true"><span>{kind === 'step1' ? '＋' : kind === 'step2' || kind === 'registration' ? '↔' : kind === 'step3' ? '▦' : '▥'}</span></div>}
        {(kind === 'dashboard' || kind === 'showcase') && <small className="dd-art-caption">Illustrative dashboard · Not live market data</small>}
    </div>;
}

export default function DrawdownTradesLanding({ authError = false }: { authError?: boolean }) {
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
        document.getElementById('dd-page')?.scrollTo({ top: 0, behavior: 'auto' });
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
    const button = (label: string, target: Mode, secondary = false) => <button type="button" className={'dd-btn ' + (secondary ? 'dd-btn--secondary' : 'dd-btn--primary')} onClick={() => changeMode(target)}>{label}</button>;
    const brand = <><img src="/drawdowntrades-logo.webp" alt="" /><span><strong>DrawdownTrades</strong><small>{mode === 'home' ? 'Integrated with Deriv' : 'Official Deriv OAuth portal'}</small></span></>;
    return <div id="dd-page" className="dd-page">
        <header className="dd-header"><div className="dd-header-inner">
            <button type="button" onClick={() => changeMode('home')} className="dd-brand">{brand}</button>
            {mode === 'home' ? <>
                <nav className="dd-nav" aria-label="Main navigation">{navigation.map(([id, label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}</nav>
                <div className="dd-header-actions">{button('Login', 'login', true)}{button('Register', 'register')}<button type="button" className="dd-menu-toggle" aria-expanded={menu} aria-label="Toggle menu" onClick={() => setMenu(v => !v)}>{menu ? '×' : '☰'}</button></div>
            </> : <button type="button" className="dd-btn dd-btn--secondary" disabled={busy} onClick={() => changeMode('home')}>← Back to Home</button>}
        </div>{menu && mode === 'home' && <nav className="dd-mobile-nav" aria-label="Mobile navigation">{navigation.map(([id, label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}{button('Login to Dashboard', 'login', true)}{button('Register', 'register')}</nav>}</header>
        {mode === 'home' ? <>
            <main>
                <section id="home" className="dd-wrap dd-hero">
                    <div className="dd-hero-copy">
                        <span className="dd-pill">✓ Integrated with Deriv</span>
                        <h1>Trade with Precision.<br/><em>Stay in Control.</em></h1>
                        <p className="dd-intro">Discover a smarter trading workspace with powerful automation, market insights and flexible trading strategies, all in one place.</p>
                        <div className="dd-actions">{button('Get Started →', 'register')}{button('Login to Dashboard', 'login', true)}</div>
                    </div>
                    <div className="dd-card dd-hero-visual"><Artwork kind="dashboard" /><div className="dd-visual-details"><span>Digit Analysis</span><span>Volatility Markets</span><span>OAuth Access</span></div></div>
                </section>
                <section id="features" className="dd-section dd-tinted"><div className="dd-wrap">
                    <div className="dd-section-heading"><span className="dd-pill">Powerful Trading Tools</span><h2>Powerful Tools. Greater Control.</h2><p>Explore trading modules with distinct workflows and configurable controls.</p></div>
                    <div className="dd-grid">{tools.map(([icon, title, sub, desc, color]) => <article className="dd-card dd-tool" key={title}><div><span className={'dd-icon dd-icon--' + color} aria-hidden="true">{icon}</span><div><h3>{title}</h3><small>{sub}</small></div></div><p>{desc}</p></article>)}</div>
                </div></section>
                <section className="dd-section dd-wrap"><div className="dd-section-heading"><h2>Your Entire Trading Workspace, <em>Connected.</em></h2><p>Explore market charts, digit indicators, strategy controls and analytics in one workspace.</p></div><article className="dd-card dd-showcase"><Artwork kind="showcase" /></article></section>
                <section id="how-it-works" className="dd-section dd-wrap"><div className="dd-section-heading"><span className="dd-pill dd-pill--gold">How It Works</span><h2>Start Trading in Three Simple Steps.</h2><p>Move from Deriv sign-in to your DrawdownTrades workspace.</p></div>
                    <div className="dd-grid">{steps.map(({kind,title,description},i) => <article className="dd-card dd-step" key={kind}><Artwork kind={kind}/><div className="dd-step-label"><span className="dd-pill">Step {String(i + 1).padStart(2, '0')}</span></div><h3>{title}</h3><p>{description}</p></article>)}</div>
                </section>
                <section id="about" className="dd-section dd-tinted"><div className="dd-wrap"><article className="dd-card dd-about"><Artwork kind="security"/><div><span className="dd-pill">Security &amp; Transparency</span><h2>Your Account. Your Control.</h2><p>DrawdownTrades connects through official Deriv OAuth without requiring you to share your Deriv password. You can revoke access through your Deriv account settings.</p><div className="dd-trust dd-trust--two"><div><strong>Zero Password Collection</strong><small>Sign in on Deriv's official domain.</small></div><div><strong>Scoped Permissions</strong><small>Only authenticated accounts enter the dashboard.</small></div></div>{button('Connect with Deriv OAuth →','login')}</div></article></div></section>
                <section className="dd-wrap dd-cta-wrap"><div className="dd-cta"><div><h2>Take Control of Your Trading Experience.</h2><p>Authorize your Deriv account and explore DrawdownTrades’ automation and analysis tools.</p><div className="dd-actions">{button('Create Account','register',true)}{button('Login','login',true)}</div></div><Artwork kind="cta"/></div></section>
            </main>
            <footer className="dd-footer"><div className="dd-wrap"><div className="dd-footer-main"><div className="dd-brand">{brand}</div><nav aria-label="Footer navigation">{navigation.map(([id,label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}</nav><div className="dd-footer-access"><button type="button" onClick={() => changeMode('login')}>Deriv Login</button><button type="button" onClick={() => changeMode('register')}>Create Deriv Account</button></div></div><p><strong>Trading risk disclosure:</strong> Trading financial derivatives carries significant risk and may result in loss of capital. Past performance does not guarantee future results. DrawdownTrades is an independent third-party platform and does not guarantee profits. Deriv provides the underlying trading services.</p><small>© {new Date().getFullYear()} DrawdownTrades · Independent third-party platform integrated with Deriv.</small></div></footer>
        </> : <main className="dd-auth dd-wrap">
            <div className="dd-auth-context"><div className="dd-card dd-auth-art"><Artwork key={mode} kind={mode === 'login' ? 'cta' : 'registration'}/></div><div className="dd-auth-description"><h1>{mode === 'login' ? 'Official Deriv Authentication' : 'Controlled Deriv Account Access'}</h1><p>DrawdownTrades never requests or stores your Deriv password. Only authenticated Deriv sessions can proceed to the trading dashboard.</p></div></div>
            <section className="dd-card dd-auth-card" aria-label="Deriv authentication">
                <div className="dd-auth-tabs" role="group" aria-label="Authentication mode"><button type="button" aria-pressed={mode === 'login'} disabled={busy} onClick={() => changeMode('login')}>Login via Deriv</button><button type="button" aria-pressed={mode === 'register'} disabled={busy} onClick={() => changeMode('register')}>Register on Deriv</button></div>
                <h2>{mode === 'login' ? 'Welcome Back' : 'Create Your Account'}</h2>
                <p>{mode === 'login' ? 'Authorize your Deriv account via official OAuth 2.0 to access the DrawdownTrades dashboard.' : 'New accounts are created directly on Deriv’s official sign-up portal, then connected to DrawdownTrades.'}</p>
                <div className="dd-auth-list">{(mode === 'login' ? ['Official Deriv OAuth 2.0 authorization','No Deriv password requested or stored','Revoke API permissions on Deriv'] : ['Open the official Deriv sign-up flow','Verify your email and create your Deriv profile','Authorize DrawdownTrades to access tools']).map((item,i) => <div key={item}><span>{mode === 'login' ? '✓' : i + 1}</span>{item}</div>)}</div>
                {error && <p className="dd-error" role="alert">{error}</p>}
                <button type="button" className="dd-btn dd-btn--primary dd-auth-submit" onClick={() => void authorize()} disabled={busy}>{busy ? 'Connecting to Deriv…' : mode === 'login' ? 'Login with Deriv →' : 'Register with Deriv →'}</button>
                <button type="button" disabled={busy} className="dd-btn dd-btn--secondary" onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Create an Account' : 'Already have an account? Login'}</button>
                <small className="dd-auth-note">You will continue on Deriv's official authorization website.</small>
            </section>
        </main>}
    </div>;
}
