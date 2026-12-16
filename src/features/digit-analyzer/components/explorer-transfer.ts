export type ExplorerFamily = 'parity' | 'over-under' | 'matches';
export type ExplorerTransfer = { family: 'over-under' | 'matches'; key: string; barrier: number; symbol: string };
export function validExplorerTransfer(selection: ExplorerTransfer | null | undefined, family: 'over-under' | 'matches', symbol: string): selection is ExplorerTransfer {
    if (!selection || selection.family !== family || selection.symbol !== symbol || !symbol || !Number.isInteger(selection.barrier) || selection.barrier < 0 || selection.barrier > 9) return false;
    const d = selection.barrier;
    return family === 'matches'
        ? selection.key === 'match:' + d || selection.key === 'differ:' + d
        : (d < 9 && selection.key === 'over:' + d) || (d > 0 && selection.key === 'under:' + d);
}
