import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import {
  contractClient,
  type ContractRequest,
} from '../../../../../packages/client-core/src/contracts';
import { ContractDraftDialog } from './components/drafts/ContractDraftDialog';

const holdingIds = {
  room: '00000000-0000-4000-8000-000000000001',
  location: '00000000-0000-4000-8000-000000000002',
  owner: '00000000-0000-4000-8000-000000000003',
  resident: '00000000-0000-4000-8000-000000000004',
};

function mount(kind: 'Main' | 'Holding', fail = false, configured = false, templateError?: string) {
  const ownerId = configured ? holdingIds.owner : 'owner';
  const locationId = configured ? holdingIds.location : 'location';
  const request = vi.fn<ContractRequest>().mockImplementation(async (path, init) => {
    if (configured && path === '/api/v1/contracts/holdings' && init?.method === 'POST') {
      if (templateError) throw { code: `contract_template_${templateError}`, status: 409 };
      return { id: 'created-holding' } as never;
    }
    if (configured && path.includes('/holdings/preparation?')) {
      const days = Number(
        new URL(path, 'https://example.invalid').searchParams.get('holdingDays') ?? 15,
      );
      return {
        roomId: holdingIds.room,
        locationId,
        roomNumber: 'pending',
        settingsVersion: 3,
        holdingMonths: 1,
        startDate: '2026-12-05',
        endDate: '2027-01-05',
        expiresAt: '2026-12-20T17:00:00Z',
        monthlyRent: '3000000',
        holdingDeposit: String(Math.max(600000, 50000 * days)),
        terms: 'Điều khoản giữ chỗ',
        holdingDays: days,
        maxHoldingDays: 15,
        minDepositPercent: 20,
        dailyDepositPercent: 50,
        paymentDeadlineHours: 24,
        minDepositAmount: '600000',
        dailyDepositAmount: String(50000 * days),
        expectedSecurityDeposit: '3000000',
        remainingSecurityDeposit: String(3000000 - Math.max(600000, 50000 * days)),
        isLegacyPolicy: false,
      } as never;
    }
    if (path.endsWith('/configuration'))
      return {
        template: { id: 'template', title: 'Mẫu thử', version: 1, available: true, fields: [] },
      } as never;
    if (path.endsWith('/preparation/accounts')) return [] as never;
    if (path.includes('/preparation'))
      return {
        locations: [{ id: locationId, label: 'Cơ sở thử' }],
        rooms: ['matched', 'pending', 'empty', 'conflict', 'staff-only', 'legacy', 'missing'].map(
          (id) => ({
            id: configured && id === 'pending' ? holdingIds.room : id,
            label: `Phòng ${id}`,
            locationId,
            status: 'Vacant',
            ownerInventoryConfirmed:
              fail || ['legacy', 'missing'].includes(id)
                ? undefined
                : ['matched', 'empty', 'conflict'].includes(id),
          }),
        ),
        residents: configured
          ? [
              {
                id: holdingIds.resident,
                label: 'Người giữ chỗ thử',
                roomId: holdingIds.room,
                verified: true,
                residentType: 'Representative',
                tenantUserId: null,
              },
            ]
          : [],
        ownerSigners: [{ id: ownerId, label: 'Owner thử' }],
      } as never;
    throw new Error(`Unexpected path: ${path}`);
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ContractDraftDialog
        api={contractClient(request as ContractRequest)}
        ownerId={ownerId}
        kind={kind}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return request;
}

async function chooseLocation() {
  const next = await screen.findByRole('button', { name: 'Tiếp theo' });
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Cơ sở' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Cơ sở thử' }));
}

