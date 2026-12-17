import type { Href } from 'expo-router';

export type MobileRole = 'Owner' | 'Staff' | 'Tenant';
export const screenRoles = {
  'incident-detail': ['Owner', 'Staff', 'Tenant'],
  'incident-inbox': ['Owner', 'Staff', 'Tenant'],
  'maintenance-detail': ['Owner', 'Staff'],
  'staff-incidents': ['Staff'],
  'owner-incidents': ['Owner'],
  'owner-maintenance': ['Owner'],
  'owner-emergencies': ['Owner'],
  onboarding: ['Staff'],
  'prepare-contract': ['Staff'],
  'move-out': ['Staff'],
  'report-incident': ['Staff'],
  'move-in-inventory': ['Staff'],
  'move-in': ['Staff'],
  residence: ['Tenant', 'Staff'],
  adjustment: ['Tenant'],
  'contract-request': ['Tenant'],
  signing: ['Owner', 'Staff', 'Tenant'],
  'billing-history': ['Tenant'],
  'refund-requests': ['Tenant'],
  'refund-history': ['Tenant'],
  'incident-history': ['Tenant'],
  shifts: ['Staff'],
  rooms: ['Staff'],
  'debt-follow-up': ['Staff'],
  'task-detail': ['Owner', 'Staff'],
  'owner-home': ['Owner'],
  approvals: ['Owner'],
  'owner-adjustments': ['Owner'],
  'owner-adjustment-detail': ['Owner'],
  'owner-payments': ['Owner'],
  'owner-payment-detail': ['Owner'],
  'owner-announcements': ['Owner'],
  'owner-finance': ['Owner'],
  'owner-rooms': ['Owner'],
  'owner-inventory': ['Owner'],
  'owner-invoices': ['Owner'],
  'owner-staff': ['Owner'],
  'owner-residence': ['Owner'],
  'owner-location-records': ['Owner'],
  'owner-tax-records': ['Owner'],
  'personal-data-requests': ['Owner', 'Staff'],
  operations: ['Owner'],
  'staff-home': ['Staff'],
  'work-orders': ['Staff'],
  'meter-reading': ['Staff'],
  'tenant-home': ['Tenant'],
  'tenant-features': ['Tenant'],
  'location-policies': ['Tenant', 'Staff'],
  'tenant-room': ['Tenant'],
  'tenant-handovers': ['Tenant'],
  'tenant-requests': ['Tenant'],
  'tenant-meters': ['Tenant'],
  invoice: ['Tenant'],
  incidents: ['Tenant'],
  contract: ['Tenant'],
  checklist: ['Tenant'],
  profile: ['Owner', 'Staff', 'Tenant'],
  'profile-edit': ['Owner', 'Staff', 'Tenant'],
  'staff-employments': ['Staff'],
  notifications: ['Owner', 'Staff', 'Tenant'],
  'send-notification': ['Staff'],
  'staff-assets': ['Staff'],
  'staff-maintenance': ['Staff'],
  'staff-handover-archive': ['Staff'],
  'staff-handovers': ['Staff'],
  'staff-emergencies': ['Staff'],
  'staff-invoices': ['Staff'],
  security: ['Owner', 'Staff', 'Tenant'],
  preferences: ['Owner', 'Staff', 'Tenant'],
} satisfies Record<string, MobileRole[]>;
export type WorkspaceScreen = keyof typeof screenRoles;
// Legacy deep links stay valid without mounting management forms on mobile.
export const ownerWebOnlyScreens: Partial<Record<WorkspaceScreen, string>> = {
  'owner-payments': 'Đối soát giao dịch ngân hàng',
  'owner-payment-detail': 'Đối soát giao dịch ngân hàng',
  'owner-announcements': 'Quản lý thông báo toàn cơ sở',
};
export function isWorkspaceScreen(value: string): value is WorkspaceScreen {
  return Object.hasOwn(screenRoles, value);
}
export function canOpenScreen(role: MobileRole, screen: WorkspaceScreen) {
  return (screenRoles[screen] as readonly MobileRole[]).includes(role);
}
export function sessionRole(roles: readonly string[]): MobileRole | null {
  return roles.includes('Owner')
    ? 'Owner'
    : roles.includes('Staff')
      ? 'Staff'
      : roles.includes('Tenant')
        ? 'Tenant'
        : null;
}
export const homeScreen: Record<MobileRole, WorkspaceScreen> = {
  Owner: 'owner-home',
  Staff: 'staff-home',
  Tenant: 'tenant-home',
};
export const roleLabel: Record<MobileRole, string> = {
  Owner: 'Chủ cơ sở',
  Staff: 'Nhân viên',
  Tenant: 'Khách thuê',
};
export const tabs: Record<MobileRole, { screen: WorkspaceScreen; title: string; icon: string }[]> =
  {
    Owner: [
      { screen: 'owner-home', title: 'Tổng quan', icon: 'view-dashboard-outline' },
      { screen: 'approvals', title: 'Cần xử lý', icon: 'clipboard-check-outline' },
      { screen: 'operations', title: 'Vận hành', icon: 'tune-variant' },
      { screen: 'profile', title: 'Tài khoản', icon: 'account-cog-outline' },
    ],
    Staff: [
      { screen: 'staff-home', title: 'Trang chủ', icon: 'home-outline' },
      { screen: 'work-orders', title: 'Công việc', icon: 'clipboard-check-outline' },
      { screen: 'rooms', title: 'Phòng', icon: 'door-open' },
      { screen: 'profile', title: 'Cá nhân', icon: 'account' },
    ],
    Tenant: [
      { screen: 'tenant-home', title: 'Trang chủ', icon: 'home-outline' },
      { screen: 'tenant-room', title: 'Hợp đồng', icon: 'file-document-outline' },
      { screen: 'invoice', title: 'Hóa đơn', icon: 'receipt-text-outline' },
      { screen: 'profile', title: 'Cá nhân', icon: 'account-outline' },
    ],
  };

