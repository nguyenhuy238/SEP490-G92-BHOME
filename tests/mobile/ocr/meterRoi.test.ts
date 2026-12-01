import { describe, expect, it, vi } from 'vitest';
import {
  containedImage,
  imagePoint,
  meterProfile,
  meterGuideFrame,
  meterGuideRegion,
  meterRoiQuery,
  selectedRegion,
} from '../../../src/mobile/src/lib/meterRoi';
import { canUseMeterLab, meterLab } from '../../../src/mobile/src/services/meterLab';
import { meterService } from '../../../src/mobile/src/services/meterService';
import { MobileApi } from '../../../src/mobile/src/lib/api';

describe('meter OCR region', () => {
  it.each([
    'mechanical-water',
    'digital-water',
    'mechanical-electricity',
    'digital-electricity',
  ] as const)('preserves the live guide on an already cropped still (%s)', (profile) => {
    const frame = meterGuideFrame(profile, { width: 400, height: 600 });
    const roi = meterGuideRegion(
      profile,
      { width: 800, height: 1200 },
      { kind: 'camera', viewport: { width: 400, height: 600 } },
    )!;
    for (const key of ['x', 'y', 'width', 'height'] as const)
      expect(roi[key]).toBeCloseTo(frame[key]);
    expect(meterGuideRegion(profile, { width: 1200, height: 800 }, { kind: 'gallery' })).toEqual(
      meterGuideFrame(profile, { width: 1200, height: 800 }),
    );
    expect(meterGuideRegion(profile, { width: 1200, height: 800 }, { kind: 'demo' })).toEqual(
      meterGuideFrame(profile, { width: 1200, height: 800 }),
    );
  });
  it('fits a six-wheel electrical Lab register while retaining the Staff guide', () => {
    const profile = 'mechanical-electricity';
    const viewport = { width: 400, height: 460 };
    const guide = meterGuideFrame(profile, viewport);
    expect((guide.width * viewport.width) / (guide.height * viewport.height)).toBeCloseTo(4.5);
    expect(guide.height).toBeLessThan(meterGuideFrame(profile).height);
    expect(meterGuideFrame(profile).height).toBe(0.22);
    const image = { width: 1200, height: 600 };
    const region = meterGuideRegion(profile, image, { kind: 'camera', viewport })!;
    expect((region.width * image.width) / (region.height * image.height)).toBeCloseTo(4.5);
    expect(region.x + region.width / 2).toBeCloseTo(0.5);
    expect(region.y + region.height / 2).toBeCloseTo(0.5);
  });
  it('projects center-cropped portrait and landscape previews into the actual still', () => {
    const portrait = meterGuideRegion(
      'digital-water',
      { width: 1200, height: 800 },
      { kind: 'camera', viewport: { width: 400, height: 600 } },
    )!;
    expect(portrait.x).toBeCloseTo(0.3133333333);
    expect(portrait.width).toBeCloseTo(0.3733333333);
    expect(portrait.y).toBeCloseTo(0.32);
    expect(portrait.height).toBeCloseTo(0.36);
    const landscape = meterGuideRegion(
      'digital-water',
      { width: 800, height: 1200 },
      { kind: 'camera', viewport: { width: 600, height: 400 } },
    )!;
    expect(landscape.x).toBeCloseTo(0.08);
    expect(landscape.width).toBeCloseTo(0.84);
    expect(landscape.y).toBeCloseTo(0.42);
    expect(landscape.height).toBeCloseTo(0.16);
  });
  it('fails closed for missing, invalid or unusably narrow image geometry', () => {
    expect(
      meterGuideRegion('digital-water', { width: 0, height: 600 }, { kind: 'gallery' }),
    ).toBeUndefined();
    expect(
      meterGuideRegion(
        'digital-water',
        { width: 1200, height: 600 },
        { kind: 'camera', viewport: { width: NaN, height: 500 } },
      ),
    ).toBeUndefined();
    expect(
      meterGuideRegion(
        'digital-water',
        { width: 1200, height: 600 },
        { kind: 'camera', viewport: { width: 0, height: 500 } },
      ),
    ).toBeUndefined();
    expect(
      meterGuideRegion(
        'digital-water',
        { width: 12000, height: 60 },
        { kind: 'camera', viewport: { width: 400, height: 500 } },
      ),
    ).toBeUndefined();
  });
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
