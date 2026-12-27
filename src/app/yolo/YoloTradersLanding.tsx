import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './yolo-landing.scss';

type Mode = 'home' | 'login' | 'register';
const illustration = {
  "dashboard": "https://lh3.googleusercontent.com/aida/ALJJyrDl81MTUr9Gc0GkVMKv77ZFVy7VOhGZsrpLknGnMPgXEdqhHpcGljJX_LvAo2vgBbalbW1dA3K3kNXZAGsRZlUTOcqcn6cKErvn3jc6qetqQrIXb08yjxrjJL9Ej0-hkKkHIUa50rCTwlfT3vQRlZAhe0niRF0DVEXJAOo6u-HN9IT5fe_7LDpRRuArJdOCiSHH-Mdqu7BOSFD4Onzu1LFyzfE1dEfTT-RMGEvbOkfGUbVEOImEgszGhD7v8k4qVcevmNl0",
  "showcase": "https://lh3.googleusercontent.com/aida/ALJJyrAqbMIk6lytRmhALlBejwfYoFLLoTMK8A2gdjFz6NZ4yamFtgbNBmDoPaJpKz9-81OJqUxycMz92uY6k3UCdxq7-JZXu7oWITBrVLi5uQayekYj6qAfh5HXFBYbEz2Iy16N2HdheJfYzFlRbib5B6hL8VxbXGmYMa0dtBfFlJAQSQZuH1hEuA27P5O0oKQ1Yk65c60dQOIshOnojIjH3E5ZS6X6AO0s_zMsPnHfTcdBcdZpdTq0K_FzZKBTP9ZykEFCC-P0rx7rog",
  "step1": "https://lh3.googleusercontent.com/aida/ALJJyrBrnKgyPcPq3xU3bm8qMRD8_Mk8eF7FKpxld1Ff1ej_DAZqDhX0-mThiUBD4MctPuIdfN04C2wuZ-POJijPt5Hg3ILXTnaNl-I9KRVUCX6jsx65bvwtYKwQWSYvoTb_NQ6MGDAbRh5eGUQCyBN6ts4auSNBer7qamYqNQ0gm8VtM62xs-eZSc7NS_8lDoS9qzlpzFLrkxkBgs7bcM91mvVbVeSSX_UWuq_qt5mdFbImkmJwQYFYqTGe_V4W2gcvn58a",
  "step2": "https://lh3.googleusercontent.com/aida/ALJJyrDiP1PufX_iNbT25q4J8gHhhMHNR9iCwU3GKRyTdgBWg1o4vqFe1wjXnqpJlv71QI0QzT9ydCaPP_WM_2h5mU-IWchNzLyphACZgWRqjFaAzq_ftzfGu17Jvjlm78nbAYqocfr_yNGKk-2F_NEyNNZ5Dy2fNGcSAglYJ3gf4gCp2jeAX0Dc41cr-BPCFMmIPAiw4QJX_hY0fuFgjvSVhpLRtlM0ZUPwEGItWSZE7FpF6TNX_hOiPYY88mxJ6byR6VM",
  "step3": "https://lh3.googleusercontent.com/aida/ALJJyrB97YuE_HrI49FlBPK6lJTJXW-9H6jNHb7sdWxb7SLVGMjxKqv9WWvR2pCuwy_9ILSS8EIsfGlpDY8MAPAl6mbGuWh88NYKs54nfYd8PEHneNcEF70Uoro5DLmsw8bflKy1vtLIo6wqKDihx7JvXDuxqsCHe3mTLOVXeCPyeKopsfIhJy1wLM2WIVFI5CmCVNXcO5lcnR4KTPkuzAH3YSTHDWXDuHCpRFxUs_GkWzlEEfMMsAXsJCk-Xpzk1PopNtPiq-1n95BRSXfC",
  "security": "https://lh3.googleusercontent.com/aida/ALJJyrDG8EdPt3mKtY17qny2U2_L7RywRkd_361vzUs5kvh8GNBl8WNEErA0ehVLrzFiJ5P3r9AQDiWj2r9LtdiR59IXRp3rEbg7Y_H_boceq169SlJ3AFJzIHQ_7lWECq-KJFXwnScqdmNWQoYB6Vv2_jvkxqlXvDbUlFSiy-EtzDiujpaFPgO9IvPnbFhzL7ca1CUc4_wV21ZZ6xhxo7DFq4V8bNZpiJvchD_pqOTfYFF4liNIiBz5PfLS1rkrWndiE1FxqcvGkA",
  "cta": "https://lh3.googleusercontent.com/aida/ALJJyrAZrP6RhF9_16G7S_f2gdCGaM6y7ushk5XRiPIw76Ima5nS3HTpsi8t8CeOElIVbGZM8CAFDP8LyiJR7bXayAnSHsoyR0Vd7cdAODaYJNjqsgabB4phHrN1SYiM7bNa5UAkbqyXvexGwMjQU1O1jFJcl2SWvr4lXv4uyhg6TLCfAW09XdnQ0K2quQUFhiS1XYSitV2YrbhPTsDsVyNaJ2KdB8jFYuZDaEYVory8ponnk0socjW8oZkhyYiSEXtFKUweQCimTtQ",
  "login": "https://lh3.googleusercontent.com/aida/ALJJyrADpbYKmMkpdZ6it57lV-VBVn3BT93UeiTdjuL5Tzo1SVW_b6DNa2d4gp9wZdgUtPqfh_TkNTBbaWEO7K9Pdzkl9Xe-i8sYUFFCquPUoFnzCtg2_sHCHWH1r5AzCXfcNRQmO1gg_DGIObBuyoPNf5Lyq0sGtWf5TuLRS_9aIQwt_E8duvuLbZElOakTib0KheY-t9oJSerLjpETpZrZggDXocYYJTGOxGtmqnTt4Ozfx0BbUjPw9C0JwpfaPdKlEw",
  "registration": "https://lh3.googleusercontent.com/aida/ALJJyrA1jYNH9ycStLiRbkMTKBFEfraVEbxQUVgsYGjo1WuK5bt7jPHdPc7rfZqx69aGU3y1vhCYPEJlp5TidBm7TDEvawCn5cEFh8cxphUG78aWc4Vi6ChKPp-P0UaKnT-A2LpelPHQVpoXlpgOlse2vl-O_2TZ1Wr30KZ8WTAUEWsY1UbDvf-zVxlmUxomhxqVHS6o0FBIPVzGWISQftyxBQA6N759kzAvXt1UiWt6aM1VQdgf1-fnZmV64E3wtUwwXBAGJg"
};
type ArtworkKind = keyof typeof illustration;

