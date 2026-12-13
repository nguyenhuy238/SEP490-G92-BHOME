import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OwnerResidenceDashboard from './OwnerResidenceDashboard';
const mocks = vi.hoisted(() => ({ transport: vi.fn() }));
vi.mock('../../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ session: { roles: ['Owner'] } }),
}));
vi.mock('../../../services/config', () => ({ isMockMode: false }));
vi.mock('../../contracts/hooks/useContractsApi', () => ({
  useContractsApi: () => ({ transport: mocks.transport }),
}));
vi.mock('../../../components/common/OwnerSelectors', () => ({
  OwnerLocationPicker: () => null,
  OwnerRoomPicker: () => null,
}));
vi.mock('./OwnerResidenceRecord', () => ({
  OwnerResidenceRecord: ({
    contractId,
    residentId,
  }: {
    contractId: string;
    residentId: string;
  }) => (
    <div data-testid="record">
      {contractId}/{residentId}
    </div>
  ),
}));
const contractId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const residentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.transport.mockImplementation(async (path: string) => {
    if (path.includes('/owner?'))
      return {
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 20,
        businessDate: '2026-12-13',
        stats: {
          required: 0,
          pending: 0,
          inProgress: 0,
          awaitingConfirmation: 0,
          confirmed: 0,
          overdue: 0,
        },
      };
    return { contractId, residentId, residentLabel: 'Synthetic member' };
  });
});
afterEach(cleanup);
it('opens the exact authorized residence even when it is absent from the first queue page', async () => {
  render(
    <MemoryRouter
      initialEntries={[`/temporary-residence?contractId=${contractId}&residentId=${residentId}`]}
    >
      <OwnerResidenceDashboard />
    </MemoryRouter>,
  );
  expect(await screen.findByTestId('record')).toHaveTextContent(`${contractId}/${residentId}`);
  expect(mocks.transport).toHaveBeenCalledWith(
    `/api/v1/residence-tasks/${contractId}/${residentId}`,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(
    screen.getByRole('heading', { name: 'Theo dõi tạm trú', hidden: true }),
  ).toBeInTheDocument();
});
it('keeps the queue available and does not open another record on revoked access', async () => {
  mocks.transport.mockImplementation(async (path: string) => {
    if (!path.includes('/owner?')) throw { status: 404 };
    return {
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 20,
      businessDate: '2026-12-13',
      stats: {
        required: 0,
        pending: 0,
        inProgress: 0,
        awaitingConfirmation: 0,
        confirmed: 0,
        overdue: 0,
      },
    };
  });
  render(
    <MemoryRouter
      initialEntries={[`/temporary-residence?contractId=${contractId}&residentId=${residentId}`]}
    >
      <OwnerResidenceDashboard />
    </MemoryRouter>,
  );
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByTestId('record')).not.toBeInTheDocument();
});
