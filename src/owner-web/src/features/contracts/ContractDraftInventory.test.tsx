import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import {
  contractClient,
  type ContractRequest,
} from '../../../../../packages/client-core/src/contracts';
import { ContractDraftDialog } from './components/drafts/ContractDraftDialog';

function mount(kind: 'Main' | 'Holding', fail = false) {
  const request = vi.fn<ContractRequest>().mockImplementation(async (path) => {
    if (path.endsWith('/configuration'))
      return {
        template: { id: 'template', title: 'Mẫu thử', version: 1, available: true, fields: [] },
      } as never;
    if (path.endsWith('/preparation/accounts')) return [] as never;
    if (path.includes('/preparation'))
      return {
        locations: [{ id: 'location', label: 'Cơ sở thử' }],
        rooms: ['matched', 'pending', 'empty', 'conflict', 'staff-only', 'legacy', 'missing'].map(
          (id) => ({
            id,
            label: `Phòng ${id}`,
            locationId: 'location',
            status: 'Vacant',
            ownerInventoryConfirmed:
              fail || ['legacy', 'missing'].includes(id)
                ? undefined
                : ['matched', 'empty', 'conflict'].includes(id),
          }),
        ),
        residents: [],
        ownerSigners: [{ id: 'owner', label: 'Owner thử' }],
      } as never;
    throw new Error(`Unexpected path: ${path}`);
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ContractDraftDialog
        api={contractClient(request as ContractRequest)}
        ownerId="owner"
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
