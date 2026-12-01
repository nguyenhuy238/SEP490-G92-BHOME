import { describe, expect, it, vi } from 'vitest';
import {
  containedImage,
  imagePoint,
  meterProfile,
  meterRoiQuery,
  selectedRegion,
} from '../../../src/mobile/src/lib/meterRoi';
import { canUseMeterLab, meterLab } from '../../../src/mobile/src/services/meterLab';
import { meterService } from '../../../src/mobile/src/services/meterService';
import { MobileApi } from '../../../src/mobile/src/lib/api';

describe('meter OCR region', () => {
  it('maps all four task configurations', () => {
    expect([
      meterProfile(0, 0),
      meterProfile(0, 1),
      meterProfile(1, 0),
      meterProfile(1, 1),
    ]).toEqual([
      'mechanical-electricity',
      'digital-electricity',
      'mechanical-water',
      'digital-water',
    ]);
    expect(meterProfile(2, 0)).toBeUndefined();
  });
  it('maps the actual contained image and excludes letterboxing', () => {
    const bounds = containedImage({ width: 300, height: 300 }, { width: 1200, height: 600 })!;
    expect(bounds).toEqual({ x: 0, y: 75, width: 300, height: 150 });
    expect(imagePoint({ x: 150, y: 50 }, bounds)).toBeUndefined();
    const a = imagePoint({ x: 225, y: 187.5 }, bounds)!;
    const b = imagePoint({ x: 75, y: 112.5 }, bounds)!;
    expect(selectedRegion(a, b)).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    expect(selectedRegion(a, a)).toBeUndefined();
    expect(containedImage({ width: 0, height: 300 }, { width: 1200, height: 600 })).toBeUndefined();
  });
  it('passes only normalized ROI and retains original JPEG request bytes', async () => {
    const bytes = new Uint8Array([255, 216, 255, 217]);
    const region = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    const transport = vi.fn().mockResolvedValue(new Response('{}'));
    const api = new MobileApi(
      'https://example.invalid',
      () => 'synthetic',
      async () => undefined,
      () => {},
      transport,
    );
    await meterService(api).suggest('task', bytes, new AbortController().signal, region);
    expect(transport.mock.calls[0][0]).toBe(
      'https://example.invalid/api/v1/ocr/meter-tasks/task?roiX=0.25&roiY=0.25&roiWidth=0.5&roiHeight=0.5',
    );
    expect(transport.mock.calls[0][1].body).toBe(bytes);
    expect(meterRoiQuery()).toBe('');
  });
});

describe('anonymous meter lab', () => {
  it('requires local HTTPS and dev, including for direct service invocation', () => {
    expect(canUseMeterLab(true, 'https://localhost:7240')).toBe(true);
    expect(canUseMeterLab(true, 'https://192.168.1.5:7240')).toBe(true);
    expect(canUseMeterLab(false, 'https://localhost:7240')).toBe(false);
    for (const url of [
      'https://api-staging.103.146.23.157.sslip.io',
      'https://api.103.146.23.157.sslip.io',
      'https://localhost.example.com',
      'http://localhost:5240',
    ]) {
      expect(canUseMeterLab(true, url)).toBe(false);
      expect(() => meterLab(url, true)).toThrow();
    }
  });
  it('checks capability and sends anonymous typed request with ROI and precision', async () => {
    const result = { proposal: {}, rawProposal: {}, elapsedMilliseconds: 10 };
    const transport = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"available":true}'))
      .mockResolvedValueOnce(new Response(JSON.stringify(result)));
    const lab = meterLab('https://localhost:7240', true, transport);
    const signal = new AbortController().signal;
    expect(await lab.available(signal)).toEqual({ available: true });
    const bytes = new Uint8Array([255, 216, 255, 217]);
    expect(
      await lab.recognize('digital-water', bytes, signal, '2', {
        x: 0.1,
        y: 0.2,
        width: 0.6,
        height: 0.5,
      }),
    ).toEqual(result);
    expect(transport.mock.calls[1][0]).toBe(
      'https://localhost:7240/api/v1/ocr/meter-lab/digital-water?decimalPlaces=2&roiX=0.1&roiY=0.2&roiWidth=0.6&roiHeight=0.5',
    );
    const init = transport.mock.calls[1][1];
    expect(init.body).toBe(bytes);
    expect(new Headers(init.headers).has('Authorization')).toBe(false);
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
  });
});
