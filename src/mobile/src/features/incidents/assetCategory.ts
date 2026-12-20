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

// Biểu tượng theo nhóm tài sản, giúp nhận ra nhanh trong danh sách chọn.
const icons: Record<string, string> = {
  Furniture: 'sofa-outline',
  ElectricalEquipment: 'flash-outline',
  TechnicalEquipment: 'tools',
  FireSafetyEquipment: 'fire-extinguisher',
  SafetyEquipment: 'shield-check-outline',
  Appliance: 'washing-machine',
  Plumbing: 'water-outline',
};
export const assetCategoryIcon = (value?: string | null) =>
  (value && icons[value]) || 'package-variant-closed';