const tools = [
    ['▤', 'Bulk Trader', 'Multi-Order', 'Manage multiple trading orders from one workspace.', 'dark'],
    ['≋', 'Custom Trader', 'Automation', 'Build personalized automated trading strategies.', 'green'],
    ['↗', 'Manual Trader', 'Direct Control', 'Take direct control of trading decisions.', 'gold'],
    ['▥', 'Market Analysis', 'Live Insights', 'Explore digit statistics and market movements.', 'sage'],
    ['◎', 'Match Hunter', 'Digit Scanner', 'Explore digit-based trading opportunities.', 'green'],
    ['⇄', 'Copy Trading', 'Configurable Limits', 'Connect with authorized master strategies where enabled.', 'gold'],
];
const steps: { kind: ArtworkKind; title: string; description: string }[] = [
    { kind: 'step1', title: 'Create or Access Your Deriv Account', description: 'Use your existing Deriv profile or open a new account directly on Deriv.' },
    { kind: 'step2', title: 'Connect Your Account', description: 'Authorize access through Deriv without sharing your password.' },
    { kind: 'step3', title: 'Configure Your Trading Strategy', description: 'Explore trading tools from your authenticated workspace.' },
];
const policy = {
    'Privacy Policy': "YOLO Traders uses Deriv OAuth and does not ask for your Deriv password. Review the permissions displayed by Deriv before authorizing access.",
    'Terms of Use': "Users must meet Deriv's eligibility requirements and remain responsible for their account, trade settings and authorized strategies.",
    'Risk Disclaimer': "Trading financial derivatives carries a significant risk of capital loss. YOLO Traders does not guarantee profits. Illustrations are not live market data.",
};
type PolicyTitle = keyof typeof policy;
const navigation = [['home', 'Home'], ['features', 'Features'], ['how-it-works', 'How It Works'], ['about', 'About']];

function Artwork({ kind }: { kind: ArtworkKind }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [kind]);
    return <div className={'yt-art yt-art--' + kind}>
        {!failed ? <img src={illustration[kind]} alt={kind === 'dashboard' || kind === 'showcase' ? 'Claymorphic YOLO Traders trading workspace illustration' : kind === 'security' ? 'Illustration of secure authorization' : ''} onError={() => setFailed(true)} referrerPolicy="no-referrer" loading={kind === 'dashboard' || kind === 'login' || kind === 'registration' ? 'eager' : 'lazy'} decoding="async" /> :
            (kind === 'dashboard' || kind === 'showcase') ? <div className="yt-preview" aria-label="Illustrative dashboard preview">
                <div className="yt-preview-head"><img src="/yolo-traders-mark.png" alt="" /><strong>Trading workspace</strong><span>Preview</span></div>
                <div className="yt-preview-chart" aria-hidden="true">{[19,31,25,45,35,49,48,65,57,76,64,87,76,93].map((h, i) => <i key={i} style={{ height: h + '%', background: i % 4 === 2 ? '#475569' : '#2563eb' }} />)}</div>
                <div className="yt-preview-digits" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <span key={i}>{i}</span>)}</div>
                <div className="yt-preview-bottom"><span>Market analysis</span><span>Trading controls</span></div>
            </div> : kind === 'security' ? <div className="yt-security-art" aria-hidden="true"><div>✓</div><strong>Deriv OAuth</strong><span>Secure account connection</span></div> :
            <div className="yt-art-fallback" aria-hidden="true"><span>{kind === 'step1' ? '＋' : kind === 'step2' || kind === 'registration' ? '↔' : kind === 'step3' ? '▦' : '▥'}</span></div>}
        {(['dashboard', 'showcase', 'step3', 'login', 'registration', 'cta'] as ArtworkKind[]).includes(kind) && <small className="yt-art-caption">Illustrative dashboard · Not live market data</small>}
    </div>;
}

