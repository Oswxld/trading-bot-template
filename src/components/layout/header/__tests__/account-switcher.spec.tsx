import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AccountSwitcher from '../account-switcher';

const mockCheckAndRegenerateWebSocket = jest.fn();

const mockAccountList = [
    { loginid: 'CR123', currency: 'USD', balance: 100, is_virtual: 0 },
    { loginid: 'VRTC456', currency: 'USD', balance: 9992.15, is_virtual: 1 },
];

jest.mock('@/hooks/useApiBase', () => ({
    useApiBase: jest.fn(() => ({
        accountList: mockAccountList,
        activeLoginid: 'CR123',
    })),
}));

jest.mock('@/hooks/useStore', () => ({
    useStore: jest.fn(() => ({
        client: { checkAndRegenerateWebSocket: mockCheckAndRegenerateWebSocket },
        run_panel: { is_running: false },
    })),
}));

jest.mock('@/services/admin-test-kit', () => ({
    isAdminTestActive: jest.fn(() => false),
    switchAdminTestAccount: jest.fn(),
    TEST_REAL_ID: 'CR_ADMIN_TEST',
    TEST_DEMO_ID: 'VRTC_ADMIN_TEST',
}));

jest.mock('@/hooks/useLogout', () => ({
    useLogout: jest.fn(() => jest.fn()),
}));

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({
    api_base: { is_running: false, switchAccount: jest.fn(async () => 'ok') },
}));

jest.mock('@deriv-com/translations', () => ({
    Localize: ({ i18n_default_text }: { i18n_default_text: string }) => <span>{i18n_default_text}</span>,
}));

jest.mock('@/components/shared', () => ({
    addComma: (val: string) => val,
    getCurrencyDisplayCode: (c: string) => c,
    getDecimalPlaces: () => 2,
}));

jest.mock('@/utils/account-helpers', () => ({
    isDemoAccount: (loginid: string) => loginid.startsWith('VR'),
}));

jest.mock('@/components/shared_ui/text', () => ({
    __esModule: true,
    default: ({ children, className }: { children: React.ReactNode; className?: string }) => (
        <span className={className}>{children}</span>
    ),
}));

