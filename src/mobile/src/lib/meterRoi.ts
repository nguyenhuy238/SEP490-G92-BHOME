export type MeterProfile =
  'mechanical-water' | 'digital-water' | 'mechanical-electricity' | 'digital-electricity';

export type MeterRoi = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };
export type Size = { width: number; height: number };

export const meterProfiles: Record<
  MeterProfile,
  { label: string; instruction: string; height: number }
> = {
  'mechanical-water': {
    label: 'Nước cơ',
    instruction: 'Căn cả dãy bánh số, kể cả ô đỏ, và đơn vị m³.',
    height: 24,
  },
  'digital-water': {
    label: 'Nước điện tử',
    instruction: 'Căn màn hình tổng chỉ số m³ và dấu thập phân, tránh lóa.',
    height: 36,
  },
  'mechanical-electricity': {
    label: 'Điện cơ',
    instruction: 'Căn cả dãy bánh số và đơn vị kWh, không cắt sát ô số.',
    height: 22,
  },
  'digital-electricity': {
    label: 'Điện – điện tử',
    instruction: 'Căn màn hình tổng chỉ số kWh, không lấy mã hoặc thông số khác.',
    height: 40,
  },
};

export function meterProfile(utilityType: number, display: number): MeterProfile | undefined {
  if (![0, 1].includes(utilityType) || ![0, 1].includes(display)) return undefined;
  return `${display === 0 ? 'mechanical' : 'digital'}-${utilityType === 0 ? 'electricity' : 'water'}`;
}

export function validImageSize(size?: Size): size is Size {
  return !!size && [size.width, size.height].every((n) => Number.isFinite(n) && n > 0);
}

// The Lab electricity guide is a fixed physical aspect ratio around the six
// wheels, not a tall box that includes the scale labels above/below. Other
// profiles and the Staff guide (no lab viewport argument) stay unchanged.
export function meterGuideFrame(profile: MeterProfile, labViewport?: Size): MeterRoi {
  const height =
    profile === 'mechanical-electricity' && validImageSize(labViewport)
      ? Math.max(0.05, Math.min(0.84, (0.84 * labViewport.width) / (4.5 * labViewport.height)))
      : meterProfiles[profile].height / 100;
  return { x: 0.08, y: (1 - height) / 2, width: 0.84, height };
}

export type MeterGuideSource = { kind: 'camera'; viewport: Size } | { kind: 'gallery' | 'demo' };

export function meterGuideRegion(
  profile: MeterProfile,
  image: Size,
  source: MeterGuideSource,
): MeterRoi | undefined {
  if (!validImageSize(image)) return undefined;
  if (source.kind !== 'camera') return meterGuideFrame(profile, image);
  const view = source.viewport;
  if (!validImageSize(view)) return undefined;
  const guide = meterGuideFrame(profile, view);
  // Camera preview uses centered cover. A still already cropped to the preview ratio
  // (iOS) naturally reduces to the same normalized frame. Final JPEG review is authoritative.
  const scale = Math.max(view.width / image.width, view.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  if (!validImageSize({ width, height })) return undefined;
  const region = {
    x: (guide.x * view.width + (width - view.width) / 2) / width,
    y: (guide.y * view.height + (height - view.height) / 2) / height,
    width: (guide.width * view.width) / width,
    height: (guide.height * view.height) / height,
  };
  // Respect the existing normalized ROI minimum instead of enlarging an invalid guide.
  if (
    ![region.x, region.y, region.width, region.height].every(Number.isFinite) ||
    region.x < 0 ||
    region.y < 0 ||
    region.x + region.width > 1 ||
    region.y + region.height > 1 ||
    region.width < 0.05 ||
    region.height < 0.05
  )
    return undefined;
  return region;
}

export function containedImage(view: Size, image: Size): MeterRoi | undefined {
  if (
    ![view.width, view.height, image.width, image.height].every((n) => Number.isFinite(n) && n > 0)
  )
    return undefined;
  const scale = Math.min(view.width / image.width, view.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return { x: (view.width - width) / 2, y: (view.height - height) / 2, width, height };
}

export function imagePoint(point: Point, bounds: MeterRoi): Point | undefined {
  const x = (point.x - bounds.x) / bounds.width;
  const y = (point.y - bounds.y) / bounds.height;
  if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) return undefined;
  return { x, y };
}

export function selectedRegion(a: Point, b: Point): MeterRoi | undefined {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const width = Math.abs(a.x - b.x);
  const height = Math.abs(a.y - b.y);
  if (
    ![x, y, width, height].every(Number.isFinite) ||
    x < 0 ||
    y < 0 ||
    x + width > 1 ||
    y + height > 1 ||
    width < 0.05 ||
    height < 0.05
  )
    return undefined;
  return { x, y, width, height };
}

export function meterRoiQuery(roi?: MeterRoi, decimalPlaces?: string): string {
  const query = new URLSearchParams();
  if (decimalPlaces !== undefined && /^[0-4]$/.test(decimalPlaces))
    query.set('decimalPlaces', decimalPlaces);
  if (roi) {
    query.set('roiX', String(roi.x));
    query.set('roiY', String(roi.y));
    query.set('roiWidth', String(roi.width));
    query.set('roiHeight', String(roi.height));
  }
  return query.size ? `?${query}` : '';
}
