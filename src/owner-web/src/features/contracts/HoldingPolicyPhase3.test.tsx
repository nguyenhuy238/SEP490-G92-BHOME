import { expect, it, vi } from 'vitest';
import { holdingSettingsClient } from '../../../../../packages/client-core/src/holdingSettings';
import type { ContractRequest } from '../../../../../packages/client-core/src/contracts';

it('sends holding days without calculating a deposit or inventing a deadline', async () => {
  const request = vi.fn().mockResolvedValue({ holdingDeposit: '900000', expiresAt: null });
  const client = holdingSettingsClient(request as ContractRequest);
  const quote = await client.prepare('synthetic-room', undefined, 7);
  expect(request.mock.calls[0][0]).toBe(
    '/api/v1/contracts/holdings/preparation?roomId=synthetic-room&holdingDays=7',
  );
  expect(quote.holdingDeposit).toBe('900000');
  expect(quote.expiresAt).toBeNull();
});

it('keeps the legacy preparation request compatible', async () => {
  const request = vi.fn().mockResolvedValue({});
  await holdingSettingsClient(request as ContractRequest).prepare('synthetic-room');
  expect(request.mock.calls[0][0]).toBe(
    '/api/v1/contracts/holdings/preparation?roomId=synthetic-room',
  );
});

it('terms-only saves do not send dynamic defaults', async () => {
  const request = vi.fn().mockResolvedValue(undefined);
  await holdingSettingsClient(request as ContractRequest).save({
    terms: 'Synthetic terms',
    expectedVersion: 5,
  });
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    terms: 'Synthetic terms',
    expectedVersion: 5,
  });
});