jest.mock('../account-info-wrapper', () => ({
    __esModule: true,
    default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const mockActiveAccount = {
    loginid: 'CR123',
    currency: 'USD',
    balance: '100.00',
    isVirtual: false,
    isActive: true,
    currencyLabel: 'USD',
    icon: null,
};

describe('AccountSwitcher', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        require('@/services/admin-test-kit').isAdminTestActive.mockReturnValue(false);
        // Reset module mocks to defaults
        const { useApiBase } = require('@/hooks/useApiBase');
        useApiBase.mockReturnValue({ accountList: mockAccountList, activeLoginid: 'CR123' });
        const { useStore } = require('@/hooks/useStore');
        useStore.mockReturnValue({
            client: { checkAndRegenerateWebSocket: mockCheckAndRegenerateWebSocket },
            run_panel: { is_running: false },
        });
        require('@/external/bot-skeleton/services/api/api-base').api_base.is_running = false;
    });

    it('returns null when activeAccount is not provided', () => {
        const { container } = render(<AccountSwitcher activeAccount={undefined} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('renders active account type and balance', () => {
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        expect(screen.getByText('Real account')).toBeInTheDocument();
        expect(screen.getByTestId('dt_balance')).toHaveTextContent('100.00 USD');
    });

    it('labels simulated balances visibly in both the header and account dropdown', () => {
        require('@/services/admin-test-kit').isAdminTestActive.mockReturnValue(true);
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        expect(screen.getByText('Simulated Real')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('dt_acc_info'));
        expect(screen.getByText('Simulated Demo')).toBeInTheDocument();
        expect(screen.getAllByText('Simulated Real')).toHaveLength(2);
        expect(screen.queryByText('Real account')).not.toBeInTheDocument();
    });

    it('labels a simulated demo account even before simulator synchronization is ready', () => {
        render(<AccountSwitcher activeAccount={{ ...mockActiveAccount, loginid: 'VRTC_ADMIN_TEST', isVirtual: true }} />);
        expect(screen.getByText('Simulated Demo')).toBeInTheDocument();
    });

    it('keeps genuine demo account labeling unchanged', () => {
        render(<AccountSwitcher activeAccount={{ ...mockActiveAccount, loginid: 'VRTC456', isVirtual: true }} />);
        expect(screen.getByText('Demo account')).toBeInTheDocument();
        expect(screen.queryByText('Simulated Demo')).not.toBeInTheDocument();
    });

    it('opens dropdown on click when multiple accounts exist', () => {
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        fireEvent.click(screen.getByTestId('dt_acc_info'));
        expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('does not open dropdown when bot is running via run_panel', () => {
        const { useStore } = require('@/hooks/useStore');
        useStore.mockReturnValue({
            client: { checkAndRegenerateWebSocket: mockCheckAndRegenerateWebSocket },
            run_panel: { is_running: true },
        });
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        fireEvent.click(screen.getByTestId('dt_acc_info'));
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('does not open dropdown when api_base.is_running is true', () => {
        require('@/external/bot-skeleton/services/api/api-base').api_base.is_running = true;
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        fireEvent.click(screen.getByTestId('dt_acc_info'));
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('opens dropdown with a single account', () => {
        const { useApiBase } = require('@/hooks/useApiBase');
        useApiBase.mockReturnValue({
            accountList: [{ loginid: 'CR123', currency: 'USD', balance: 100, is_virtual: 0 }],
            activeLoginid: 'CR123',
        });
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        fireEvent.click(screen.getByTestId('dt_acc_info'));
        expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('closes dropdown on outside click', () => {
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        fireEvent.click(screen.getByTestId('dt_acc_info'));
        expect(screen.getByRole('listbox')).toBeInTheDocument();
        fireEvent.mouseDown(document.body);
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('closes dropdown on Escape key', () => {
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        fireEvent.click(screen.getByTestId('dt_acc_info'));
        expect(screen.getByRole('listbox')).toBeInTheDocument();
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('delegates selection without writing an unverified login or resetting the connection', async () => {
        const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        fireEvent.click(screen.getByTestId('dt_acc_info'));
        const options = screen.getAllByRole('option');
        const inactiveOption = options.find(o => o.getAttribute('aria-selected') === 'false');
        if (inactiveOption) fireEvent.click(inactiveOption);
        await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
        expect(require('@/external/bot-skeleton/services/api/api-base').api_base.switchAccount)
            .toHaveBeenCalledWith('VRTC456', expect.any(Function));
        expect(setItemSpy).not.toHaveBeenCalledWith('active_loginid', 'VRTC456');
        expect(mockCheckAndRegenerateWebSocket).not.toHaveBeenCalled();
        setItemSpy.mockRestore();
    });

    it('does not call checkAndRegenerateWebSocket when clicking the already-active account', () => {
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        fireEvent.click(screen.getByTestId('dt_acc_info'));
        const options = screen.getAllByRole('option');
        const activeOption = options.find(o => o.getAttribute('aria-selected') === 'true');
        if (activeOption) fireEvent.click(activeOption);
        expect(mockCheckAndRegenerateWebSocket).not.toHaveBeenCalled();
    });

    it('sorts active account to the top of the list', () => {
        const { useApiBase } = require('@/hooks/useApiBase');
        useApiBase.mockReturnValue({
            accountList: [
                { loginid: 'VRTC456', currency: 'USD', balance: 9992.15, is_virtual: 1 },
                { loginid: 'CR123', currency: 'USD', balance: 100, is_virtual: 0 },
            ],
            activeLoginid: 'CR123',
        });
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        fireEvent.click(screen.getByTestId('dt_acc_info'));
        const options = screen.getAllByRole('option');
        expect(options[0].getAttribute('aria-selected')).toBe('true');
    });

    it('trigger has correct ARIA attributes', () => {
        render(<AccountSwitcher activeAccount={mockActiveAccount} />);
        const trigger = screen.getByTestId('dt_acc_info');
        expect(trigger).toHaveAttribute('role', 'button');
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
        expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
        fireEvent.click(trigger);
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
    });
});
