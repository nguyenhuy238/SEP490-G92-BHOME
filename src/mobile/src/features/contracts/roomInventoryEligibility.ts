/** Readiness is provided by the scoped server response, never inferred from room status. */
export function roomInventoryBlocker(room: {
  ownerInventoryConfirmed?: boolean | null;
}): string | undefined {
  if (room.ownerInventoryConfirmed === true) return undefined;
  return room.ownerInventoryConfirmed === false
    ? 'Owner chưa xác nhận kiểm kê tài sản của phòng.'
    : 'Chưa xác minh được kết quả kiểm kê của phòng. Vui lòng tải lại.';
}
