import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './alphapips-landing.scss';

type Mode = 'home' | 'login' | 'register';
const illustration = {
  "dashboard": "https://lh3.googleusercontent.com/aida/ALJJyrC75-oKHTEbs2KeRLbZiU4PE6zUcf4YSk6mTIMlPFCPJByZaKleJKwsmqUEN6JBM1AsNgUJoUFg5qYU53BHp50N0qg5qakr6nnCcx7gJe4gl6HVckR1KVLu3vEuJs6X5ZRuzP680DYPwF3kpSER0eNfieInu3uGn9IGqMmrwteN2Z1i6C79cbhHoJfTQRR6Mec_QaF3bP6AJd_gAtJj0fnnnFtYZrYt-skBumeC2Qu530zlO2_xTScUgzs8fljJ7ja77g",
  "showcase": "https://lh3.googleusercontent.com/aida/ALJJyrBepYCnsJxyGgQpDcma4r9joMmbCxUuCyRX8T_vJiJiyFLDaxEpiqwUc7ItXnMJ3dd3WbmqzJTuULHqTziGcBBFDegHnJNyRLenEBQ-6c9HJ9yx25lM8QkU-D_uLwTfXqBMXSP8X7HCRv8CWqdUQlza1DvpdECwGLCLhKgsmUA7re840H2RGrlANlI9YIi-RoBmt-CQT0AUY0dc8yPmPOI2Ggps17AzOq_gUJGmqGEp74h7rXlHU1O6Mjyzgmft5Euf1s16nbU",
  "step1": "https://lh3.googleusercontent.com/aida/ALJJyrCQEnXV657_k0wjUgtj35MB0IagWyRPwnFtuPHQ2JbFWPoPr5w91eDlK2QQSge3zvCsTIcbaSPQRnVdDBRtsMrIT_XbNb-DsJ3TH0oUI6L_PR-4Iwtjk5DLV-SMVM4eXYIqKEX7NoxsnicOlu_wYzeil4XUdwlnXk_aryROLWvwHlkr9TK48TYxMCyjHCYDo5fFkpYohUvEBnHGgmKpu5reF0EsG6Ef89lcpUqg8tLuBgyzmtD_GilbKh8eW5RrzvI",
  "step2": "https://lh3.googleusercontent.com/aida/ALJJyrAvMJysof7JTccZcrLEUq4FnViIyAZB16bF5i5N0tweimhxeKFjWn8k79uHf-v33nQe1bI1pq48RE-adhtAAVCb10e4O4R3zy6bPXG3aeMU5f1vq-1hpioeSsNsaNJr952e_H_3LMigTJMw2C0F2w_2RAPkGO8fEgep0-oulNGzMwBOpLrJ9ukv-QqzyRd9PQZlHpEs3k8-I6KFL6kjDkriedIMrBWuYaMtyTp59m4SvXLl2wLrsPgSG3nl5me5",
  "step3": "https://lh3.googleusercontent.com/aida/ALJJyrD-_y3yhmdHbSPxd-06zSmmqstgbiS5WD1nIaTOutSvVttas732wQGyPhmAgTfKIpI4H0ev417nXniXBG3scRGU-VypW6dREhMospLicYTn6GRhNbVYtz2Fci6xd6eCs8HjeAqLksq7IFXz7mS8qWbg-qu1aj6MoYs_3E7kCWnsWl2cSWnD4nVxJIrJPQPHLMuEHGS2Jxm6C5FATk7Fuz74YIjmvjuZ5A7RklXFL4z9chTlKRNj3_CW83dYzHFsZFprPseeOvyU",
  "security": "https://lh3.googleusercontent.com/aida/ALJJyrCD6q4OoygEQanOyw0V6LgK5wtC4A_NztCG5D7o2b6wWeMj3fS960HrMsbsaZLcv70eVr_TmEwSAcedO_b1R7A9hMXXe59328CONR6kz4Y6_xsMJqjMTTl6Kadx-e1oYHb3K5_17ug42GYhKQlcHyTuayi3MmnrUDxJ1WBgEz6jLy7ymwaaMUuwOdVsJcaRRLHFZBeeFwiqAsyayuZ0V9Vws-t86EpbB7q7fHePDHF7gtGVnW09Uh3DcDkQwG3EKbZK0XY",
  "cta": "https://lh3.googleusercontent.com/aida/ALJJyrBWNz0Wf1-_lnUZ1znCmn37nwSIxSA8T827upo0j3LPnv3yOqnI6J1fEFNXUoPgWBjcEBQtYN0gaaluNn1Jq1ktoa3vQ4MFLKtK0xdK-qV6Es9ejmrW8N8xhwkjKj-iHQJZhjqTjaPlEJkzRlrLe17uTsXnDQPf4dLlPl1gonqUZDKBu28Ziuk7ZFengpgehNbFzZj642sFxdrnDy1R96Kbtd-65QLUc9en_ECDdrfbPITHnYyagvohLLdH4hJePGW5QoIQ",
  "login": "https://lh3.googleusercontent.com/aida/ALJJyrB4-uoVzNWIC2BFwN69-rUThMhjlJYIYldoBZf5m49aJgMa_GWpPfRAgguwGpfK4PvEwKaFSfTGlBdgQboWeXWjnv74c7ZcQjCsVk3kxzVknx_H_gcgibLclAqdFnepovu4DgbWftd364Gj8B5N-33EuEJOR7igrlnn035gOVYAB8P4Wf21b2CgaF6ItilO2njgMXbZXiCcS7TtVaFww6G1TdJKTPUpcds7Xu7jqT0tF4mmFYWBljccX6HNog",
  "registration": "https://lh3.googleusercontent.com/aida/ALJJyrAvMJysof7JTccZcrLEUq4FnViIyAZB16bF5i5N0tweimhxeKFjWn8k79uHf-v33nQe1bI1pq48RE-adhtAAVCb10e4O4R3zy6bPXG3aeMU5f1vq-1hpioeSsNsaNJr952e_H_3LMigTJMw2C0F2w_2RAPkGO8fEgep0-oulNGzMwBOpLrJ9ukv-QqzyRd9PQZlHpEs3k8-I6KFL6kjDkriedIMrBWuYaMtyTp59m4SvXLl2wLrsPgSG3nl5me5"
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
    return <div className={'ap-art ap-art--' + kind}>
        {!failed ? <img src={illustration[kind]} alt={kind === 'dashboard' || kind === 'showcase' ? 'Claymorphic AlphaPips trading workspace illustration' : kind === 'security' ? 'Illustration of secure authorization' : ''} onError={() => setFailed(true)} referrerPolicy="no-referrer" loading={kind === 'dashboard' || kind === 'security' ? 'eager' : 'lazy'} /> :
            (kind === 'dashboard' || kind === 'showcase') ? <div className="ap-preview" aria-label="Illustrative dashboard preview">
                <div className="ap-preview-head"><img src="/alphapips-brand.webp" alt="" /><strong>Trading workspace</strong><span>Preview</span></div>
                <div className="ap-preview-chart" aria-hidden="true">{[19,31,25,45,35,49,48,65,57,76,64,87,76,93].map((h, i) => <i key={i} style={{ height: h + '%', background: i % 4 === 2 ? '#d4af37' : '#2563eb' }} />)}</div>
                <div className="ap-preview-digits" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <span key={i}>{i}</span>)}</div>
                <div className="ap-preview-bottom"><span>Market analysis</span><span>Trading controls</span></div>
            </div> : kind === 'security' ? <div className="ap-security-art" aria-hidden="true"><div>✓</div><strong>Deriv OAuth</strong><span>Secure account connection</span></div> :
            <div className="ap-art-fallback" aria-hidden="true"><span>{kind === 'step1' ? '＋' : kind === 'step2' || kind === 'registration' ? '↔' : kind === 'step3' ? '▦' : '▥'}</span></div>}
        {(kind === 'dashboard' || kind === 'showcase') && <small className="ap-art-caption">Illustrative dashboard · Not live market data</small>}
    </div>;
}

