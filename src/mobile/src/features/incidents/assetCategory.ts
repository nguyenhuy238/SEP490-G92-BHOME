// Tên nhóm tài sản hiển thị tiếng Việt (máy chủ trả mã tiếng Anh).
const labels: Record<string, string> = {
  Furniture: 'Nội thất',
  ElectricalEquipment: 'Thiết bị điện',
  TechnicalEquipment: 'Thiết bị kỹ thuật',
  FireSafetyEquipment: 'Thiết bị PCCC',
  SafetyEquipment: 'Thiết bị an toàn',
  Appliance: 'Đồ gia dụng',
  Plumbing: 'Đường nước',
  Other: 'Khác',
};
export const assetCategoryText = (value?: string | null) => (value ? (labels[value] ?? value) : '');