it('gates only rental rooms using the same preparation eligibility as Staff', async () => {
  const request = mount('Main');
  await chooseLocation();
  expect(await screen.findByText(/Chưa xác minh được kết quả kiểm kê/)).toBeVisible();
  const room = screen.getByRole('combobox', { name: 'Phòng sẵn sàng' });
  await waitFor(() => expect(room).not.toHaveAttribute('aria-disabled', 'true'));
  expect(screen.getByRole('button', { name: 'Tiếp theo' })).toBeDisabled();
  fireEvent.mouseDown(room);
  expect(await screen.findByRole('option', { name: 'Phòng matched' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  expect(screen.getByRole('option', { name: 'Phòng empty' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  expect(screen.getByRole('option', { name: 'Phòng conflict' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  for (const id of ['pending', 'staff-only']) {
    expect(
      screen.getByRole('option', { name: `Phòng ${id} — Chưa xác nhận kiểm kê` }),
    ).toHaveAttribute('aria-disabled', 'true');
  }
  for (const id of ['legacy', 'missing']) {
    expect(
      screen.getByRole('option', { name: `Phòng ${id} — Chưa xác minh được kiểm kê` }),
    ).toHaveAttribute('aria-disabled', 'true');
  }
  fireEvent.click(screen.getByRole('option', { name: 'Phòng empty' }));
  expect(screen.getByRole('button', { name: 'Tiếp theo' })).toBeEnabled();
  expect(
    request.mock.calls
      .filter(([path]) => path.includes('/room-inventory-review'))
      .map(([path]) => path),
  ).toEqual([]);
});

it.each(['placeholder_data_required', 'document_data_conflict'])(
  'keeps Holding selections after runtime %s without navigating away',
  async (code) => {
    mount('Holding', true, true, code);
    await chooseLocation();
    const room = screen.getByRole('combobox', { name: 'Phòng sẵn sàng' });
    await waitFor(() => expect(room).not.toHaveAttribute('aria-disabled', 'true'));
    fireEvent.mouseDown(room);
    fireEvent.click(await screen.findByRole('option', { name: 'Phòng pending' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Người giữ chỗ thử' }));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Người đại diện' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Người giữ chỗ thử' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
    await screen.findByText(/Tiền giữ chỗ: 750\.000/);
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('alert')
          .some((e) =>
            e.textContent?.includes(
              code === 'placeholder_data_required'
                ? 'chưa có dữ liệu đã chốt'
                : 'không phù hợp với dữ liệu',
            ),
          ),
      ).toBe(true),
    );
    expect(screen.getByRole('combobox', { name: 'Số ngày giữ chỗ' })).toHaveTextContent('15 ngày');
    expect(screen.getByText(/Tiền giữ chỗ: 750\.000/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled();
  },
);

it('allows holding rooms regardless of inventory and never loads the review', async () => {
  const request = mount('Holding', true);
  await chooseLocation();
  const room = screen.getByRole('combobox', { name: 'Phòng sẵn sàng' });
  await waitFor(() => expect(room).not.toHaveAttribute('aria-disabled', 'true'));
  fireEvent.mouseDown(room);
  expect(await screen.findByRole('option', { name: 'Phòng pending' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  fireEvent.click(screen.getByRole('option', { name: 'Phòng pending' }));
  expect(screen.getByRole('button', { name: 'Tiếp theo' })).toBeEnabled();
  expect(screen.queryByText(/Chưa xác minh được kết quả kiểm kê/)).toBeNull();
  expect(request.mock.calls.some(([path]) => path.includes('/room-inventory-review'))).toBe(false);
});

it('fails closed for rentals with an older or missing inventory response', async () => {
  mount('Main', true);
  await chooseLocation();
  expect(await screen.findByText(/Chưa xác minh được kết quả kiểm kê/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Tiếp theo' })).toBeDisabled();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Phòng sẵn sàng' }));
  expect(
    await screen.findByRole('option', { name: 'Phòng matched — Chưa xác minh được kiểm kê' }),
  ).toHaveAttribute('aria-disabled', 'true');
});

it('creates a configured Holding directly with a verified person before Tenant account creation', async () => {
  const request = mount('Holding', true, true);
  await chooseLocation();
  const room = screen.getByRole('combobox', { name: 'Phòng sẵn sàng' });
  await waitFor(() => expect(room).not.toHaveAttribute('aria-disabled', 'true'));
  fireEvent.mouseDown(room);
  fireEvent.click(await screen.findByRole('option', { name: 'Phòng pending' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Người giữ chỗ thử' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Người đại diện' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Người giữ chỗ thử' }));
  expect(screen.getByText(/chưa cần tài khoản Tenant/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  expect(await screen.findByText(/Tiền giữ chỗ: 750\.000/)).toBeVisible();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Số ngày giữ chỗ' }));
  fireEvent.click(await screen.findByRole('option', { name: '13 ngày' }));
  expect(await screen.findByText(/Tiền giữ chỗ: 650\.000/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));
  await waitFor(() => {
    const call = request.mock.calls.find(
      ([path, init]) => path === '/api/v1/contracts/holdings' && init?.method === 'POST',
    );
    expect(call).toBeDefined();
    expect(JSON.parse(String(call![1]?.body))).toMatchObject({
      roomId: holdingIds.room,
      representativeResidentId: holdingIds.resident,
      tenantUserId: null,
      residentIds: [holdingIds.resident],
      holdingDays: 13,
      holdingDeposit: '650000',
      previewMonthlyRent: '3000000',
      settingsVersion: 3,
    });
  });
});
