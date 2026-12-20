import {useEffect} from 'react';

// Match the visible mobile browser viewport, including keyboard and browser
// chrome changes. Never alter the global application's layout.
export function useManualViewport(ref){
    useEffect(()=>{
        const node=ref.current;
        if(!node)return;
        const media=window.matchMedia?.('(max-width:1023px)');
        const viewport=window.visualViewport;
        const update=()=>{
            if(!media?.matches){node.style.removeProperty('--mt-visible-height');return;}
            const top=node.getBoundingClientRect().top;
            const offset=viewport?.offsetTop||0;
            const bottom=offset+(viewport?.height||window.innerHeight);
            const height=Math.max(0,Math.floor(bottom-Math.max(top,offset)));
            if(height>0)node.style.setProperty('--mt-visible-height',height+'px');
            else node.style.removeProperty('--mt-visible-height');
        };
        update();
        window.addEventListener('resize',update);
        viewport?.addEventListener('resize',update);
        viewport?.addEventListener('scroll',update);
        media?.addEventListener?.('change',update);
        const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(update):null;
        if(node.parentElement)observer?.observe(node.parentElement);
        return()=>{
            window.removeEventListener('resize',update);
            viewport?.removeEventListener('resize',update);
            viewport?.removeEventListener('scroll',update);
            media?.removeEventListener?.('change',update);
            observer?.disconnect();
            node.style.removeProperty('--mt-visible-height');
        };
    },[ref]);
}