export default function YoloTradersLanding({ authError = false }: { authError?: boolean }) {
    const [mode, setMode] = useState<Mode>(authError ? 'login' : 'home');
    const [menu, setMenu] = useState(false);
    const [policyTitle, setPolicyTitle] = useState<PolicyTitle>('Risk Disclaimer');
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
        document.getElementById('yt-page')?.scrollTo({ top: 0, behavior: 'auto' });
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
    const button = (label: string, target: Mode, secondary = false) => <button type="button" className={'yt-btn ' + (secondary ? 'yt-btn--secondary' : 'yt-btn--primary')} onClick={() => changeMode(target)}>{label}</button>;
    const brand = <><img src="/yolo-traders-mark.png" alt="" /><span><strong>YOLO Traders</strong><small>{mode === 'home' ? 'Integrated with Deriv' : 'Connected through Deriv OAuth'}</small></span></>;
    return <div id="yt-page" className="yt-page">
        <header className="yt-header"><div className="yt-header-inner">
            <button type="button" onClick={() => changeMode('home')} className="yt-brand">{brand}</button>
            {mode === 'home' ? <>
                <nav className="yt-nav" aria-label="Main navigation">{navigation.map(([id, label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}</nav>
                <div className="yt-header-actions">{button('Login', 'login', true)}{button('Register', 'register')}<button type="button" className="yt-menu-toggle" aria-expanded={menu} aria-label="Toggle menu" onClick={() => setMenu(v => !v)}>{menu ? '×' : '☰'}</button></div>
            </> : <button type="button" className="yt-btn yt-btn--secondary" disabled={busy} onClick={() => changeMode('home')}>← Back to Home</button>}
        </div>{menu && mode === 'home' && <nav className="yt-mobile-nav" aria-label="Mobile navigation">{navigation.map(([id, label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}{button('Login to Dashboard', 'login', true)}{button('Register', 'register')}</nav>}</header>
        {mode === 'home' ? <>
            <main>
                <section id="home" className="yt-wrap yt-hero">
                    <div className="yt-hero-copy">
                        <span className="yt-pill">✓ Connected through Deriv OAuth</span>
                        <h1>Trade Beyond Limits.<br/><em>Stay in Control.</em></h1>
                        <p className="yt-intro">Discover a more powerful trading experience with intelligent automation, market analysis and customizable trading tools, all connected to your Deriv account.</p>
                        <div className="yt-actions">{button('Get Started →', 'register')}{button('Login to Dashboard', 'login', true)}</div><div className="yt-trust"><div><small>Execution</small><strong>6 Core Modules</strong></div><div><small>Authentication</small><strong>Deriv OAuth 2.0</strong></div><div><small>Credentials</small><strong>No Password Sharing</strong></div></div>
                    </div>
                    <div className="yt-card yt-hero-visual"><Artwork kind="dashboard" /></div>
                </section>
                <section id="features" className="yt-section yt-tinted"><div className="yt-wrap">
                    <div className="yt-section-heading"><h2>Built for the Way You Trade.</h2><p>Explore trading modules with distinct workflows and configurable controls.</p></div>
                    <div className="yt-grid">{tools.map(([icon, title, sub, desc, color]) => <article className="yt-card yt-tool" key={title}><div><span className={'yt-icon yt-icon--' + color} aria-hidden="true">{icon}</span><div><h3>{title}</h3><small>{sub}</small></div></div><p>{desc}</p></article>)}</div>
                </div></section>
                <section className="yt-section yt-wrap"><div className="yt-section-heading"><h2>Your Entire Trading Workspace. Reimagined.</h2><p>Explore market charts, digit indicators, strategy controls and analytics in one workspace.</p></div><article className="yt-card yt-showcase"><Artwork kind="showcase" /></article></section>
                <section id="how-it-works" className="yt-section yt-wrap"><div className="yt-section-heading"><h2>Three Steps to Get Started.</h2><p>Move from Deriv sign-in to your YOLO Traders workspace.</p></div>
                    <div className="yt-grid">{steps.map(({kind,title,description},i) => <article className="yt-card yt-step" key={kind}><Artwork kind={kind}/><div className="yt-step-label"><span className="yt-pill">Step {i + 1}</span></div><h3>{title}</h3><p>{description}</p></article>)}</div>
                </section>
                <section id="about" className="yt-section yt-tinted"><div className="yt-wrap"><article className="yt-card yt-about"><Artwork kind="security"/><div><span className="yt-pill">Security &amp; Transparency</span><h2>Your Account. Your Decisions.</h2><p>YOLO Traders connects through official Deriv OAuth without requiring you to share your Deriv password. You can revoke access through your Deriv account settings.</p><div className="yt-trust yt-trust--two"><div><strong>Zero Password Collection</strong><small>Sign in on Deriv's official domain.</small></div><div><strong>Scoped Permissions</strong><small>Only authenticated accounts enter the dashboard.</small></div></div>{button('Connect with Deriv OAuth →','login')}</div></article></div></section>
                <section className="yt-wrap yt-cta-wrap"><div className="yt-cta"><div><h2>Ready to Elevate Your Trading Experience?</h2><p>Authorize your Deriv account and explore YOLO Traders’ automation and analysis tools.</p><div className="yt-actions">{button('Create Account','register',true)}{button('Login','login',true)}</div></div><Artwork kind="cta"/></div></section>
            </main>
            <footer className="yt-footer"><div className="yt-wrap"><div className="yt-footer-main"><div className="yt-brand">{brand}</div><nav aria-label="Footer navigation">{navigation.map(([id,label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}</nav><div className="yt-footer-access">{(Object.keys(policy) as PolicyTitle[]).map(title => <button type="button" key={title} onClick={() => { setPolicyTitle(title); (document.getElementById('yt-policy') as HTMLDialogElement | null)?.showModal(); }}>{title}</button>)}<button type="button" onClick={() => changeMode('login')}>Deriv Login</button><button type="button" onClick={() => changeMode('register')}>Create Deriv Account</button></div></div><p><strong>Trading risk disclosure:</strong> Trading financial derivatives carries significant risk and may result in loss of capital. Past performance does not guarantee future results. YOLO Traders is an independent third-party platform and does not guarantee profits. Deriv provides the underlying trading services.</p><small>© {new Date().getFullYear()} YOLO Traders · Independent third-party platform integrated with Deriv.</small></div></footer>
        </> : <main className="yt-auth yt-wrap">
            <div className="yt-auth-context"><div className="yt-card yt-auth-art"><Artwork key={mode} kind={mode === 'login' ? 'login' : 'registration'}/></div></div>
            <section className="yt-card yt-auth-card" aria-label="Deriv authentication">
                <div className="yt-auth-tabs" role="group" aria-label="Authentication mode"><button type="button" aria-pressed={mode === 'login'} disabled={busy} onClick={() => changeMode('login')}>Login via Deriv</button><button type="button" aria-pressed={mode === 'register'} disabled={busy} onClick={() => changeMode('register')}>Register on Deriv</button></div>
                <h1>{mode === 'login' ? 'Welcome Back, Trader.' : 'Your Trading Journey Starts Here.'}</h1>
                <p>{mode === 'login' ? 'Your trading workspace awaits. Authorize your Deriv account via OAuth 2.0.' : 'Connect your Deriv account and unlock a flexible trading workspace designed around your strategies. New accounts are created directly on Deriv.'}</p>
                <div className="yt-auth-list">{(mode === 'login' ? ['Secure Deriv OAuth 2.0 authorization','No Deriv password requested or stored','Revoke API permissions on Deriv'] : ['Open the official Deriv sign-up flow','Verify your email and create your Deriv profile','Authorize YOLO Traders to access tools']).map((item,i) => <div key={item}><span>{mode === 'login' ? '✓' : i + 1}</span>{item}</div>)}</div>
                {error && <p className="yt-error" role="alert">{error}</p>}
                <button type="button" className="yt-btn yt-btn--primary yt-auth-submit" onClick={() => void authorize()} disabled={busy}>{busy ? 'Connecting to Deriv…' : mode === 'login' ? 'Login with Deriv →' : 'Create Deriv Account →'}</button>
                <button type="button" disabled={busy} className="yt-btn yt-btn--secondary" onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Create an Account' : 'Already have an account? Login'}</button>
                <small className="yt-auth-note">You will continue on Deriv's official authorization website.</small>
            </section>
        </main>}
        <dialog id="yt-policy" className="yt-card yt-policy" aria-labelledby="yt-policy-title"><h2 id="yt-policy-title">{policyTitle}</h2><p>{policy[policyTitle]}</p><form method="dialog"><button className="yt-btn yt-btn--primary" type="submit">Close</button></form></dialog>
    </div>;
}
