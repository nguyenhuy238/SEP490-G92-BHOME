export interface InventoryObservation {
  checked: boolean;
  quantity?: number;
  verifiedQuantity?: number | null;
  unit?: string | null;
  inherited?: boolean;
  condition?: string;
  note?: string | null;
  incidentId?: string | null;
  incidentStatus?: string | null;
  incidentRecheckRequired?: boolean;
  recheckedIncidentId?: string | null;
}

export function needsIncidentRecheck(item: InventoryObservation) {
  return item.incidentRecheckRequired === true;
}

export function isInventoryChecked(item: InventoryObservation) {
  return item.checked && !needsIncidentRecheck(item);
}

export function requiresHandoverException(item: InventoryObservation) {
  const actual = previousInventoryQuantity(item);
  return (
    needsIncidentRecheck(item) ||
    (!!item.incidentId && item.incidentStatus !== 'Resolved') ||
    (item.checked &&
      (['Missing', 'Damaged', 'NotAccessible'].includes(item.condition ?? '') ||
        (actual != null && item.quantity != null && actual < item.quantity)))
  );
}

// Mirror the report's count rules: inherited evidence and the legacy Intact
// assertion confirm the configured amount; other legacy conditions are unknown.
export function handedOverQuantity(item: InventoryObservation): number | null {
  if (!isInventoryChecked(item)) return null;
  return previousInventoryQuantity(item);
}

// Pending recheck preserves the original observation, not a new attestation.
export function previousInventoryQuantity(item: InventoryObservation): number | null {
  if (!item.checked || item.quantity == null) return null;
  if (
    item.verifiedQuantity != null &&
    Number.isInteger(item.verifiedQuantity) &&
    item.verifiedQuantity >= 0 &&
    item.verifiedQuantity <= item.quantity
  )
    return item.verifiedQuantity;
  if (item.quantity === 0 || item.inherited || item.condition === 'Intact') return item.quantity;
  return null;
}

export function hasInventoryIssue(item: InventoryObservation) {
  const actual = handedOverQuantity(item);
  return (
    needsIncidentRecheck(item) ||
    ['Missing', 'Damaged', 'NotAccessible'].includes(item.condition ?? '') ||
    (!!item.incidentId && item.incidentStatus !== 'Resolved') ||
    (item.checked && (item.quantity ?? 0) > 0 && !item.inherited && actual == null) ||
    (actual != null && item.quantity != null && actual < item.quantity)
  );
}

export function isConfirmedIntact(item: InventoryObservation) {
  return (
    isInventoryChecked(item) &&
    !hasInventoryIssue(item) &&
    (item.condition === 'Intact' || item.quantity === 0)
  );
}

export function inventoryQuantityFacts(items: readonly InventoryObservation[]) {
  const missing = new Map<string, number>();
  let missingItems = 0;
  let damagedItems = 0;
  let unknownItems = 0;
  for (const item of items) {
    if (!isInventoryChecked(item) || item.quantity == null || item.quantity === 0) continue;
    const actual = handedOverQuantity(item);
    if (item.condition === 'Damaged') damagedItems++;
    if (item.condition === 'Missing' || (actual != null && actual < item.quantity)) missingItems++;
    if (actual == null) unknownItems++;
    else if (actual < item.quantity) {
      const unit = item.unit?.trim().toLocaleLowerCase('vi') || '(chưa khai báo ĐVT)';
      missing.set(unit, (missing.get(unit) ?? 0) + item.quantity - actual);
    }
  }
  const missingQuantity = [...missing]
    .map(([unit, count]) => `${count.toLocaleString('vi-VN')} ${unit}`)
    .join('; ');
  const summary = [
    missingItems
      ? `${missingItems} mục thiếu${missingQuantity ? ` (${missingQuantity} xác định thiếu)` : ''}`
      : null,
    damagedItems ? `${damagedItems} mục hư hỏng` : null,
    unknownItems ? `${unknownItems} mục chưa xác định số lượng` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return { missingItems, damagedItems, unknownItems, summary };
}
