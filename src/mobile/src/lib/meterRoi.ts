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
