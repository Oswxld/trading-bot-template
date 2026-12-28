import { useEffect, useRef, useState, type MouseEvent, type SyntheticEvent } from 'react';
import { generateOAuthURL } from '@/components/shared';
import { preciousMarkup } from './preciousMarkup';
import './precious-landing.scss';

type Mode = 'home' | 'login' | 'register';
const view = () => window.matchMedia('(max-width: 850px)').matches ? 'mobile' : 'desktop';

export default function PreciousTradersLanding({ authError = false }: { authError?: boolean }) {
    const [mode, setMode] = useState<Mode>(authError ? 'login' : 'home');
    const [layout, setLayout] = useState<'mobile' | 'desktop'>(view);
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const [error, setError] = useState(authError ? 'Could not verify your Deriv session. Please sign in again.' : '');
    const root = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const media = window.matchMedia('(max-width: 850px)');
        const change = () => setLayout(view());
        media.addEventListener('change', change);
        return () => media.removeEventListener('change', change);
    }, []);
    useEffect(() => {
        if (authError) {
            setMode('login');
            setError('Could not verify your Deriv session. Please sign in again.');
        }
    }, [authError]);
    useEffect(() => { root.current?.scrollTo({ top: 0, behavior: 'auto' }); }, [mode, layout]);
    function closeDialogs() {
        root.current?.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach(d => d.close());
    }
    async function authorize(target: Mode) {
        if (busyRef.current) return;
        busyRef.current = true; setBusy(true); setError('');
        closeDialogs();
        try {
            const url = await generateOAuthURL(target === 'register' ? 'registration' : undefined);
            if (!url) throw new Error('OAuth unavailable');
            window.location.replace(url);
        } catch {
            setError('Could not connect to Deriv. Please try again on the production website.');
            busyRef.current = false; setBusy(false);
        }
    }
    function handleClick(e: MouseEvent<HTMLDivElement>) {
        const target = (e.target as Element).closest<HTMLElement>('[data-pt-action],a[href^="#"]');
        if (!target) return;
        e.preventDefault();
        if (busyRef.current) return;
        const action = target.dataset.ptAction;
        const [kind, value] = (action || '').split(':');
        if (kind === 'authorize' && (value === 'login' || value === 'register')) { void authorize(value); return; }
        if (kind === 'mode' && (value === 'home' || value === 'login' || value === 'register')) {
            closeDialogs(); setMode(value); setError(''); return;
        }
        if (kind === 'dialog') {
            closeDialogs();
            const dialog = document.getElementById(value);
            if (dialog instanceof HTMLDialogElement && root.current?.contains(dialog)) dialog.showModal();
            return;
        }
        if (kind === 'close') closeDialogs();
        const hash = target.getAttribute('href');
        if (hash && hash.length > 1) {
            closeDialogs();
            const section = document.getElementById(hash.slice(1));
            if (section && root.current?.contains(section)) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }
    function imageError(e: SyntheticEvent<HTMLDivElement>) {
        const img = e.target;
        if (img instanceof HTMLImageElement) img.classList.add('pt-unavailable');
    }
    return <div ref={root} className="pt-page" onClick={handleClick} onErrorCapture={imageError}>
        <div key={mode + layout} dangerouslySetInnerHTML={{ __html: preciousMarkup[`${mode}-${layout}`] }} />
        {(busy || error) && <div className="pt-notice" role={error ? 'alert' : 'status'}>
            {busy ? 'Connecting to Deriv…' : error}
        </div>}
    </div>;
}
