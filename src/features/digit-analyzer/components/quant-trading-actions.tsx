import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

type BarPosition = { left: number; width: number; bottom: number };

/** One set of controls, projected above mobile browser/navigation chrome.
 * A hidden/unmounted analysis tab never owns a floating action bar.
 */
export default function QuantTradingActions({ children, visible = true, mobileOnly = false }: { children: ReactNode; visible?: boolean; mobileOnly?: boolean }) {
    const anchor = useRef<HTMLDivElement>(null);
    const [position, setPosition] = useState<BarPosition | null>(null);
    useEffect(() => {
        if (!visible) { setPosition(null); return; }
        const host = anchor.current?.closest('.digit-analyzer');
        if (!host) return;
        let frame = 0;
        const update = () => {
            const rect = host.getBoundingClientRect();
            const v = window.visualViewport;
            const width = v?.width || window.innerWidth;
            const visibleBottom = (v?.offsetTop || 0) + (v?.height || window.innerHeight);
            const left = Math.max(rect.left, v?.offsetLeft || 0) + 8;
            const right = Math.min(rect.right, (v?.offsetLeft || 0) + width) - 8;
            const bottom = Math.min(rect.bottom, visibleBottom);
            const next = window.innerWidth <= 750 && right-left > 160 && rect.height > 100 &&
                host.getClientRects().length > 0 && bottom > Math.max(rect.top, v?.offsetTop || 0) + 90
                ? { left, width: right-left, bottom: Math.max(0,window.innerHeight-bottom)+16 } : null;
            setPosition(prev => prev?.left === next?.left && prev?.width === next?.width && prev?.bottom === next?.bottom ? prev : next);
        };
        const schedule = () => { cancelAnimationFrame(frame); frame=requestAnimationFrame(update); };
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
        observer?.observe(host);
        const viewport = window.visualViewport;
        window.addEventListener('resize', schedule);
        window.addEventListener('scroll', schedule, true);
        viewport?.addEventListener('resize',schedule);
        viewport?.addEventListener('scroll',schedule);
        update();
        return () => {
            cancelAnimationFrame(frame); observer?.disconnect();
            window.removeEventListener('resize',schedule); window.removeEventListener('scroll',schedule,true);
            viewport?.removeEventListener('resize',schedule); viewport?.removeEventListener('scroll',schedule);
        };
    }, [visible]);
    if (!visible) return null;
    return <div ref={anchor} className={'quant-action-anchor'+(mobileOnly?' ac-mobile-dock-anchor':'')}>
        {position ? createPortal(<div className={'quant-floating-actions'+(mobileOnly?' ac-mobile-dock':'')} style={position} aria-label='Trading actions'>{children}</div>,document.body)
            : mobileOnly ? <div className='ac-mobile-inline-fallback' aria-label='Trading actions'>{children}</div> : <div className='digit-analyzer__auto-actions quant-actions' aria-label='Trading actions'>{children}</div>}
    </div>;
}