export function activeWorkspaceTab(role: MobileRole, screen: WorkspaceScreen): WorkspaceScreen {
  if (role === 'Owner' && screen === 'signing') return 'approvals';
  if (screen === 'profile-edit') return 'profile';
  if (role === 'Tenant') {
    if (['profile', 'security', 'preferences'].includes(screen)) return 'profile';
    if (
      ['tenant-room', 'contract', 'checklist', 'signing', 'residence', 'tenant-handovers'].includes(
        screen,
      )
    )
      return 'tenant-room';
    if (['invoice', 'billing-history', 'adjustment', 'tenant-meters'].includes(screen))
      return 'invoice';
    if (
      [
        'incidents',
        'tenant-requests',
        'contract-request',
        'incident-detail',
        'incident-inbox',
        'refund-requests',
        'refund-history',
        'incident-history',
      ].includes(screen)
    )
      return 'tenant-home';
    return 'tenant-home';
  }
  if (role === 'Staff') {
    if (['profile', 'security', 'preferences', 'staff-employments'].includes(screen))
      return 'profile';
    if (
      [
        'work-orders',
        'task-detail',
        'move-out',
        'staff-handovers',
        'move-in',
        'shifts',
        'report-incident',
        'move-in-inventory',
        'staff-maintenance',
        'staff-handover-archive',
        'staff-emergencies',
        'staff-incidents',
        'incident-detail',
        'incident-inbox',
        'maintenance-detail',
      ].includes(screen)
    )
      return 'work-orders';
    if (screen === 'rooms') return 'rooms';
    return 'staff-home';
  }
  if (
    role === 'Owner' &&
    [
      'owner-incidents',
      'owner-maintenance',
      'owner-emergencies',
      'incident-detail',
      'incident-inbox',
      'maintenance-detail',
      'owner-adjustments',
      'owner-adjustment-detail',
      'owner-payments',
      'owner-payment-detail',
      'owner-announcements',
      'owner-finance',
      'owner-rooms',
      'owner-inventory',
      'owner-invoices',
      'owner-staff',
      'owner-location-records',
      'owner-tax-records',
      'owner-residence',
    ].includes(screen)
  )
    return [
      'owner-adjustments',
      'owner-adjustment-detail',
      'owner-payments',
      'owner-payment-detail',
    ].includes(screen)
      ? 'approvals'
      : [
            'owner-finance',
            'owner-rooms',
            'owner-inventory',
            'owner-invoices',
            'owner-staff',
          ].includes(screen)
        ? 'owner-home'
        : 'operations';
  if (['contract', 'checklist', 'residence', 'contract-request'].includes(screen))
    return 'tenant-home';
  if (['security', 'preferences'].includes(screen)) return 'profile';
  if (screen === 'task-detail') return role === 'Owner' ? 'operations' : 'work-orders';
  if (['adjustment', 'billing-history'].includes(screen)) return 'invoice';
  return screen;
}

// Only parameter-free section links switch tabs; invoiceId/focus/etc. open details.
export function isWorkspaceTabDestination(
  role: MobileRole,
  screen: WorkspaceScreen,
  params?: Record<string, unknown>,
) {
  return (
    navigatorTabs(role).some((tab) => tab.screen === screen) &&
    !Object.entries(params ?? {}).some(
      ([key, value]) => key !== 'screen' && value !== undefined && value !== '',
    )
  );
}

// My Room is a stack destination so its existing /workspace/tenant-room URL
// and back navigation remain intact even when selected from the bottom bar.
export function navigatorTabs(role: MobileRole) {
  return tabs[role].filter((tab) => tab.screen !== 'tenant-room');
}

export function workspaceTabHref(screen: WorkspaceScreen): Href {
  return `/(tabs)/${screen}` as Href;
}
