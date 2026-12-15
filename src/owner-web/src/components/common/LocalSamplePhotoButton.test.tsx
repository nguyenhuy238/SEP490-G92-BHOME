import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalSamplePhotoButton } from './LocalSamplePhotoButton';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function localMode() {
  vi.stubEnv('DEV', true);
  vi.stubEnv('MODE', 'development');
  vi.stubGlobal('__BHOME_LOCAL_SAMPLE_PHOTOS__', true);
  vi.stubGlobal('location', { hostname: 'localhost' });
}

it('generates a small JPEG for the existing local file selection flow', () => {
  localMode();
  const select = vi.fn();
  render(<LocalSamplePhotoButton onSelect={select} />);
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh mẫu' }));
  expect(select).toHaveBeenCalledOnce();
  const file: File = select.mock.calls[0]![0];
  expect(file.name).toMatch(/^BHOME-DEV-TEST-.*\.jpg$/);
  expect(file.type).toBe('image/jpeg');
  expect(file.size).toBeGreaterThan(100);
  expect(file.size).toBeLessThan(5 * 1024 * 1024);
});

it.each(['remote proxy', 'release', 'remote page'])(
  'does not expose samples for %s',
  (caseName) => {
    localMode();
    if (caseName === 'remote proxy') vi.stubGlobal('__BHOME_LOCAL_SAMPLE_PHOTOS__', false);
    if (caseName === 'release') vi.stubEnv('DEV', false);
    if (caseName === 'remote page')
      vi.stubGlobal('location', { hostname: 'owner-staging.example.com' });
    render(<LocalSamplePhotoButton onSelect={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Tạo ảnh mẫu' })).toBeNull();
  },
);
