import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import RecoverySettings from '../components/recovery-settings';
import StakeSizingSettings from '../components/stake-sizing-settings';
import { defaultRecoveryConfig } from '../services/recovery-config';
import { defaultStakeSizing } from '../services/stake-sizing';

function SettingsHarness({ locked = false }: { locked?: boolean }) {
    const [recovery, setRecovery] = useState(defaultRecoveryConfig);
    const [sizing, setSizing] = useState(defaultStakeSizing);
    return <>
        <RecoverySettings value={recovery} onChange={setRecovery} locked={locked} executionReady />
        <StakeSizingSettings value={sizing} onChange={setSizing} locked={locked} recoveryEnabled={recovery.enabled} executionReady />
    </>;
}

const enableRecovery = () => fireEvent.click(screen.getByRole('switch', { name: 'Enable Recovery Strategy' }));
const openSizing = () => {
    const card = screen.getByText('Stake Sizing', { exact: true }).closest('details');
    if (!card) throw new Error('Stake sizing disclosure is missing');
    card.open = true;
};
const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });

describe('Advanced Analysis settings controls', () => {
    it('defaults to recovery disabled and opens the exact-contract editor when enabled', () => {
        render(<SettingsHarness />);
        expect(screen.getByRole('switch', { name: 'Enable Recovery Strategy' })).toHaveAttribute('aria-checked', 'false');
        enableRecovery();
        expect(screen.getByRole('switch', { name: 'Enable Recovery Strategy' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByLabelText('Recovery method')).toHaveValue('contract');
        expect(screen.getByLabelText('Selection behaviour')).toHaveValue('specific');
        expect(screen.getByLabelText('Contract', { exact: true })).toHaveValue('DIGITUNDER');
        expect(screen.getByRole('button', { name: '0' })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: '8' }));
        expect(screen.getByRole('button', { name: '8' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText('Under 8 · after 1 loss(es)')).toBeInTheDocument();
        change(screen.getByLabelText('Contract family'), 'matches');
        expect(screen.getByLabelText('Contract', { exact: true })).toHaveValue('DIGITMATCH');
        fireEvent.click(screen.getByRole('button', { name: '1' }));
        expect(screen.getByText('Matches 1 · after 1 loss(es)')).toBeInTheDocument();
        change(screen.getByLabelText('Contract family'), 'parity');
        expect(screen.queryByRole('group', { name: 'Recovery digit' })).not.toBeInTheDocument();
        change(screen.getByLabelText('Contract', { exact: true }), 'DIGITODD');
        expect(screen.getByText('Odd · after 1 loss(es)')).toBeInTheDocument();
    });

    it('edits and reorders a mixed-family recovery sequence without changing selected digits', () => {
        render(<SettingsHarness />);
        enableRecovery();
        change(screen.getByLabelText('Specific recovery behaviour'), 'sequence');
        expect(screen.getByText('Attempt 1 · Under 7')).toBeInTheDocument();
        expect(screen.getByText('Attempt 2 · Over 2')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '+ Add recovery contract' }));
        const third = screen.getByText('Attempt 3 · Under 7').closest('.ac-recovery-step') as HTMLElement;
        change(within(third).getByLabelText('Contract family'), 'matches');
        fireEvent.click(within(third).getByRole('button', { name: '1' }));
        fireEvent.click(screen.getByRole('button', { name: 'Move attempt 3 up' }));
        expect(screen.getByText('Attempt 2 · Matches 1')).toBeInTheDocument();
        expect(screen.getByText('Attempt 3 · Over 2')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Remove attempt 3' }));
        expect(screen.getByText('2 ordered contracts · after 1 loss(es)')).toBeInTheDocument();
        change(screen.getByLabelText('Exit recovery when'), 'net-recovered');
        expect(screen.getByLabelText('Exit recovery when')).toHaveValue('net-recovered');
    });

    it('keeps recovery exit reset unavailable until recovery is enabled and validates custom stakes', () => {
        render(<SettingsHarness />);
        openSizing();
        fireEvent.click(screen.getByRole('radio', { name: /Custom Sequence/ }));
        expect(screen.getByRole('option', { name: 'Recovery cycle ends successfully' })).toBeDisabled();
        enableRecovery();
        expect(screen.getByRole('option', { name: 'Recovery cycle ends successfully' })).toBeEnabled();
        change(screen.getByLabelText('Reset progression after'), 'recovery-exit');
        change(screen.getByLabelText('Stake 1', { exact: true }), '3');
        expect(screen.getByRole('alert')).toHaveTextContent('within the maximum stake');
        change(screen.getByLabelText('Maximum stake per contract'), '4');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Reset stake sizing' }));
        expect(screen.getByRole('radio', { name: /Fixed Stake/ })).toBeChecked();
    });

    it('locks advanced controls during a running or reconciling session', () => {
        const view = render(<SettingsHarness />);
        enableRecovery();
        openSizing();
        fireEvent.click(screen.getByRole('radio', { name: /Stake Multiplier/ }));
        view.rerender(<SettingsHarness locked />);
        expect(screen.getByRole('switch', { name: 'Enable Recovery Strategy' })).toBeDisabled();
        expect(screen.getByLabelText('Recovery method')).toBeDisabled();
        expect(screen.getByRole('button', { name: '8' })).toBeDisabled();
        expect(screen.getByLabelText('Loss multiplier')).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Reset stake sizing' })).toBeDisabled();
    });
});
