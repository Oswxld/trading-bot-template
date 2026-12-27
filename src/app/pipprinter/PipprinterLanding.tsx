import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './pipprinter-landing.scss';

type Mode = 'home' | 'login' | 'register';
const illustration = {
    "dashboard": "https://lh3.googleusercontent.com/aida/ALJJyrAfxHYvtG1OXzBenS1xmCxndQ42_7AvRvd9S9PqqD8s8h5eWAbrncWU_YXqb6qDdu-GVVv7PahEgyikje_SdsWOJt6b-9XQ0SN_pMTFB_tfxZoCSpjzJGyKeouUodZ_ivROu0EQ_qPXT5Jj8AJ9Qw92gqWsvpeXigwQrh4Tjr3Y3SWiiMzby7qGhUsJ1ZchLo00I_1wo5RaJz9s8K8LO8_VtTEpdzfCbo9Y6XXUvj74bKo-7N2UC8QWcC6MZnSMgRMTyZU",
    "showcase": "https://lh3.googleusercontent.com/aida/ALJJyrATQQR8v4RY4UmXPjDhJsDwJo52Mc_AQP4OchnXGB1MbKYdAb-mJJjRRoQv9MSRZAWfUy_dw7Unus_nxJiluL9DkQMK-HtSQasHwDM0HcDDC1bsGHuL7IkhlUvOMmZIMPdfsh8dFr0SB93Em1r90TKbY5uLBlr2z-1YSQF-C3hQKgBIGdeXOirFnXqD0Y3O9tz94am8IrI2xSpoQp0ziOJjOXlpX0pg99rKuWworgfbq822CBbEq2AKK1mRELdYZ85rucC1wAs",
    "step1": "https://lh3.googleusercontent.com/aida/ALJJyrDKyRENhCRvDPavxP54JXJ9OMfFhSEs7sgWS_VCagf2xcu0U2FSKzNpWW8ijotC_0nEJhKqfFk6h_I7R0aXiNsrn3lw8_MhTlpheEmebuh_cGredn_yziRZPmkS_wSZqsa4CA9dxVdn7m_KBxgjLIXKsv7m5s-NDPXNb_pfZHUiM9Ml4g00kc8sg39KhH7SD2E-lSetoTSRzZcUeZKwwtf-V8p1u_g6MreCrUrma17EPe7EvzF3cYH3hd-Pub-0coZV",
    "step2": "https://lh3.googleusercontent.com/aida/ALJJyrDrOPTqgnZYvIH5q_BX_orDLcMF6n4Z6TVAeUCSCznXAsc8wfUh9sohLab9weLKekIl7WPEvifpkUhZvWGzGzfgnQ-rYIoRLRg2NT740AIKHwRfa6trVgsPJGrKMC90G1Bj2ZnLh-rHw7i-sx-ZRklxjY_FlpX-5bBiEQnKr9Vc_Lfb1JhAUTewEJgo01vX6o6ymUsHOJH66khWpL5bANUx99AgCCPgSBJPHfeJI10hGpcxdk6yMrvHu_gUglRc",
    "step3": "https://lh3.googleusercontent.com/aida/ALJJyrB7e2dJJbGLG0UAU0-BuVEJwUzcSgA3vOLMo96LogD_dkT4IPx7FWuQGZX5GWSIYfe3AWJ7P9jDBrQMNnbqPA6ydlUtGw4BPzF5q4pzqwqbsOsly-VRBmBsq1CQRKT-On2Nqb4-iAPgQQeJ0ceDekMMoeeVp4CxR_-7v4xLH7wg0oeELl_xuk3W5P5zp_YTrrTpWxNTp9Oc8KhkOQ5Ds5xO48bLCe7U3r_W0zKOjNoF057qOGCnZUOiotF3CSCBDxpwMpOiowLo",
    "security": "https://lh3.googleusercontent.com/aida/ALJJyrCO2Fc8T7c2wHtmyD1_fWkZ27o_f-QqSgDscOp3XPcAyJ-GxM-Od_QZ8ZNPA1IncvmA9To2sAgaufpI40iSbUjlHuzG2j0jrAg8JyqdB-9JlRqkJkV4D38E73lm79zOWztqmrFHiSwPqxczacSTBfrvSneRmhDHmB8L6A2nbqQWplHi4nvhjW9f02tM0aaq2xP4PLzo62Gx5perwBQVeYiVlIQA-9XsVb4b2HaCUoN3Jxk7XFKhJpg0ncRjnbnilrvQSg",
    "cta": "https://lh3.googleusercontent.com/aida/ALJJyrD_6FsX5W1nTed5TC6RDZ9hUm26ppv-RuGMxRsSUNSDiAZpJwx3lum9Op5A_uYZLvqcZVInceojZ5X_OIgJ1XHrsNG64eV4RSENaZZi_yjvT1XIDAcgh4JNuwATgJrfFY7WyAJpk08quhE--fpprSCIGR10jD7hUGI-Z7X0yWT0S2rwP8FFvytaAwUdSrymr3XuaZRiWcwhGMmVqCd0JrOOff7QOvraOqd_8l8BW80N9UucQ5BExhZR1QYoLY6B_0PfKRz7JQ",
    "login": "https://lh3.googleusercontent.com/aida/ALJJyrAT2iWQj1F2pw_4j7AxIbj07U43NOnAYZaEv0Jiv7XiCy_3AWTqAOgs81_64Stqet3mK8W09kEx673Z2XJUZID5Jn9NpZ38Ewosc2YPv3eKQkPmyc3J-RUkjTrU5yTYE1z726lPD0AYkVrPikPK-1IO3g3jpK_tUAw4PLWwmF_V4QpULLEgddFYUqYfRumQ4gVXYB1JsXDNBH1em0XYzc8hMow36BGKqxUlFGOCDPmxO2a-ydk8khjIqFoB85h1",
    "registration": "https://lh3.googleusercontent.com/aida/ALJJyrBQkWNX3GveZkFPqoFBBiQ2Z8gsgJ8EA-JqbewCvelxynHptVwdQFC8m1rOJ6NN5adUpaWILTKHgFbIhGvUsNg7b_LBsGHL-7pdbPixHqSYTPVOyaQIjoQC9M7054Oy08dm1zKG4HjfhflkNbdqp_QRrgIliqd4iQLLoge_nW-QT1JJ6Gc5sgURhKya3thlEv1bu7WOcTc6RNrafVyJ_YME--63jTKy8Ad86ph28BLoZ_QJyPNFhYY1nthX0ZVOK_p3"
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
            <img src={illustration[kind]} alt={artworkAlt[kind]} referrerPolicy="no-referrer" onError={() => setFailed(true)} decoding="async" loading={['dashboard','login','registration'].includes(kind) ? 'eager' : 'lazy'} />}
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
