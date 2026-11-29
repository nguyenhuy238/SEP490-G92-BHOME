// The numeric scale is exclusively chart geometry. All exact labels remain server strings.
export function financeBarScale(values: (number | null)[]) {
  const magnitude = Math.max(0, ...values.map((v) => Math.abs(v ?? 0)));
  const signed = values.some((v) => v != null && v < 0);
  if (!magnitude) return { maximum: 0, signed: false, ticks: [0], divisor: 1, unit: 'đồng' };
  const power = 10 ** Math.floor(Math.log10(magnitude));
  const rounded = [1, 2, 2.5, 5, 10].find((v) => v * power >= magnitude) ?? 10;
  const maximum = rounded * power;
  const divisor = maximum >= 1e9 ? 1e9 : maximum >= 1e6 ? 1e6 : maximum >= 1e3 ? 1e3 : 1;
  return {
    maximum,
    signed,
    ticks: signed
      ? [-maximum, -maximum / 2, 0, maximum / 2, maximum]
      : [0, maximum / 4, maximum / 2, (maximum * 3) / 4, maximum],
    divisor,
    unit:
      divisor === 1e9
        ? 'tỷ đồng'
        : divisor === 1e6
          ? 'triệu đồng'
          : divisor === 1e3
            ? 'nghìn đồng'
            : 'đồng',
  };
}
