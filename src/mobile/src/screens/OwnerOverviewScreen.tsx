import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { DashboardCard, DashboardSection } from '../components/DashboardKit';
import { ChoiceField } from '../components/WorkflowControls';
import { StaffFeatureCard } from '../components/StaffFeatureCard';
import type { Named } from '../lib/api';
import { queryPolicies } from '../lib/queryPolicies';
import type { WorkspaceScreen } from '../features/workspace/navigation';
import {
  OwnerEmpty,
  OwnerFailure,
  OwnerLoading,
  OwnerRecordRow,
} from '../components/OwnerMobileKit';
import { useSession } from '../lib/SessionProvider';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';
import { loadOwnerOverview } from '../services/ownerOverview';
import { useWorkspaceQuery } from '../features/workspace/useWorkspaceQuery';
import { ownerQueuePolicy } from '../features/owner/ownerQueryPolicy';
import { useOwnerAttention } from '../features/owner/useOwnerAttention';
import { useWorkspaceHeaderRefresh } from '../components/WorkspaceHeaderContext';
import type { MobileApi } from '../lib/api';
import type { DebtSummary } from '../../../../packages/client-core/src/payments';
import { formatContractMoney } from '../../../../packages/client-core/src/contracts';
import { colors, staffColors } from '../theme/theme';
import { typography } from '../theme/typography';
import { attentionTitle } from '../services/ownerAttention';
import { OwnerPlaceLabel } from '../features/owner/OwnerPlaceLabel';

const loadOverview = (api: MobileApi, path: string, signal: AbortSignal) =>
  loadOwnerOverview(api, signal, new URLSearchParams(path.split('?')[1]).get('locationId') || '');

const shortcuts: { title: string; icon: string; screen: WorkspaceScreen; section?: string }[] = [
  { title: 'Cơ sở & Phòng', icon: 'office-building-outline', screen: 'owner-rooms' },
  {
    title: 'Công việc',
    icon: 'clipboard-check-outline',
    screen: 'operations',
    section: 'Công việc',
  },
  { title: 'Sự cố', icon: 'tools', screen: 'owner-incidents' },
  { title: 'Hợp đồng', icon: 'file-document-outline', screen: 'operations', section: 'Hợp đồng' },
  { title: 'Tạm trú', icon: 'card-account-details-outline', screen: 'owner-residence' },
  { title: 'Hóa đơn', icon: 'receipt-text-outline', screen: 'owner-invoices' },
  { title: 'Tài chính', icon: 'chart-line', screen: 'owner-finance' },
  { title: 'Nhân viên', icon: 'account-group-outline', screen: 'owner-staff' },
  { title: 'Kiểm kê', icon: 'package-variant-closed', screen: 'owner-inventory' },
];

function Kpi({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <DashboardCard style={styles.kpi}>
      <Text style={{ color: colors.muted }}>{label}</Text>
      <Text
        style={[
          typography.metric,
          { color: staffColors.navy },
          value.length > 9 && { fontSize: 18, lineHeight: 26 },
        ]}
      >
        {value.replace(/\u00a0/g, ' ')}
      </Text>
      <Text style={typography.secondary}>{detail}</Text>
    </DashboardCard>
  );
}

