import { useCallback, useLayoutEffect, useRef } from 'react';

export type WorkspaceSession = {
    locked: boolean;
    running: boolean;
    canStop: boolean;
    stop: () => void;
};
export const IDLE_WORKSPACE_SESSION: WorkspaceSession = {
    locked: false, running: false, canStop: false, stop: () => {},
};

// The child owns the run, preflight and settlement state. The parent only
// mirrors status and calls the same Stop handler; it cannot start a purchase.
export function useWorkspaceSession(
    report: ((state: WorkspaceSession) => void) | undefined,
    locked: boolean,
    running: boolean,
    canStop: boolean,
    stop: () => void
) {
    const stopRef = useRef(stop);
    useLayoutEffect(() => { stopRef.current = stop; }, [stop]);
    const requestStop = useCallback(() => stopRef.current(), []);
    useLayoutEffect(() => {
        report?.({ locked, running, canStop, stop: requestStop });
    }, [report, locked, running, canStop, requestStop]);
    useLayoutEffect(() => () => report?.(IDLE_WORKSPACE_SESSION), [report]);
}
