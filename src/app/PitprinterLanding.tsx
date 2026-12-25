import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import { communityChannels } from '@/pages/community/community-config';
import './pitprinter-landing.scss';

const art = '/pitprinter-landing/';
const tools = [
    ['layers', 'Bulk Trader', 'Queue and manage multiple Deriv positions simultaneously from one calm interface.'],
    ['tune', 'Custom Trader', 'Shape entry rules, stake sizing, and stop-limit guardrails to fit your plan.'],
    ['touch_app', 'Manual Trader', 'Execute direct trades with stake presets and clear contract previews.'],
    ['monitoring', 'Market Analysis', 'Inspect live tick momentum, volatility shifts, and price structure.'],
    ['radar', 'Matches Hunter', 'Explore last-digit frequency circles and synthetic market patterns.'],
    ['sensors', 'Signal Hub', 'Receive structured technical condition alerts in one focused feed.'],
    ['sync_alt', 'Copy Trading', 'Mirror authorized strategy providers with configurable stake and pause controls.'],
    ['precision_manufacturing', 'Automated Strategies', 'Run rule-based bots with execution logs and manual override.'],
];
const steps = [
    ['connect.webp', 'Connect your Deriv account', 'Sign in securely through official Deriv OAuth without sharing your password.'],
    ['configure.webp', 'Choose and configure your tools', 'Select manual, bulk, or automated modules and set your stake and loss limits.'],
    ['monitor.webp', 'Monitor and manage your trades', 'Follow active contracts in real time, pause strategies, and review logs.'],
];
const faqs = [
    ['How does PitPrinter connect to Deriv?', 'PitPrinter uses Deriv’s official OAuth 2.0 authorization flow. You sign in directly on Deriv and grant permissions; PitPrinter never sees your Deriv password.'],
    ['Can I test strategies on a Deriv Demo account first?', 'Yes. Once authorized, switch to your Deriv virtual demo account to test rules before trading live.'],
    ['Does PitPrinter guarantee trading profits?', 'No. PitPrinter provides execution, analysis, and automation tools. All trading involves risk and may result in loss of capital.'],
];
const sections = [['features', 'Features'], ['how-it-works', 'How It Works'], ['faq', 'FAQ']];
const icons: Record<string,string> = { layers:'▱',tune:'☷',touch_app:'☝',monitoring:'▥',radar:'◎',sensors:'◉',sync_alt:'⇄',precision_manufacturing:'⚙',bolt:'ϟ',verified_user:'✓',shield_lock:'◈',manage_accounts:'♙',check_circle:'✓',open_in_new:'↗' };
function Icon({ name }: { name: string }) { return <span className="pp-icon" aria-hidden="true">{icons[name] || '•'}</span>; }
function Logo() { return <><img src="/pitprinter-icon.webp" alt="" width="40" height="40" /><strong>PitPrinter</strong></>; }