export default function AlphaPipsLanding({ authError = false }: { authError?: boolean }) {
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
        document.getElementById('ap-page')?.scrollTo({ top: 0, behavior: 'auto' });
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
    const button = (label: string, target: Mode, secondary = false) => <button type="button" className={'ap-btn ' + (secondary ? 'ap-btn--secondary' : 'ap-btn--primary')} onClick={() => changeMode(target)}>{label}</button>;
    const brand = <><img src="/alphapips-brand.webp" alt="" /><span><strong>AlphaPips</strong><small>{mode === 'home' ? 'Integrated with Deriv' : 'Official Deriv OAuth portal'}</small></span></>;
    return <div id="ap-page" className="ap-page">
        <header className="ap-header"><div className="ap-header-inner">
            <button type="button" onClick={() => changeMode('home')} className="ap-brand">{brand}</button>
            {mode === 'home' ? <>
                <nav className="ap-nav" aria-label="Main navigation">{navigation.map(([id, label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}</nav>
                <div className="ap-header-actions">{button('Login', 'login', true)}{button('Register', 'register')}<button type="button" className="ap-menu-toggle" aria-expanded={menu} aria-label="Toggle menu" onClick={() => setMenu(v => !v)}>{menu ? '×' : '☰'}</button></div>
            </> : <button type="button" className="ap-btn ap-btn--secondary" disabled={busy} onClick={() => changeMode('home')}>← Back to Home</button>}
        </div>{menu && mode === 'home' && <nav className="ap-mobile-nav" aria-label="Mobile navigation">{navigation.map(([id, label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}{button('Login to Dashboard', 'login', true)}{button('Register', 'register')}</nav>}</header>
        {mode === 'home' ? <>
            <main>
                <section id="home" className="ap-wrap ap-hero">
                    <div className="ap-hero-copy">
                        <span className="ap-pill">✓ Integrated with Deriv</span>
                        <h1>Trade with Confidence.<br/><em>Powered by Precision.</em></h1>
                        <p className="ap-intro">Explore a powerful trading workspace combining intelligent automation, market analysis and flexible trading strategies, designed to keep you in control.</p>
                        <div className="ap-actions">{button('Get Started →', 'register')}{button('Login to Dashboard', 'login', true)}</div>
                    </div>
                    <div className="ap-card ap-hero-visual"><Artwork kind="dashboard" /></div>
                </section>
                <section id="features" className="ap-section ap-tinted"><div className="ap-wrap">
                    <div className="ap-section-heading"><h2>One Platform. Powerful Trading Tools.</h2><p>Explore trading modules with distinct workflows and configurable controls.</p></div>
                    <div className="ap-grid">{tools.map(([icon, title, sub, desc, color]) => <article className="ap-card ap-tool" key={title}><div><span className={'ap-icon ap-icon--' + color} aria-hidden="true">{icon}</span><div><h3>{title}</h3><small>{sub}</small></div></div><p>{desc}</p></article>)}</div>
                </div></section>
                <section className="ap-section ap-wrap"><div className="ap-section-heading"><h2>Your Complete Trading Workspace.</h2><p>Explore market charts, digit indicators, strategy controls and analytics in one workspace.</p></div><article className="ap-card ap-showcase"><Artwork kind="showcase" /></article></section>
                <section id="how-it-works" className="ap-section ap-wrap"><div className="ap-section-heading"><h2>Your Trading Journey Starts Here.</h2><p>Move from Deriv sign-in to your AlphaPips workspace.</p></div>
                    <div className="ap-grid">{steps.map(({kind,title,description},i) => <article className="ap-card ap-step" key={kind}><Artwork kind={kind}/><div className="ap-step-label"><span className="ap-pill">Step {String(i + 1).padStart(2, '0')}</span></div><h3>{title}</h3><p>{description}</p></article>)}</div>
                </section>
                <section id="about" className="ap-section ap-tinted"><div className="ap-wrap"><article className="ap-card ap-about"><Artwork kind="security"/><div><h2>Your Account. Your Decisions.</h2><p>AlphaPips connects through official Deriv OAuth without requiring you to share your Deriv password. You can revoke access through your Deriv account settings.</p><div className="ap-trust ap-trust--two"><div><strong>Zero Password Collection</strong><small>Sign in on Deriv's official domain.</small></div><div><strong>Scoped Permissions</strong><small>Only authenticated accounts enter the dashboard.</small></div></div>{button('Connect with Deriv OAuth →','login')}</div></article></div></section>
                <section className="ap-wrap ap-cta-wrap"><div className="ap-cta"><div><h2>Discover Your Trading Potential.</h2><p>Authorize your Deriv account and explore AlphaPips’ automation and analysis tools.</p><div className="ap-actions">{button('Create Account','register',true)}{button('Login to AlphaPips','login',true)}</div></div><Artwork kind="cta"/></div></section>
            </main>
            <footer className="ap-footer"><div className="ap-wrap"><div className="ap-footer-main"><div className="ap-brand">{brand}</div><nav aria-label="Footer navigation">{navigation.map(([id,label]) => <button type="button" key={id} onClick={() => go(id)}>{label}</button>)}</nav><div className="ap-footer-access"><button type="button" onClick={() => changeMode('login')}>Deriv Login</button><button type="button" onClick={() => changeMode('register')}>Create Deriv Account</button></div></div><p><strong>Trading risk disclosure:</strong> Trading financial derivatives carries significant risk and may result in loss of capital. Past performance does not guarantee future results. AlphaPips is an independent third-party platform and does not guarantee profits. Deriv provides the underlying trading services.</p><small>© {new Date().getFullYear()} AlphaPips · Independent third-party platform integrated with Deriv.</small></div></footer>
        </> : <main className="ap-auth ap-wrap">
            <div className="ap-auth-context"><div className="ap-card ap-auth-art"><Artwork key={mode} kind={mode === 'login' ? 'login' : 'registration'}/>{mode === 'register' && <div className="ap-register-profile"><Artwork kind="step1"/></div>}</div><div className="ap-auth-description"><h1>{mode === 'login' ? 'Official Deriv Authorization' : 'Controlled Deriv Integration'}</h1><p>AlphaPips never requests or stores your Deriv password. Only authenticated Deriv sessions can proceed to the trading dashboard.</p></div></div>
            <section className="ap-card ap-auth-card" aria-label="Deriv authentication">
                <div className="ap-auth-tabs" role="group" aria-label="Authentication mode"><button type="button" aria-pressed={mode === 'login'} disabled={busy} onClick={() => changeMode('login')}>Login via Deriv</button><button type="button" aria-pressed={mode === 'register'} disabled={busy} onClick={() => changeMode('register')}>Register on Deriv</button></div>
                <h2>{mode === 'login' ? 'Welcome Back to AlphaPips' : 'Begin Your Trading Journey'}</h2>
                <p>{mode === 'login' ? 'Authorize your Deriv account via official OAuth 2.0 to access the AlphaPips dashboard.' : 'New accounts are created directly on Deriv’s official sign-up portal, then connected to AlphaPips.'}</p>
                <div className="ap-auth-list">{(mode === 'login' ? ['Official Deriv OAuth 2.0 authorization','No Deriv password requested or stored','Revoke API permissions on Deriv'] : ['Open the official Deriv sign-up flow','Verify your email and create your Deriv profile','Authorize AlphaPips to access tools']).map((item,i) => <div key={item}><span>{mode === 'login' ? '✓' : i + 1}</span>{item}</div>)}</div>
                {error && <p className="ap-error" role="alert">{error}</p>}
                <button type="button" className="ap-btn ap-btn--primary ap-auth-submit" onClick={() => void authorize()} disabled={busy}>{busy ? 'Connecting to Deriv…' : mode === 'login' ? 'Login with Deriv →' : 'Register with Deriv →'}</button>
                <button type="button" disabled={busy} className="ap-btn ap-btn--secondary" onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Create an Account' : 'Already have an account? Login'}</button>
                <small className="ap-auth-note">You will continue on Deriv's official authorization website.</small>
            </section>
        </main>}
    </div>;
}