export function OwnerOverviewScreen() {
  const { api, session } = useSession();
  const { go } = useWorkspace();
  const owner = !!api && !!session?.roles.includes('Owner');
  const [locationId, setLocationId] = useState('');
  const locations = useWorkspaceQuery<Named[]>(owner ? '/api/v1/capture/locations' : null, {
    cache: queryPolicies.rooms,
  });
  const scope = locationId ? '?locationId=' + encodeURIComponent(locationId) : '';
  const destinationScope: Record<string, string> = locationId ? { locationId } : {};
  const state = useWorkspaceQuery(owner ? '/owner-mobile/overview' + scope : null, {
    cache: ownerQueuePolicy,
    load: loadOverview,
  });
  const debt = useWorkspaceQuery<DebtSummary>(owner ? '/api/v1/debts/summary' + scope : null, {
    cache: ownerQueuePolicy,
  });
  const attention = useOwnerAttention(1, locationId);
  const { reload: reloadState } = state,
    { reload: reloadDebt } = debt,
    { reload: reloadAttention } = attention,
    { reload: reloadLocations } = locations;
  const refresh = useCallback(() => {
    reloadState();
    reloadDebt();
    reloadAttention();
    reloadLocations();
  }, [reloadState, reloadDebt, reloadAttention, reloadLocations]);
  useWorkspaceHeaderRefresh(
    refresh,
    state.fetching || debt.fetching || attention.fetching || locations.fetching,
    { title: 'Tổng quan' },
  );
  if (!owner) return <Text>Đăng nhập bằng tài khoản chủ cơ sở để xem tổng quan.</Text>;
  return (
    <>
      <ChoiceField
        label="Cơ sở"
        value={locationId}
        options={[
          { id: '', label: 'Tất cả cơ sở' },
          ...(Array.isArray(locations.data) ? locations.data : []),
        ]}
        onChange={setLocationId}
      />
      {!!locations.error && <OwnerFailure retry={reloadLocations} busy={locations.fetching} />}
      {state.loading && <OwnerLoading />}
      {(state.error || debt.error) && (
        <OwnerFailure retry={refresh} busy={state.fetching || debt.fetching} />
      )}
      <View style={styles.grid}>
        <Kpi
          label="Tổng số phòng"
          value={state.data && !state.error ? String(state.data.rooms) : '—'}
          detail={state.data && !state.error ? `${state.data.locations} cơ sở` : 'Chưa có dữ liệu'}
        />
        <Kpi
          label="Phòng đang ở"
          value={state.data && !state.error ? String(state.data.occupiedRooms) : '—'}
          detail={
            state.data && !state.error
              ? `Lấp đầy ${state.data.operationalOccupancyRate.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`
              : 'Chưa có dữ liệu'
          }
        />
        <Kpi
          label="Còn phải thu"
          value={debt.data && !debt.error ? formatContractMoney(debt.data.outstandingAmount) : '—'}
          detail={
            debt.data && !debt.error
              ? `${debt.data.overdueInvoiceCount} hóa đơn quá hạn`
              : 'Chưa có dữ liệu'
          }
        />
        <Kpi
          label="Sự cố khẩn cấp"
          value={attention.emergencyCount === null ? '—' : String(attention.emergencyCount)}
          detail="Đang mở, cần theo dõi"
        />
      </View>
      <DashboardSection
        title="Cần xử lý"
        action="Xem tất cả"
        minActionHeight={48}
        onPress={() => (locationId ? go('approvals', destinationScope) : go('approvals'))}
      >
        <Text style={{ color: colors.muted }}>
          {attention.complete
            ? `${attention.totalKnown} mục cần theo dõi hoặc quyết định`
            : 'Đang tổng hợp các mục cần chú ý'}
        </Text>
        {attention.error && <OwnerFailure retry={reloadAttention} busy={attention.fetching} />}
        {attention.items.slice(0, 3).map(({ item, source }) => (
          <View key={`${source.path}:${item.id}`} style={{ gap: 6 }}>
            <OwnerRecordRow
              title={attentionTitle(item, source)}
              status={source.status}
              urgent={source.category === 'emergency'}
              action={source.action}
              onPress={() =>
                go(source.screen, {
                  [source.parameter]: item.id,
                  ...(source.screen === 'signing' ? { section: source.section ?? 'signing' } : {}),
                })
              }
            >
              <OwnerPlaceLabel item={item} />
            </OwnerRecordRow>
          </View>
        ))}
        {attention.loading && !attention.items.length && <OwnerLoading />}
        {attention.complete && attention.totalKnown === 0 && (
          <OwnerEmpty
            title="Bạn đã xem hết việc cần chú ý"
            detail="Các yêu cầu mới sẽ xuất hiện tại đây."
          />
        )}
      </DashboardSection>
      <DashboardSection title="Truy cập nhanh">
        <View style={styles.grid}>
          {shortcuts.map((shortcut) => (
            <View key={shortcut.title} style={styles.shortcut}>
              <StaffFeatureCard
                shortcut
                title={shortcut.title}
                description=""
                icon={shortcut.icon}
                color={staffColors.blue}
                background={staffColors.blueSoft}
                onPress={() =>
                  go(shortcut.screen, {
                    ...destinationScope,
                    ...(shortcut.section ? { section: shortcut.section } : {}),
                  })
                }
              />
            </View>
          ))}
        </View>
      </DashboardSection>
    </>
  );
}
const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  kpi: { flexBasis: '45%', flexGrow: 1, minWidth: 130, gap: 6, padding: 14 },
  shortcut: { flexBasis: '45%', flexGrow: 1, minWidth: 130 },
});