export default function PitprinterLanding({ authError = false }: { authError?: boolean }) {
    const [auth, setAuth] = useState(authError);
    const [menu, setMenu] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(authError ? 'We could not verify your sign-in. Please try again.' : '');
    useEffect(() => { if (authError) { setAuth(true); setError('We could not verify your sign-in. Please try again.'); } }, [authError]);
    function openAuth() { setAuth(true); setMenu(false); setError(''); document.getElementById('pp-page')?.scrollTo({top:0}); }
    function home() { setAuth(false); setMenu(false); setError(''); document.getElementById('pp-page')?.scrollTo({top:0}); }
    function go(id: string) { setMenu(false); document.getElementById(id)?.scrollIntoView({behavior:'smooth'}); }
    async function authorize(register = false) {
        if (busy) return;
        setBusy(true); setError('');
        try {
            const url = await generateOAuthURL(register ? 'registration' : undefined);
            if (!url) throw new Error('OAuth URL unavailable');
            window.location.replace(url);
        } catch {
            setBusy(false); setError('Could not connect to Deriv. Please try again.');
        }
    }
    const primary = (label: string, onClick = openAuth) => <button type="button" className="pp-btn pp-primary" onClick={onClick}>{label}</button>;
    const secondary = (label: string, onClick = openAuth) => <button type="button" className="pp-btn pp-secondary" onClick={onClick}>{label}</button>;
    return <div className="pp-page" id="pp-page">
        {auth ? <main className="pp-auth">
            <div className="pp-auth-art pp-card"><img src={art+'authorization.webp'} alt="Clay illustration of secure trading connectivity" /><div className="pp-auth-info"><Icon name="verified_user"/><div><h2>Protected by Official Deriv OAuth</h2><p>PitPrinter never asks for your Deriv username or password. Authorization happens directly on Deriv’s official portal.</p></div></div></div>
            <section className="pp-auth-card pp-card">
                <div className="pp-auth-header"><button className="pp-brand" type="button" onClick={home}><Logo/></button><button type="button" className="pp-back" onClick={home} disabled={busy}>← Back to Home</button></div>
                <div className="pp-auth-mobile-art"><img src={art+'authorization.webp'} alt="Clay illustration of secure trading connectivity"/></div>
                <h1>Welcome to PitPrinter</h1><p className="pp-lead">Connect your Deriv account to access your trading tools, or open a new Deriv account.</p>
                <div className="pp-auth-list">{['Read account balance & active currency','Execute trades within your configured limits','Revoke access anytime from Deriv settings'].map(item=><div key={item}><Icon name="check_circle"/>{item}</div>)}</div>
                {error && <p className="pp-error" role="alert">{error}</p>}
                {busy && <p className="pp-status" role="status"><Icon name="open_in_new"/> Redirecting to official Deriv OAuth authorization…</p>}
                <button type="button" className="pp-btn pp-primary" disabled={busy} onClick={()=>void authorize()}><Icon name="bolt"/>{busy?'Connecting…':'Connect with Deriv'}</button>
                <button type="button" className="pp-btn pp-secondary" disabled={busy} onClick={()=>void authorize(true)}>Create a Deriv Account</button>
                <small className="pp-note">OAuth 2.0 authorization · Demo &amp; Real accounts supported</small>
            </section>
        </main> : <>
            <header className="pp-wrap pp-header"><div className="pp-nav pp-card"><button type="button" className="pp-brand" onClick={home}><Logo/></button><nav aria-label="Primary navigation">{sections.map(([id,label])=><button type="button" key={id} onClick={()=>go(id)}>{label}</button>)}</nav><div className="pp-nav-actions">{secondary('Login')}{primary('Get Started')}<button type="button" className="pp-menu" aria-label="Toggle menu" aria-expanded={menu} onClick={()=>setMenu(!menu)}>{menu?'×':'☰'}</button></div></div>
            {menu && <nav className="pp-mobile-nav pp-card" aria-label="Mobile navigation">{sections.map(([id,label])=><button type="button" key={id} onClick={()=>go(id)}>{label}</button>)}{secondary('Login')}</nav>}</header>
            <main className="pp-wrap">
                <section className="pp-hero"><div><span className="pp-pill"><span/>Official Deriv OAuth Integration</span><h1>Trade Smarter.<br/><em>Stay in Control.</em></h1><p className="pp-lead">A calm, tactile workspace for Deriv automation, digit analysis, and disciplined execution. Set your own rules, inspect live market rhythm, and stay in command of every contract.</p><div className="pp-actions">{primary('ϟ  Connect with Deriv')}{secondary('Create an Account')}</div></div><div className="pp-hero-art pp-card"><img src={art+'hero.webp'} alt="Sculpted clay trading workstation with candlestick charts and control dials"/><small>Illustrative trading workspace · Not live market data</small></div></section>
                <section className="pp-section" id="features"><div className="pp-heading"><h2>Eight Tactile Tools for Focused Trading</h2><p>Each module is crafted for a single clear job—combining manual precision, digit statistics, and rule-based automation without clutter.</p></div><div className="pp-tools">{tools.map(([icon,title,desc])=><article key={title} className="pp-card pp-tool"><Icon name={icon}/><h3>{title}</h3><p>{desc}</p></article>)}</div></section>
                <section className="pp-section" id="how-it-works"><div className="pp-heading"><h2>Three Simple Steps to Get Started</h2><p>Go from authorization to live monitoring—with demo testing available before real funds.</p></div><div className="pp-steps">{steps.map(([src,title,desc],i)=><article className="pp-card pp-step" key={title}><img src={art+src} alt={title}/><div><span className="pp-number">{i+1}</span><h3>{title}</h3></div><p>{desc}</p></article>)}</div></section>
                <section className="pp-section pp-security pp-card"><div className="pp-security-art"><img src={art+'shield.webp'} alt="Clay security shield with green padlock"/></div><div><h2>Built Around Security &amp; Account Control</h2><p>PitPrinter connects via official Deriv OAuth tokens. Your password stays with Deriv, and you can revoke access or switch between demo and real accounts.</p><div className="pp-security-list">{[['verified_user','Deriv OAuth','No password sharing.'],['shield_lock','Risk Limits','Configurable loss and stake controls.'],['manage_accounts','Full Control','Demo switching and token revocation.']].map(([icon,title,desc])=><div key={title}><Icon name={icon}/><span><strong>{title}</strong><small>{desc}</small></span></div>)}</div></div></section>
                <section id="faq" className="pp-section pp-faq"><div className="pp-heading"><h2>Frequently Asked Questions</h2><p>Clear answers on how PitPrinter connects with your Deriv account.</p></div>{faqs.map(([q,a])=><details className="pp-card" key={q}><summary>{q}</summary><p>{a}</p></details>)}</section>
                <section className="pp-cta pp-card"><h2>Your Trading. Your Rules.</h2><p>Connect your Deriv account with OAuth and explore PitPrinter’s sculpted trading toolkit at your own pace.</p><div className="pp-actions">{secondary('Login')}{primary('Get Started')}</div></section>
            </main>
            <footer className="pp-wrap pp-footer"><div><button className="pp-brand" type="button" onClick={home}><Logo/></button><nav aria-label="Footer navigation">{sections.map(([id,label])=><button type="button" key={id} onClick={()=>go(id)}>{label}</button>)}<button type="button" onClick={openAuth}>Login</button>{communityChannels.map(channel=><a key={channel.id} href={channel.href} target="_blank" rel="noopener noreferrer">{channel.title}</a>)}</nav></div><p><strong>Risk Disclaimer:</strong> PitPrinter is an independent third-party trading interface integrated with Deriv via OAuth. Trading synthetic indices and financial derivatives carries substantial risk of loss and is not suitable for every investor. Always trade responsibly within your own limits.</p></footer>
        </>}
    </div>;
}
