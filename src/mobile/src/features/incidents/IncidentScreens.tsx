import React, { useCallback, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Icon, IconButton, Text, TouchableRipple } from 'react-native-paper';
import { Action as SharedAction, Box, Heading, Pill, ui } from '../../components/WorkspaceKit';
import {
  WorkspaceHeaderContext,
  useWorkspaceHeaderRefresh,
} from '../../components/WorkspaceHeaderContext';
import { StaffWorkflowTabs } from '../../components/StaffWorkflowTabs';
import { ChoiceField } from '../../components/WorkflowControls';
import { QueryState as SharedQueryState, Pagination } from '../../components/WorkspaceQueryState';
import { OwnerDataState } from '../../components/OwnerMobileKit';
import { OwnerWebNotice } from '../../components/OwnerWebNotice';
import { formatContractMoney } from '../../../../../packages/client-core/src/contracts';
import { OwnerStaffName } from '../owner/OwnerStaffName';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { useSession } from '../../lib/SessionProvider';
import {
  incidentRoot,
  workOrderRoot,
  incidentQuery,
  incidentText,
  incidentClient,
  type Incident,
  type IncidentPage,
  type WorkOrder,
  type IncidentActivity,
  type IncidentEvidence,
  type EmergencyAction,
  type IncidentExpense,
  type MaintenanceHistory,
  type MaintenanceCompensation,
  type IncidentNotification,
  type TenantIncidentProgress,
} from '../../services/incidents';
import { useIncidentQuery, useIncidentMutation } from './useIncidentData';
import {
  IncidentPlace,
  EvidenceImage,
  IncidentInfo as Info,
  IncidentTimeline,
  incidentDate,
  incidentMoney,
} from './IncidentUi';
import {
  IncidentActionPanel,
  ProactiveMaintenanceForm,
  OwnerFastRepairPolicy,
  emergencyCostLabel,
  incidentActions,
} from './IncidentActions';
import { colors as c } from '../../theme/theme';
import { staffUi } from '../../theme/staffLayout';
import { incidentNextStep, workNextStep } from './incidentNextStep';

const idPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
function NextStep({ text }: { text: string }) {
  return (
    <View style={{ padding: 12, backgroundColor: c.tint, borderRadius: 10, gap: 4 }}>
      <Text variant="labelMedium" style={{ color: c.primary }}>
        Bước tiếp theo
      </Text>
      <Text variant="bodyMedium">{text}</Text>
    </View>
  );
}
function Action(props: React.ComponentProps<typeof SharedAction>) {
  const { role } = useWorkspace();
  return <SharedAction {...props} minHeight={role === 'Owner' ? 48 : 44} />;
}
function Pager({
  query,
  page,
  setPage,
}: {
  query: { data: { totalCount: number } | null; loading: boolean };
  page: number;
  setPage: (page: number) => void;
}) {
  return query.data && (query.data.totalCount > 20 || page > 1) ? (
    <Pagination
      page={page}
      total={query.data.totalCount}
      loading={query.loading}
      onChange={setPage}
    />
  ) : null;
}
function QueryState(props: React.ComponentProps<typeof SharedQueryState>) {
  const { role } = useWorkspace();
  return role === 'Owner' && !props.loadingLabel ? (
    <OwnerDataState {...props} />
  ) : (
    <SharedQueryState {...props} />
  );
}
function StaffIncidentListHeader({
  query,
  emergency,
}: {
  query: { reload: () => void; loading: boolean };
  emergency: boolean;
}) {
  const title = emergency ? 'Sự cố khẩn cấp' : 'Sự cố & bảo trì';
  const inHeader = useWorkspaceHeaderRefresh(query.reload, query.loading, { title });
  if (inHeader) return null;
  if (emergency)
    return (
      <Heading
        title={title}
        detail="Dữ liệu theo cơ sở và phân công hiện hành"
        action="Tải lại"
        onPress={query.reload}
      />
    );
  return (
    <View style={incidentStyles.standaloneHeader}>
      <Text variant="titleLarge" style={incidentStyles.reportTitle}>
        {title}
      </Text>
    </View>
  );
}

function IncidentFilterRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <View style={incidentStyles.filterGroup}>
      <Text variant="labelMedium" style={incidentStyles.filterLabel}>
        {label}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={incidentStyles.filterRail}
      >
        {options.map((option) => {
          const selected = value === option.id;
          return (
            <TouchableRipple
              key={option.id}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              accessibilityState={{ selected }}
              onPress={() => onChange(option.id)}
              style={[incidentStyles.filterChip, selected && incidentStyles.filterChipSelected]}
            >
              <Text
                variant="labelMedium"
                style={[
                  incidentStyles.filterChipText,
                  selected && incidentStyles.filterChipTextSelected,
                ]}
              >
                {option.label}
              </Text>
            </TouchableRipple>
          );
        })}
      </ScrollView>
    </View>
  );
}

function IncidentMeta({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value?.trim()) return null;
  return (
    <View style={incidentStyles.metaCell}>
      <Text variant="labelSmall" style={incidentStyles.metaLabel}>
        {label}
      </Text>
      <Text variant="bodySmall" numberOfLines={2} style={incidentStyles.metaValue}>
        {value}
      </Text>
    </View>
  );
}

function IncidentReportCard({ report, onPress }: { report: Incident; onPress: () => void }) {
  const { role } = useWorkspace();
  const statusTone =
    report.status === 'Resolved'
      ? 'green'
      : ['Rejected', 'Duplicate', 'Cancelled'].includes(report.status)
        ? 'neutral'
        : 'blue';
  const title = report.roomNumber
    ? `Phòng ${report.roomNumber}`
    : report.commonArea || 'Báo cáo sự cố';
  return (
    <Box style={incidentStyles.reportCard}>
      <View style={incidentStyles.reportHeader}>
        <View style={incidentStyles.reportHeading}>
          <Text variant="titleMedium" numberOfLines={2} style={incidentStyles.reportTitle}>
            {title}
          </Text>
          <View style={incidentStyles.dateRow}>
            <Icon source="clock-outline" size={14} color={c.muted} />
            <Text variant="labelSmall" style={incidentStyles.dateText}>
              {incidentDate(report.createdAt)}
            </Text>
          </View>
        </View>
        <View style={incidentStyles.badges}>
          <Pill tone={report.severity === 'Emergency' ? 'red' : 'blue'}>
            {incidentText(report.severity)}
          </Pill>
          <Pill tone={statusTone}>{incidentText(report.status)}</Pill>
        </View>
      </View>
      <Text variant="bodyMedium" numberOfLines={3} style={incidentStyles.description}>
        {report.description}
      </Text>
      <View style={incidentStyles.metaDivider} />
      <View style={incidentStyles.metaGrid}>
        <IncidentMeta label="Cơ sở" value={report.locationName} />
        {!report.roomNumber && <IncidentMeta label="Khu vực chung" value={report.commonArea} />}
        <IncidentMeta label="Tài sản" value={report.assetName} />
      </View>
      {role === 'Staff' && <Text style={ui.muted}>{incidentNextStep(report)}</Text>}
      <Action onPress={onPress}>Xem chi tiết báo cáo</Action>
    </Box>
  );
}

function IncidentInboxLink({ onPress }: { onPress: () => void }) {
  return (
    <TouchableRipple
      accessibilityRole="button"
      accessibilityLabel="Thông báo sự cố và bảo trì"
      onPress={onPress}
      style={incidentStyles.inboxLink}
    >
      <View style={incidentStyles.inboxLinkContent}>
        <View style={incidentStyles.inboxIcon}>
          <Icon source="bell-outline" size={19} color={c.blue} />
        </View>
        <View style={incidentStyles.inboxCopy}>
          <Text variant="labelLarge" style={incidentStyles.reportTitle}>
            Thông báo sự cố và bảo trì
          </Text>
          <Text variant="bodySmall" style={incidentStyles.dateText}>
            Xem cập nhật và công việc được thông báo
          </Text>
        </View>
        <Icon source="chevron-right" size={20} color={c.muted} />
      </View>
    </TouchableRipple>
  );
}

export function IncidentListScreen({
  emergency = false,
  embedded = false,
  sentOnly = false,
}: {
  emergency?: boolean;
  embedded?: boolean;
  sentOnly?: boolean;
}) {
  const { role } = useWorkspace();
  return role === 'Staff' && !embedded && !sentOnly ? (
    <StaffIncidentWorkspace emergency={emergency} />
  ) : (
    <IncidentReportList emergency={emergency} embedded={embedded} sentOnly={sentOnly} />
  );
}

function StaffIncidentWorkspace({
  emergency = false,
  initialSection = 'reports',
}: {
  emergency?: boolean;
  initialSection?: 'reports' | 'maintenance';
}) {
  const { go, preview, staffLocationId } = useWorkspace();
  const { session } = useSession();
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const [section, setSection] = useState(tab === 'maintenance' ? 'maintenance' : initialSection);
  const [reportPage, setReportPage] = useState(1);
  const [reportStatus, setReportStatus] = useState('');
  const [reportSeverity, setReportSeverity] = useState(emergency ? 'Emergency' : '');
  const [workPage, setWorkPage] = useState(1);
  const [workStatus, setWorkStatus] = useState('');
  const active = !preview && !!staffLocationId && !!session?.roles.includes('Staff');
  return (
    <>
      {active && (
        <Action icon="plus" onPress={() => go('report-incident')}>
          Báo cáo sự cố mới
        </Action>
      )}
      <StaffWorkflowTabs
        accessibilityLabel="Sự cố và bảo trì"
        selected={section}
        onChange={(id) => setSection(id === 'maintenance' ? 'maintenance' : 'reports')}
        tabs={[
          { id: 'reports', label: 'Báo cáo sự cố' },
          { id: 'maintenance', label: 'Công việc sửa chữa' },
        ]}
      />
      {section === 'maintenance' ? (
        <MaintenanceQueue
          embedded
          incidentWorkspace
          queueState={{
            page: workPage,
            status: workStatus,
            setPage: setWorkPage,
            setStatus: setWorkStatus,
          }}
        />
      ) : (
        <IncidentReportList
          embedded
          reportState={{
            page: reportPage,
            status: reportStatus,
            severity: reportSeverity,
            setPage: setReportPage,
            setStatus: setReportStatus,
            setSeverity: setReportSeverity,
          }}
        />
      )}
    </>
  );
}

function IncidentReportList({
  emergency = false,
  embedded = false,
  sentOnly = false,
  reportState,
}: {
  emergency?: boolean;
  embedded?: boolean;
  sentOnly?: boolean;
  reportState?: {
    page: number;
    status: string;
    severity: string;
    setPage: (page: number) => void;
    setStatus: (status: string) => void;
    setSeverity: (severity: string) => void;
  };
}) {
  const { role, preview, go, staffLocationId } = useWorkspace();
  const inTenantHistoryShell =
    !!React.useContext(WorkspaceHeaderContext) && role === 'Tenant' && sentOnly;
  const { session } = useSession();
  const [localPage, setLocalPage] = useState(1),
    [localStatus, setLocalStatus] = useState(''),
    [localSeverity, setLocalSeverity] = useState('');
  const page = reportState?.page ?? localPage;
  const status = reportState?.status ?? localStatus;
  const severity = reportState?.severity ?? localSeverity;
  const setPage = reportState?.setPage ?? setLocalPage;
  const setStatus = reportState?.setStatus ?? setLocalStatus;
  const setSeverity = reportState?.setSeverity ?? setLocalSeverity;
  const enabled = !preview && !!session && !!role && session.roles.includes(role);
  const active = enabled && (role !== 'Staff' || !!staffLocationId);
  const query = useIncidentQuery<IncidentPage<Incident>>(
    active
      ? `${incidentRoot}?${incidentQuery({ page, status, severity: emergency ? 'Emergency' : severity, locationId: role === 'Staff' ? staffLocationId : undefined })}`
      : null,
  );
  return (
    <>
      {role === 'Staff' ? (
        <StaffIncidentListHeader query={query} emergency={emergency} />
      ) : inTenantHistoryShell ? (
        <Text variant="labelSmall" style={ui.muted}>
          Dữ liệu theo quyền tài khoản và phân công hiện hành
        </Text>
      ) : (
        <Heading
          title={
            sentOnly
              ? 'Báo cáo sự cố đã gửi'
              : emergency
                ? 'Sự cố khẩn cấp'
                : role === 'Tenant'
                  ? 'Yêu cầu của tôi'
                  : 'Sự cố tại cơ sở'
          }
          detail="Dữ liệu theo quyền tài khoản và phân công hiện hành"
        />
      )}
      {!enabled && <Text>Đăng nhập để xem dữ liệu sự cố thật.</Text>}
      {enabled && role === 'Staff' && !staffLocationId && (
        <Text accessibilityRole="alert">Chưa có cơ sở được phân công để xem sự cố.</Text>
      )}
      {active && (
        <>
          {role !== 'Staff' && !sentOnly && (
            <IncidentInboxLink onPress={() => go('incident-inbox')} />
          )}
          <View style={incidentStyles.filterPanel}>
            <IncidentFilterRow
              label="Trạng thái báo cáo"
              value={status}
              onChange={(value) => {
                setStatus(value);
                setPage(1);
              }}
              options={[
                { id: '', label: 'Tất cả' },
                ...[
                  'Submitted',
                  'InProgress',
                  'Resolved',
                  'Rejected',
                  'Duplicate',
                  'Cancelled',
                ].map((id) => ({ id, label: incidentText(id) })),
              ]}
            />
            {!emergency && (
              <IncidentFilterRow
                label="Mức độ sự cố"
                value={severity}
                onChange={(value) => {
                  setSeverity(value);
                  setPage(1);
                }}
                options={[
                  { id: '', label: 'Tất cả' },
                  { id: 'Normal', label: 'Thông thường' },
                  { id: 'Emergency', label: 'Khẩn cấp' },
                ]}
              />
            )}
          </View>
          <QueryState {...query} />
          {(!!query.data || role === 'Staff') && (
            <View style={incidentStyles.resultHeading}>
              <Text variant="titleSmall" style={incidentStyles.reportTitle}>
                {query.data ? `${query.data.totalCount} báo cáo` : 'Danh sách báo cáo'}
              </Text>
              {role === 'Staff' && (
                <View style={incidentStyles.resultActions}>
                  <IconButton
                    icon="refresh"
                    accessibilityLabel="Tải lại danh sách báo cáo"
                    disabled={query.loading}
                    onPress={query.reload}
                    style={{ margin: 0 }}
                  />
                </View>
              )}
            </View>
          )}
          {query.data?.items.length === 0 && (
            <Box style={incidentStyles.emptyState}>
              <View style={incidentStyles.emptyIcon}>
                <Icon source="clipboard-text-search-outline" size={24} color={c.blue} />
              </View>
              <Text variant="titleMedium" style={incidentStyles.reportTitle}>
                Không có báo cáo phù hợp
              </Text>
              <Text variant="bodySmall" style={incidentStyles.dateText}>
                Thử đổi trạng thái hoặc mức độ sự cố để xem thêm báo cáo.
              </Text>
            </Box>
          )}
          {query.data?.items.map((report) => (
            <IncidentReportCard
              key={report.id}
              report={report}
              onPress={() =>
                go('incident-detail', {
                  incidentId: report.id,
                  ...(sentOnly ? { returnTo: 'incident-history' } : {}),
                })
              }
            />
          ))}
          <Pager query={query} page={page} setPage={setPage} />
        </>
      )}
      {role !== 'Tenant' && !embedded && (
        <View style={incidentStyles.pageActions}>
          <Action
            icon="wrench-outline"
            secondary
            onPress={() => go(role === 'Owner' ? 'owner-maintenance' : 'staff-maintenance')}
          >
            Lệnh sửa chữa bảo trì
          </Action>
        </View>
      )}
      {role === 'Tenant' && !sentOnly && (
        <>
          <Action onPress={() => go('incidents')}>Báo cáo sự cố mới</Action>
          <Action secondary onPress={() => go('invoice', { focus: 'adjustment' })}>
            Yêu cầu điều chỉnh hóa đơn
          </Action>
          <Action secondary onPress={() => go('contract-request')}>
            Yêu cầu hợp đồng / trả phòng
          </Action>
        </>
      )}
    </>
  );
}

const incidentStyles = StyleSheet.create({
  filterPanel: {
    backgroundColor: c.soft,
    borderRadius: 12,
    paddingVertical: 12,
    gap: 12,
  },
  standaloneHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
  },
  filterGroup: { gap: 7 },
  filterLabel: { color: c.primary, paddingHorizontal: 12 },
  filterRail: { flexDirection: 'row', gap: 7, paddingHorizontal: 12 },
  filterChip: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 13,
    borderRadius: 18,
    backgroundColor: c.white,
    borderWidth: 1,
    borderColor: c.border,
  },
  filterChipSelected: { backgroundColor: c.primary, borderColor: c.primary },
  filterChipText: { color: c.muted },
  filterChipTextSelected: { color: c.white },
  inboxLink: { borderRadius: 12, backgroundColor: c.white, borderWidth: 1, borderColor: c.border },
  inboxLinkContent: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 12,
  },
  inboxIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.tint,
  },
  inboxCopy: { flex: 1, minWidth: 0, gap: 2 },
  reportCard: { gap: 11, padding: 14 },
  reportHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  reportHeading: { flex: 1, minWidth: 0, gap: 4 },
  reportTitle: { color: c.primary },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dateText: { color: c.muted },
  badges: { maxWidth: '44%', alignItems: 'flex-end', gap: 5 },
  description: { color: c.ink, lineHeight: 20 },
  metaDivider: { height: 1, backgroundColor: c.border },
  metaGrid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 10 },
  metaCell: { flexBasis: '46%', flexGrow: 1, minWidth: 120, gap: 2 },
  metaLabel: { color: c.muted },
  metaValue: { color: c.primary },
  resultHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  resultActions: { flexDirection: 'row', alignItems: 'center' },
  emptyState: { alignItems: 'center', paddingVertical: 24, gap: 8 },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: c.tint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageActions: { gap: 9, paddingTop: 2, paddingBottom: 8 },
});

export function IncidentDetailScreen() {
  const { incidentId, returnTo, tab } = useLocalSearchParams<{
    incidentId?: string;
    returnTo?: string;
    tab?: string;
  }>();
  const { session } = useSession();
  return incidentId && idPattern.test(incidentId) ? (
    <IncidentDetail
      key={`${session?.userId}:${incidentId}`}
      id={incidentId}
      fromSentHistory={returnTo === 'incident-history'}
      initialTab={tab === 'work' ? 'work' : 'report'}
    />
  ) : (
    <Text>Không có mã báo cáo hợp lệ.</Text>
  );
}
function IncidentDetail({
  id,
  fromSentHistory = false,
  initialTab = 'report',
}: {
  id: string;
  fromSentHistory?: boolean;
  initialTab?: string;
}) {
  const { role, preview, go, staffLocationId, requestNavigation } = useWorkspace();
  const { session } = useSession();
  const enabled = !!session && !preview && !!role && session.roles.includes(role);
  const query = useIncidentQuery<Incident>(enabled ? `${incidentRoot}/${id}` : null);
  const inSelectedLocation =
    role !== 'Staff' || (!!staffLocationId && query.data?.locationId === staffLocationId);
  const [workPage, setWorkPage] = useState(1);
  const [reportTab, setReportTab] = useState(initialTab);
  const showingReport = role === 'Tenant' || reportTab === 'report';
  const loaded = enabled && !!query.data && inSelectedLocation;
  // Only emergency cost decisions require activity metadata; repair history is on the WorkOrder.
  const history = useIncidentQuery<IncidentPage<IncidentActivity>>(
    loaded && role !== 'Tenant' && query.data?.severity === 'Emergency'
      ? `${incidentRoot}/${id}/history?page=1&pageSize=20`
      : null,
  );
  const progress = useIncidentQuery<TenantIncidentProgress>(
    loaded && role === 'Tenant' ? `${incidentRoot}/${id}/progress` : null,
  );
  const evidence = useIncidentQuery<IncidentEvidence[]>(
    loaded ? `${incidentRoot}/${id}/evidence` : null,
  );
  const visibleEvidence = evidence.data?.filter(
    (image) => image.kind === 'Report' && !image.workOrderId,
  );
  const work = useIncidentQuery<IncidentPage<WorkOrder>>(
    loaded && role !== 'Tenant'
      ? `${workOrderRoot}?incidentId=${id}&page=${workPage}&pageSize=20`
      : null,
  );
  const relatedWork = work.data?.items.filter(
    (order) =>
      order.incidentId === id &&
      order.locationId === query.data?.locationId &&
      idPattern.test(order.id),
  );
  const emergencyActionAvailable =
    role === 'Staff' &&
    loaded &&
    !query.fetching &&
    !query.error &&
    incidentActions(query.data!, 'Staff').length > 0;
  const withDraftGuard = (action: () => void) => {
    if (requestNavigation) requestNavigation(action, true);
    else action();
  };
  const emergency = useIncidentQuery<EmergencyAction[]>(
    loaded && role !== 'Tenant' && query.data?.severity === 'Emergency'
      ? `${incidentRoot}/${id}/emergency-actions`
      : null,
  );
  const expenses = useIncidentQuery<IncidentExpense[]>(
    loaded && role === 'Owner' ? `${incidentRoot}/${id}/expenses` : null,
  );
  const { reload: reloadReport } = query,
    { reload: reloadHistory } = history,
    { reload: reloadEvidence } = evidence,
    { reload: reloadWork } = work,
    { reload: reloadEmergency } = emergency,
    { reload: reloadExpenses } = expenses,
    { reload: reloadProgress } = progress;
  const refresh = useCallback(() => {
    reloadReport();
    reloadHistory();
    reloadEvidence();
    reloadWork();
    reloadEmergency();
    reloadExpenses();
    reloadProgress();
  }, [
    reloadReport,
    reloadHistory,
    reloadEvidence,
    reloadWork,
    reloadEmergency,
    reloadExpenses,
    reloadProgress,
  ]);
  useWorkspaceHeaderRefresh(
    refresh,
    query.fetching ||
      history.fetching ||
      evidence.fetching ||
      work.fetching ||
      emergency.fetching ||
      expenses.fetching ||
      progress.fetching,
  );
  return (
    <>
      <Action
        secondary
        onPress={() =>
          go(
            role === 'Tenant'
              ? fromSentHistory
                ? 'incident-history'
                : 'tenant-requests'
              : role === 'Owner'
                ? 'owner-incidents'
                : query.data?.severity === 'Emergency'
                  ? 'staff-emergencies'
                  : 'staff-incidents',
          )
        }
      >
        Về danh sách báo cáo
      </Action>
      <QueryState {...query} loadingLabel="Đang tải chi tiết sự cố" />
      {query.data && !inSelectedLocation && (
        <Text accessibilityRole="alert">
          Báo cáo này không thuộc cơ sở đang làm việc. Hãy chọn đúng cơ sở trên trang chủ.
        </Text>
      )}
      {query.data && inSelectedLocation && (
        <>
          {role !== 'Tenant' && (
            <StaffWorkflowTabs
              tabs={[
                { id: 'report', label: 'Báo cáo' },
                { id: 'work', label: 'Lệnh sửa chữa' },
              ]}
              selected={reportTab}
              onChange={(tab) => {
                if (tab !== reportTab) withDraftGuard(() => setReportTab(tab));
              }}
              accessibilityLabel="Chi tiết báo cáo sự cố"
            />
          )}
          {showingReport && (
            <>
              <Box>
                <Heading title="Báo cáo sự cố" detail={incidentDate(query.data.createdAt)} />
                {!!query.data.incidentOccurredAt && (
                  <Info
                    label="Thời điểm xảy ra"
                    value={incidentDate(query.data.incidentOccurredAt)}
                  />
                )}
                <Pill tone={query.data.severity === 'Emergency' ? 'red' : 'blue'}>
                  {incidentText(query.data.severity)} · {incidentText(query.data.status)}
                </Pill>
                <Text>{query.data.description}</Text>
                {role === 'Staff' && (
                  <NextStep
                    text={incidentNextStep(
                      query.data,
                      !!work.data?.items.some(
                        (order) => !['Verified', 'Cancelled'].includes(order.status),
                      ),
                    )}
                  />
                )}
                <Info label="Khu vực chung" value={query.data.commonArea} />
                <Info
                  label="Tiếp nhận khẩn cấp lúc"
                  value={query.data.acknowledgedAt ? incidentDate(query.data.acknowledgedAt) : null}
                />
                <Info label="Kết quả xử lý" value={query.data.resolutionNote} />
                {role === 'Staff' && query.data.severity === 'Emergency' && (
                  <Box>
                    <Heading title="Kết quả ứng phó khẩn cấp" />
                    <Pill
                      tone={
                        query.data.emergencyResponseStatus === 'PendingOwnerConfirmation'
                          ? 'amber'
                          : query.data.emergencyResponseStatus === 'Contained'
                            ? 'green'
                            : query.data.emergencyResponseStatus === 'ReworkRequired'
                              ? 'red'
                              : 'blue'
                      }
                    >
                      {query.data.emergencyResponseStatus === 'AwaitingAcknowledgement'
                        ? 'Chờ tiếp nhận'
                        : query.data.emergencyResponseStatus === 'Responding'
                          ? 'Đang ứng phó'
                          : query.data.emergencyResponseStatus === 'PendingOwnerConfirmation'
                            ? 'Chờ Owner xác nhận'
                            : query.data.emergencyResponseStatus === 'Contained'
                              ? query.data.emergencyResponseDecision === 'ConfirmAndRepair'
                                ? 'Đã kiểm soát · Chuyển sửa chữa'
                                : 'Đã kiểm soát và đóng'
                              : query.data.emergencyResponseStatus === 'ReworkRequired'
                                ? 'Owner yêu cầu ứng phó lại'
                                : query.data.acknowledgedAt
                                  ? 'Đang ứng phó'
                                  : 'Chờ tiếp nhận'}
                    </Pill>
                    {!!query.data.emergencyResponseResult && (
                      <Info label="Kết quả Staff gửi" value={query.data.emergencyResponseResult} />
                    )}
                    {!!query.data.emergencySafetyStatus && (
                      <Info
                        label="Tình trạng an toàn"
                        value={
                          query.data.emergencySafetyStatus === 'Safe'
                            ? 'Đã an toàn'
                            : query.data.emergencySafetyStatus === 'TemporarilyContained'
                              ? 'Đã cô lập tạm thời'
                              : 'Chưa kiểm soát được nguy cơ'
                        }
                      />
                    )}
                    <Info label="Nguy cơ còn tồn tại" value={query.data.emergencyRemainingRisk} />
                    <Info
                      label="Cần sửa chữa tiếp"
                      value={
                        query.data.emergencyRepairRequired == null
                          ? null
                          : query.data.emergencyRepairRequired
                            ? 'Có'
                            : 'Không'
                      }
                    />
                    {!!query.data.emergencyResponseDecisionNote && (
                      <Info label="Ý kiến Owner" value={query.data.emergencyResponseDecisionNote} />
                    )}
                    {query.data.emergencyResponseStatus === 'PendingOwnerConfirmation' && (
                      <Text style={ui.muted}>
                        Đã gửi kết quả. Chờ Owner xác nhận, không tự đóng sự cố.
                      </Text>
                    )}
                  </Box>
                )}
                {role !== 'Tenant' && query.data.staffAvailable !== null && (
                  <Text>
                    Nhân viên tại cơ sở:{' '}
                    {query.data.staffAvailable
                      ? 'Có người được phân công'
                      : 'Chưa có người được phân công'}
                  </Text>
                )}
              </Box>
              <IncidentPlace report={query.data} />
              {role === 'Staff' && emergencyActionAvailable && (
                <IncidentActionPanel
                  key={query.data.id}
                  report={query.data}
                  role="Staff"
                  emergencyActions={emergency.data ?? []}
                />
              )}
              {role === 'Tenant' && (
                <Box>
                  <Heading
                    title="Tiến độ xử lý"
                    detail={progress.data?.currentStep ?? 'Đang tải tiến độ'}
                  />
                  <QueryState {...progress} />
                  {progress.data?.events.map((event, index) => (
                    <Box key={`${event.occurredAt}:${index}`}>
                      <Text>{event.message}</Text>
                      <Text style={ui.muted}>{incidentDate(event.occurredAt)}</Text>
                    </Box>
                  ))}
                  {progress.data?.events.length === 0 && <Text>Chưa có cập nhật thêm.</Text>}
                </Box>
              )}
              <Heading title="Ảnh minh chứng" />
              <QueryState {...evidence} />
              {visibleEvidence?.length === 0 && (
                <Text>Chưa có ảnh được trả về cho tài khoản của bạn.</Text>
              )}
              {visibleEvidence?.map((image) => (
                <EvidenceImage key={image.id} incidentId={id} evidence={image} />
              ))}
            </>
          )}
          {role !== 'Tenant' && !showingReport && (
            <>
              <>
                <Heading title="Lệnh sửa chữa liên quan" />
                <QueryState {...work} />
                {relatedWork?.map((order) => (
                  <WorkCard
                    key={order.id}
                    work={order}
                    returnTo="incident-detail"
                    returnIncidentId={id}
                  />
                ))}
                {relatedWork?.length === 0 && !work.error && !work.fetching && (
                  <Text>
                    Chưa có lệnh sửa chữa liên quan. Báo cáo vẫn được lưu riêng; chỉ công việc thực
                    tế được giao mới xuất hiện trong danh sách công việc.
                  </Text>
                )}
                <Pager
                  query={work}
                  page={workPage}
                  setPage={(page) => withDraftGuard(() => setWorkPage(page))}
                />
              </>
            </>
          )}
          {showingReport && role !== 'Tenant' && query.data.severity === 'Emergency' && (
            <>
              <Heading title="Hành động và chi phí khẩn cấp" />
              <QueryState {...emergency} />
              {emergency.data?.length === 0 && (
                <Text>Chưa có hành động hoặc chi phí khẩn cấp riêng được trả về.</Text>
              )}
              {emergency.data?.map((entry, index) => (
                <Box key={entry.id}>
                  <Text>{emergencyCostLabel(entry, index, history.data?.items ?? [])}</Text>
                  <Text>
                    {entry.requestedCost == null
                      ? 'Không có khoản cần duyệt'
                      : entry.costApproved === null
                        ? 'Chờ quyết định chi phí'
                        : entry.costApproved
                          ? 'Đã duyệt chi phí'
                          : 'Đã từ chối chi phí'}
                  </Text>
                </Box>
              ))}
            </>
          )}
          {showingReport && role === 'Owner' && (
            <>
              <Heading title="Chi phí đã ghi nhận" />
              <QueryState {...expenses} />
              {expenses.data?.length === 0 && <Text>Chưa có khoản chi phí được trả về.</Text>}
              {expenses.data?.map((expense) => (
                <Box key={expense.id}>
                  <Text>
                    {incidentMoney(expense.amount)} ·{' '}
                    {expense.expenseDate.split('-').reverse().join('/')}
                  </Text>
                  <Info
                    label="Loại chi phí"
                    value={expense.category === 'Maintenance' ? 'Bảo trì' : expense.category}
                  />
                </Box>
              ))}
            </>
          )}
          {showingReport && role !== 'Staff' && (
            <IncidentActionPanel
              key={query.data.version}
              report={query.data}
              role={role!}
              emergencyActions={emergency.data ?? []}
              emergencyHistory={history.data?.items ?? []}
              ownerContext={
                role === 'Owner'
                  ? {
                      noOpenWork:
                        !!work.data &&
                        !work.fetching &&
                        !work.error &&
                        !query.data.openWorkOrderStatus &&
                        work.data.totalCount <= work.data.items.length &&
                        !work.data.items.some(
                          (order) => !['Verified', 'Cancelled'].includes(order.status),
                        ),
                      hasWork: (work.data?.totalCount ?? 0) > 0,
                      hasVerifiedWork: !!work.data?.items.some(
                        (order) => order.status === 'Verified',
                      ),
                      emergencyLoaded:
                        query.data.severity !== 'Emergency' ||
                        (!!emergency.data && !emergency.fetching && !emergency.error),
                      evidenceLoaded: !!evidence.data && !evidence.fetching && !evidence.error,
                      fetching: query.fetching || !!query.error,
                    }
                  : undefined
              }
            />
          )}
        </>
      )}
    </>
  );
}

function WorkCard({
  work,
  returnTo,
  returnIncidentId,
}: {
  work: WorkOrder;
  returnTo: string;
  returnIncidentId?: string;
}) {
  const { go, role } = useWorkspace();
  const { session } = useSession();
  const proactive = work.source === 'Proactive' || work.incidentId === null;
  const open = () =>
    go('maintenance-detail', {
      workOrderId: work.id,
      returnTo,
      ...(returnIncidentId ? { incidentId: returnIncidentId } : {}),
    });
  if (role === 'Staff')
    return (
      <Box style={{ padding: 12, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text variant="titleMedium" style={{ color: c.primary }}>
              {work.description || 'Lệnh sửa chữa'}
            </Text>
            <Text variant="labelSmall" style={ui.muted}>
              {proactive ? 'Bảo trì chủ động' : 'Từ báo cáo sự cố'}
            </Text>
          </View>
          <Pill tone={work.isOverdue ? 'red' : 'neutral'}>
            {work.closureKind === 'Revoked' ? 'Đã thu hồi phân công' : incidentText(work.status)}
          </Pill>
        </View>
        <Text variant="bodySmall" style={ui.muted}>
          {work.locationName} ·{' '}
          {work.roomNumber ? `Phòng ${work.roomNumber}` : work.commonArea || 'Khu vực chung'}
        </Text>
        <Info label="Tài sản" value={work.assetName} />
        <Info
          label="Nhân viên phụ trách"
          value={work.assignedStaffName || 'Nhân viên được phân công'}
        />
        <Text>{work.expectedOutcome}</Text>
        <Text variant="bodySmall" style={work.isOverdue ? ui.red : ui.muted}>
          Hạn: {incidentDate(work.targetCompletionAt)}
          {work.isOverdue ? ' · Quá hạn' : ''}
        </Text>
        <Text style={ui.muted}>{workNextStep(work, work.assignedStaffId === session?.userId)}</Text>
        <Action secondary onPress={open}>
          {returnTo === 'work-orders' ? 'Xem chi tiết công việc' : 'Xem chi tiết lệnh sửa chữa'}
        </Action>
      </Box>
    );
  return (
    <Box>
      <Heading title={work.description || 'Lệnh sửa chữa'} detail={incidentText(work.status)} />
      <Info label="Cơ sở" value={work.locationName} />
      <Info
        label="Vị trí"
        value={work.roomNumber ? `Phòng ${work.roomNumber}` : work.commonArea || 'Khu vực chung'}
      />
      <Info label="Tài sản" value={work.assetName} />
      <Info
        label="Nhân viên phụ trách"
        value={work.assignedStaffName || 'Nhân viên được phân công'}
      />
      <Text>{work.expectedOutcome}</Text>
      <Text>
        Hạn: {incidentDate(work.targetCompletionAt)}
        {work.isOverdue ? ' · Quá hạn' : ''}
      </Text>
      <Action onPress={open}>Xem chi tiết lệnh sửa chữa</Action>
    </Box>
  );
}
function EmbeddedMaintenanceHeader({
  reload,
  loading,
  incidentWorkspace,
}: {
  reload: () => void;
  loading: boolean;
  incidentWorkspace?: boolean;
}) {
  useWorkspaceHeaderRefresh(reload, loading, {
    title: incidentWorkspace ? 'Sự cố & bảo trì' : 'Công việc',
  });
  return null;
}

export function MaintenanceListScreen(props: React.ComponentProps<typeof MaintenanceQueue> = {}) {
  const { role } = useWorkspace();
  return role === 'Staff' && !props.embedded ? (
    <StaffIncidentWorkspace initialSection="maintenance" />
  ) : (
    <MaintenanceQueue {...props} />
  );
}

function MaintenanceQueue({
  embedded = false,
  incidentWorkspace = false,
  queueState,
}: {
  embedded?: boolean;
  incidentWorkspace?: boolean;
  queueState?: {
    page: number;
    status: string;
    setPage: (n: number) => void;
    setStatus: (s: string) => void;
  };
} = {}) {
  const { role, preview, go, staffLocationId } = useWorkspace();
  const { session } = useSession();
  const [creating, setCreating] = useState(false);
  const [localPage, setLocalPage] = useState(1),
    [localStatus, setLocalStatus] = useState('');
  const controlled = embedded && role === 'Staff' ? queueState : undefined;
  const page = controlled?.page ?? localPage;
  const status = controlled?.status ?? localStatus;
  const setPage = controlled?.setPage ?? setLocalPage;
  const setStatus = controlled?.setStatus ?? setLocalStatus;
  const enabled =
    !preview && !!session && (role === 'Staff' || role === 'Owner') && session.roles.includes(role);
  const active = enabled && (role !== 'Staff' || !!staffLocationId);
  const query = useIncidentQuery<IncidentPage<WorkOrder>>(
    active
      ? `${workOrderRoot}?${incidentQuery({ page, workOrderStatus: status, locationId: role === 'Staff' ? staffLocationId : undefined })}`
      : null,
  );
  return (
    <>
      {embedded ? (
        <EmbeddedMaintenanceHeader
          reload={query.reload}
          loading={query.loading}
          incidentWorkspace={incidentWorkspace}
        />
      ) : (
        <Heading
          title="Xử lý sự cố & Bảo trì"
          detail="Lệnh sửa chữa theo phân công và quyền truy cập"
        />
      )}
      {!enabled && <Text>Đăng nhập Staff hoặc Owner để xem lệnh sửa chữa.</Text>}
      {enabled && role === 'Staff' && !staffLocationId && (
        <Text accessibilityRole="alert">Chưa có cơ sở được phân công để xem bảo trì.</Text>
      )}
      {active && (
        <>
          {role === 'Owner' &&
            (creating ? (
              <ProactiveMaintenanceForm close={() => setCreating(false)} />
            ) : (
              <Action onPress={() => setCreating(true)}>Tạo bảo trì chủ động</Action>
            ))}
          {role === 'Owner' && <OwnerFastRepairPolicy />}
          <ChoiceField
            label={embedded ? 'Trạng thái sửa chữa / bảo trì' : 'Trạng thái lệnh sửa chữa'}
            value={status}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
            options={[
              { id: '', label: 'Tất cả' },
              ...[
                'Assigned',
                'PendingApproval',
                'InProgress',
                'PendingVerification',
                'Verified',
                'Cancelled',
              ].map((id) => ({ id, label: incidentText(id) })),
            ]}
          />
          <QueryState {...query} />
          {query.data?.items.map((work) => (
            <WorkCard
              key={work.id}
              work={work}
              returnTo={
                incidentWorkspace
                  ? 'staff-incidents'
                  : embedded
                    ? 'work-orders'
                    : role === 'Owner'
                      ? 'owner-maintenance'
                      : 'staff-maintenance'
              }
            />
          ))}
          {query.data?.items.length === 0 && (
            <Text>Không có lệnh sửa chữa trong phạm vi và bộ lọc này.</Text>
          )}
          <Pager query={query} page={page} setPage={setPage} />
        </>
      )}
      {!embedded && (
        <>
          <Action
            secondary
            onPress={() => go(role === 'Owner' ? 'owner-incidents' : 'staff-incidents')}
          >
            Danh sách báo cáo sự cố
          </Action>
          <Action
            secondary
            onPress={() => go(role === 'Owner' ? 'owner-emergencies' : 'staff-emergencies')}
          >
            Sự cố khẩn cấp
          </Action>
        </>
      )}
    </>
  );
}
export function MaintenanceDetailScreen() {
  const { workOrderId, returnTo, incidentId } = useLocalSearchParams<{
    workOrderId?: string;
    returnTo?: string;
    incidentId?: string;
  }>();
  const { session } = useSession();
  return workOrderId && idPattern.test(workOrderId) ? (
    <WorkDetail
      key={`${session?.userId}:${workOrderId}`}
      id={workOrderId}
      returnTo={returnTo}
      returnIncidentId={incidentId}
    />
  ) : (
    <Text>Không có mã lệnh sửa chữa hợp lệ.</Text>
  );
}
function WorkFacts({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={workDetailStyles.section}>
      <Text style={staffUi.sectionTitle}>{title}</Text>
      <View style={workDetailStyles.facts}>{children}</View>
    </View>
  );
}

function WorkFact({ label, value }: { label: string; value: string | number | null | undefined }) {
  if (value == null || value === '') return null;
  return (
    <View style={workDetailStyles.fact}>
      <Text style={staffUi.secondary}>{label}</Text>
      <Text selectable style={workDetailStyles.value}>
        {value}
      </Text>
    </View>
  );
}

const compensationStatuses: Record<string, string> = {
  InvoiceIssued: 'Đã phát hành hóa đơn riêng',
  PaymentRecorded: 'Đã ghi nhận thanh toán, xem số dư hóa đơn',
  DepositPending: 'Chờ khấu trừ khi quyết toán trả phòng',
  Deducted: 'Đã khấu trừ khi quyết toán',
  Cancelled: 'Đã hủy quyết định',
};
function CompensationFacts({ row }: { row: MaintenanceCompensation }) {
  return (
    <>
      <Text>{compensationStatuses[row.status] ?? row.status}</Text>
      <Info label="Mức bồi thường" value={formatContractMoney(row.amount)} />
      <Info label="Chi phí sửa chữa thực tế" value={formatContractMoney(row.actualRepairCost)} />
      <Info
        label="Phương thức thu"
        value={row.collectionMethod === 'Invoice' ? 'Hóa đơn riêng' : 'Khấu trừ cọc khi trả phòng'}
      />
      <Info label="Lý do" value={row.reason} />
      <Info label="Quyết định lúc" value={incidentDate(row.decidedAt)} />
      <Info label="Phiên bản" value={row.version} />
    </>
  );
}
export function OwnerCompensationSummary({ work }: { work: WorkOrder }) {
  const { role, preview } = useWorkspace();
  const { session } = useSession();
  const eligible =
    role === 'Owner' &&
    !preview &&
    !!session?.roles.includes('Owner') &&
    work.status === 'Verified' &&
    !!work.roomId &&
    (work.actualCost ?? 0) > 0;
  const path = workOrderRoot + '/' + work.id + '/compensation';
  const current = useIncidentQuery<MaintenanceCompensation | null>(eligible ? path : null);
  const [showHistory, setShowHistory] = useState(false);
  const row = current.data?.workOrderId === work.id ? current.data : null;
  const history = useIncidentQuery<MaintenanceCompensation[]>(
    eligible && showHistory && row ? path + '/history' : null,
  );
  if (!eligible) return null;
  return (
    <>
      <Box>
        <Heading title="Bồi thường thiệt hại phòng" />
        <QueryState {...current} />
        {!current.loading &&
          !current.error &&
          (row ? (
            <>
              <CompensationFacts row={row} />
              <Action secondary onPress={() => setShowHistory(!showHistory)}>
                {showHistory
                  ? 'Ẩn lịch sử quyết định bồi thường'
                  : 'Xem lịch sử quyết định bồi thường'}
              </Action>
              {showHistory && (
                <>
                  <QueryState {...history} />
                  {history.data
                    ?.filter((entry) => entry.workOrderId === work.id)
                    .map((entry) => (
                      <Box key={entry.version}>
                        <CompensationFacts row={entry} />
                      </Box>
                    ))}
                  {history.data?.length === 0 && <Text>Chưa có lịch sử quyết định.</Text>}
                </>
              )}
            </>
          ) : current.data ? (
            <Text accessibilityRole="alert">
              Dữ liệu bồi thường không khớp lệnh sửa chữa. Hãy tải lại.
            </Text>
          ) : (
            <Text>Chưa lập quyết định bồi thường.</Text>
          ))}
      </Box>
      <OwnerWebNotice task="Lập quyết định bồi thường, phát hành hóa đơn, khấu trừ cọc hoặc hủy quyết định chờ thu" />
    </>
  );
}

function StaffWorkOverview({
  work,
  actor,
  header = false,
}: {
  work: WorkOrder;
  actor?: string;
  header?: boolean;
}) {
  const hasResult =
    !!work.result ||
    work.actualCost != null ||
    !!work.completionSubmittedAt ||
    !!work.costVarianceReason ||
    !!work.assetConditionAfter ||
    work.assetStatusAfter != null ||
    !!work.verifiedAt;
  if (header)
    return (
      <View style={workDetailStyles.section}>
        <View style={workDetailStyles.statusRow}>
          <Pill
            tone={
              work.status === 'Verified'
                ? 'green'
                : work.status === 'Cancelled'
                  ? 'neutral'
                  : 'blue'
            }
          >
            {work.closureKind === 'Revoked'
              ? 'Đã thu hồi phân công'
              : work.costAdjustments?.some((item) => item.status === 'Pending')
                ? 'Chờ duyệt bổ sung chi phí'
                : incidentText(work.status)}
          </Pill>
          {work.isOverdue && <Pill tone="red">Quá hạn hoàn thành</Pill>}
        </View>
        <Text style={staffUi.title}>{work.description || 'Lệnh sửa chữa'}</Text>
        <Text style={staffUi.secondary}>
          {work.source === 'Proactive' || !work.incidentId
            ? 'Bảo trì chủ động'
            : 'Từ báo cáo sự cố'}
        </Text>
      </View>
    );
  return (
    <>
      <WorkFacts title="Thông tin công việc">
        <WorkFact label="Cơ sở" value={work.locationName} />
        <WorkFact label="Phòng" value={work.roomNumber} />
        <WorkFact label="Khu vực chung" value={work.commonArea} />
        <WorkFact label="Tài sản" value={work.assetName} />
        <WorkFact
          label="Người phụ trách"
          value={
            work.assignedStaffId === actor
              ? 'Bạn'
              : work.assignedStaffName || 'Nhân viên được phân công'
          }
        />
        <WorkFact label="Hạn hoàn thành" value={incidentDate(work.targetCompletionAt)} />
        <WorkFact label="Kết quả yêu cầu" value={work.expectedOutcome} />
        <WorkFact
          label="Cách thực hiện"
          value={
            work.assignmentMode === 'DirectExecution'
              ? 'Thực hiện trực tiếp'
              : 'Gửi phương án để duyệt'
          }
        />
        {work.assignmentMode === 'DirectExecution' && (
          <WorkFact
            label="Hạn mức chi phí được phép"
            value={incidentMoney(
              work.effectiveCostLimit ?? work.directCostLimit ?? work.estimatedCost ?? 0,
            )}
          />
        )}
      </WorkFacts>
      {hasResult && (
        <WorkFacts title="Kết quả sửa chữa">
          <WorkFact label="Kết quả Staff đã gửi" value={work.result} />
          <WorkFact
            label="Chi phí thực tế"
            value={work.actualCost != null ? incidentMoney(work.actualCost) : null}
          />
          <WorkFact label="Lý do chênh lệch chi phí" value={work.costVarianceReason} />
          <WorkFact label="Hiện trạng tài sản sau xử lý" value={work.assetConditionAfter} />
          <WorkFact
            label="Trạng thái tài sản sau xử lý"
            value={assetStatusAfterText(work.assetStatusAfter)}
          />
          <WorkFact
            label="Staff gửi kết quả lúc"
            value={work.completionSubmittedAt ? incidentDate(work.completionSubmittedAt) : null}
          />
          <WorkFact
            label="Owner nghiệm thu lúc"
            value={work.verifiedAt ? incidentDate(work.verifiedAt) : null}
          />
        </WorkFacts>
      )}
    </>
  );
}

function assetStatusAfterText(value: string | null | undefined): string | null {
  return value ? incidentText(value) : null;
}

function StaffWorkProposal({ work }: { work: WorkOrder }) {
  const submitted =
    work.proposalVersion > 0 ||
    !!work.proposedSolution ||
    !!work.inspectionResult ||
    !!work.fastRepairPolicyVersion;
  return (
    <View style={workDetailStyles.section}>
      <View style={workDetailStyles.statusRow}>
        <Text style={[staffUi.sectionTitle, workDetailStyles.grow]}>Phương án sửa chữa</Text>
        {submitted && (
          <Pill
            tone={work.planApproved ? 'green' : work.fastRepairPolicyVersion ? 'blue' : 'neutral'}
          >
            {work.planApproved
              ? 'Đã được duyệt'
              : work.fastRepairPolicyVersion
                ? 'Sửa nhanh'
                : work.status === 'PendingApproval'
                  ? 'Chờ duyệt'
                  : 'Chưa được duyệt'}
          </Pill>
        )}
      </View>
      {submitted ? (
        <View style={workDetailStyles.facts}>
          <WorkFact label="Kết quả kiểm tra" value={work.inspectionResult} />
          <WorkFact label="Phương án đã gửi" value={work.proposedSolution} />
          <WorkFact
            label="Dự kiến hoàn thành"
            value={
              work.estimatedCompletionAt
                ? incidentDate(work.estimatedCompletionAt)
                : work.estimatedMinutes != null
                  ? `${work.estimatedMinutes} phút`
                  : null
            }
          />
          <WorkFact
            label="Chi phí dự kiến"
            value={work.estimatedCost != null ? incidentMoney(work.estimatedCost) : null}
          />
          <WorkFact label="Đơn vị sửa chữa" value={work.vendor} />
          <WorkFact
            label="Duyệt lúc"
            value={work.approvedAt ? incidentDate(work.approvedAt) : null}
          />
          {Boolean(work.fastRepairPolicyVersion) && (
            <Text style={staffUi.secondary}>
              Sửa nhanh 0 VND, không sử dụng vật tư, theo chính sách {work.fastRepairCategory}.
            </Text>
          )}
        </View>
      ) : (
        <Text style={staffUi.secondary}>Chưa có phương án được ghi nhận.</Text>
      )}
    </View>
  );
}

const workDetailStyles = StyleSheet.create({
  section: { ...staffUi.surface, padding: 12, gap: 10 },
  facts: { gap: 0 },
  fact: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
  value: { ...staffUi.body, fontWeight: '600', flex: 1, minWidth: 0, textAlign: 'right' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  grow: { flex: 1, minWidth: 0 },
});

function WorkDetail({
  id,
  returnTo,
  returnIncidentId,
}: {
  id: string;
  returnTo?: string;
  returnIncidentId?: string;
}) {
  const { role, preview, go, staffLocationId } = useWorkspace();
  const { session } = useSession();
  const [detailTab, setDetailTab] = useState('work');
  const backLabel =
    returnTo === 'incident-detail'
      ? 'Về báo cáo sự cố'
      : returnTo === 'work-orders'
        ? 'Về danh sách công việc'
        : 'Về danh sách lệnh sửa chữa';
  const enabled =
    !preview && !!session && (role === 'Staff' || role === 'Owner') && session.roles.includes(role);
  const query = useIncidentQuery<WorkOrder>(enabled ? `${workOrderRoot}/${id}` : null);
  const work =
    role === 'Staff' && (!staffLocationId || query.data?.locationId !== staffLocationId)
      ? null
      : query.data;
  const incident = useIncidentQuery<Incident>(
    work?.incidentId ? `${incidentRoot}/${work.incidentId}` : null,
  );
  const [historyPage, setHistoryPage] = useState(1),
    [maintenancePage, setMaintenancePage] = useState(1);
  const history = useIncidentQuery<IncidentPage<IncidentActivity>>(
    work ? `${workOrderRoot}/${id}/history?page=${historyPage}&pageSize=20` : null,
  );
  const evidence = useIncidentQuery<IncidentEvidence[]>(
    work ? `${workOrderRoot}/${id}/evidence` : null,
  );
  const sourceEvidence = useIncidentQuery<IncidentEvidence[]>(
    detailTab === 'incident' && work?.incidentId
      ? `${incidentRoot}/${work.incidentId}/evidence`
      : null,
  );
  const submissionQueriesLoaded =
    !!work && !query.fetching && !query.error && !evidence.fetching && !evidence.error;
  const reviewReady = submissionQueriesLoaded && !!work?.completionActivityId;
  const hasCompletionEvidence =
    !!work?.completionActivityId &&
    !!evidence.data?.some(
      (image) =>
        image.workOrderId === id &&
        image.activityId === work.completionActivityId &&
        image.kind === 'Completion',
    );
  const missingSubmissionFields = work
    ? [
        !work.completionActivityId ? 'mốc gửi kết quả' : null,
        !work.result?.trim() ? 'kết quả sửa chữa' : null,
        work.actualCost == null ? 'chi phí thực tế' : null,
        !work.completionSubmittedAt ? 'thời điểm gửi kết quả' : null,
        work.assetProposalPending ? 'quyết định liên kết tài sản' : null,
        work.assetId && !work.assetConditionAfter?.trim() ? 'hiện trạng tài sản' : null,
        work.assetId && work.assetStatusAfter == null ? 'trạng thái tài sản' : null,
        !hasCompletionEvidence ? 'ảnh kết quả' : null,
      ].filter((value): value is string => typeof value === 'string')
    : [];
  const verificationReady =
    reviewReady && !work?.assetProposalPending && missingSubmissionFields.length === 0;
  const maintenance = useIncidentQuery<IncidentPage<MaintenanceHistory>>(
    work
      ? `${workOrderRoot}/maintenance-history?workOrderId=${id}&page=${maintenancePage}&pageSize=20`
      : null,
  );
  const { reload: reloadWork } = query,
    { reload: reloadIncident } = incident,
    { reload: reloadHistory } = history,
    { reload: reloadEvidence } = evidence,
    { reload: reloadMaintenance } = maintenance;
  const refresh = useCallback(() => {
    reloadWork();
    reloadIncident();
    reloadHistory();
    reloadEvidence();
    reloadMaintenance();
  }, [reloadWork, reloadIncident, reloadHistory, reloadEvidence, reloadMaintenance]);
  const goBack = useCallback(() => {
    if (returnTo === 'incident-detail' && returnIncidentId && idPattern.test(returnIncidentId))
      go('incident-detail', { incidentId: returnIncidentId, tab: 'work' });
    else if (returnTo === 'work-orders' && role === 'Staff') go('work-orders');
    else if (returnTo === 'staff-incidents' && role === 'Staff')
      go('staff-incidents', { tab: 'maintenance' });
    else go(role === 'Owner' ? 'owner-maintenance' : 'staff-maintenance');
  }, [go, returnTo, returnIncidentId, role]);
  const inHeader = useWorkspaceHeaderRefresh(
    refresh,
    query.fetching ||
      incident.fetching ||
      history.fetching ||
      evidence.fetching ||
      maintenance.fetching,
    {
      title: role === 'Staff' ? 'Chi tiết công việc' : undefined,
      onBack: role === 'Staff' ? goBack : undefined,
    },
  );
  return (
    <>
      {(role !== 'Staff' || !inHeader) && (
        <Action secondary onPress={goBack}>
          {backLabel}
        </Action>
      )}
      <QueryState {...query} />
      {query.data && !work && (
        <Text accessibilityRole="alert">
          Lệnh sửa chữa này không thuộc cơ sở đang làm việc. Hãy chọn đúng cơ sở trên trang chủ.
        </Text>
      )}
      {work && (
        <>
          {role === 'Staff' && (
            <NextStep
              text={
                work.costAdjustments?.some((item) => item.status === 'Pending')
                  ? 'Chờ Owner duyệt bổ sung chi phí.'
                  : workNextStep(work, work.assignedStaffId === session?.userId)
              }
            />
          )}
          <StaffWorkOverview work={work} actor={session?.userId} header />
          <StaffWorkflowTabs
            tabs={[
              { id: 'work', label: 'Công việc' },
              { id: 'incident', label: 'Sự cố' },
              { id: 'progress', label: 'Tiến độ' },
            ]}
            selected={detailTab}
            onChange={setDetailTab}
            accessibilityLabel="Chi tiết công việc"
          />
          <View style={{ display: detailTab === 'work' ? 'flex' : 'none', gap: 12 }}>
            {role === 'Staff' && <StaffWorkOverview work={work} actor={session?.userId} />}
            {role !== 'Staff' && (
              <Box>
                <Heading title="Chi tiết lệnh sửa chữa" detail={incidentText(work.status)} />
                <Info
                  label="Nguồn công việc"
                  value={work.source === 'Proactive' ? 'Bảo trì chủ động' : 'Sự cố'}
                />
                <Info label="Nội dung bảo trì" value={work.description} />
                <Info label="Cơ sở" value={work.locationName} />
                <Info label="Phòng" value={work.roomNumber} />
                <Info label="Khu vực chung" value={work.commonArea} />
                <Info label="Tài sản" value={work.assetName} />
                {work.isOverdue && <Pill tone="red">Quá hạn hoàn thành</Pill>}
                <Info label="Kết quả yêu cầu" value={work.expectedOutcome} />
                {role === 'Owner' ? (
                  <OwnerStaffName staffId={work.assignedStaffId} />
                ) : (
                  <Text>
                    Người phụ trách:{' '}
                    {work.assignedStaffId === session?.userId
                      ? 'Bạn'
                      : work.assignedStaffName || 'Nhân viên được phân công'}
                  </Text>
                )}
                <Info label="Hạn hoàn thành" value={incidentDate(work.targetCompletionAt)} />
                <Info label="Kết quả kiểm tra" value={work.inspectionResult} />
                <Info label="Phương án" value={work.proposedSolution} />
                <Info
                  label="Dự kiến hoàn thành"
                  value={
                    work.estimatedCompletionAt
                      ? incidentDate(work.estimatedCompletionAt)
                      : work.estimatedMinutes != null
                        ? `${work.estimatedMinutes} phút`
                        : null
                  }
                />
                {work.estimatedCost !== null && (
                  <Info label="Chi phí dự kiến" value={incidentMoney(work.estimatedCost)} />
                )}
                <Info label="Đơn vị sửa chữa" value={work.vendor} />
                {!!work.fastRepairPolicyVersion && (
                  <Text>
                    Sửa nhanh theo chính sách phiên bản {work.fastRepairPolicyVersion} ·{' '}
                    {work.fastRepairCategory}. Chi phí 0 VND, không dùng vật tư, chờ Owner nghiệm
                    thu kết quả.
                  </Text>
                )}
                <Text>
                  Phương án: {work.planApproved ? 'Đã được duyệt' : 'Chưa được duyệt'} ·{' '}
                  {work.canStart ? 'Được phép bắt đầu' : 'Chưa ở bước bắt đầu'}
                </Text>
                <Info
                  label="Duyệt lúc"
                  value={work.approvedAt ? incidentDate(work.approvedAt) : null}
                />
                <Info label="Kết quả Staff đã gửi" value={work.result} />
                {work.actualCost !== null && (
                  <Info label="Chi phí thực tế Staff gửi" value={incidentMoney(work.actualCost)} />
                )}
                <Info label="Lý do chênh lệch chi phí" value={work.costVarianceReason} />
                <Info label="Hiện trạng tài sản sau xử lý" value={work.assetConditionAfter} />
                <Info
                  label="Trạng thái tài sản sau xử lý"
                  value={assetStatusAfterText(work.assetStatusAfter)}
                />
                <Info
                  label="Staff gửi kết quả lúc"
                  value={
                    work.completionSubmittedAt ? incidentDate(work.completionSubmittedAt) : null
                  }
                />
                <Info
                  label="Owner nghiệm thu lúc"
                  value={work.verifiedAt ? incidentDate(work.verifiedAt) : null}
                />
                {work.status === 'PendingVerification' &&
                  submissionQueriesLoaded &&
                  !verificationReady && (
                    <Text accessibilityRole="alert">
                      Bản gửi nghiệm thu chưa đủ dữ liệu để nghiệm thu. Còn thiếu:{' '}
                      {missingSubmissionFields.join(', ')}. Bạn có thể yêu cầu Staff gửi lại kết
                      quả.
                    </Text>
                  )}
              </Box>
            )}
            {!!work.completionActivityId && detailTab === 'work' && (
              <Box>
                <Heading title="Ảnh kết quả sửa chữa" />
                <QueryState {...evidence} />
                {evidence.data
                  ?.filter(
                    (image) =>
                      image.workOrderId === id &&
                      image.kind === 'Completion' &&
                      image.activityId === work.completionActivityId,
                  )
                  .map((image) => (
                    <EvidenceImage key={image.id} incidentId={work.incidentId} evidence={image} />
                  ))}
              </Box>
            )}
            {work.effectiveCostLimit != null && (
              <WorkFacts title="Chi phí sửa chữa">
                <WorkFact
                  label="Chi phí được duyệt hiện tại"
                  value={incidentMoney(work.effectiveCostLimit)}
                />
                {work.costAdjustments?.map((item) => (
                  <Box key={item.id}>
                    <Text>
                      {incidentMoney(item.previousCost)} → {incidentMoney(item.requestedCost)}
                    </Text>
                    <Text>
                      {item.status === 'Pending'
                        ? 'Chờ duyệt'
                        : item.status === 'Approved'
                          ? 'Đã duyệt'
                          : item.status === 'Rejected'
                            ? 'Đã từ chối'
                            : 'Đã hủy'}
                    </Text>
                    <Text>{item.reason}</Text>
                    {!!item.decisionReason && <Text>Phản hồi: {item.decisionReason}</Text>}
                  </Box>
                ))}
              </WorkFacts>
            )}
            {role === 'Owner' &&
              incident.data &&
              !query.fetching &&
              !query.error &&
              !incident.fetching &&
              !incident.error &&
              incident.data.id === work.incidentId &&
              ['Submitted', 'InProgress'].includes(incident.data.status) && (
                <IncidentActionPanel
                  key={`${work.version}:${incident.data.version}`}
                  report={incident.data}
                  work={work}
                  role={role!}
                  verificationReady={verificationReady}
                />
              )}
            {role === 'Staff' && work.assignmentMode !== 'DirectExecution' && (
              <StaffWorkProposal work={work} />
            )}
            {role === 'Staff' &&
              (work.assignedStaffId !== session?.userId ? (
                <Text>
                  Lệnh này được phân công cho nhân viên khác. Bạn chỉ có thể xem hồ sơ, không thể đề
                  xuất hoặc cập nhật phương án.
                </Text>
              ) : work.incidentId ? (
                incident.data ? (
                  <IncidentActionPanel
                    key={work.id}
                    report={incident.data}
                    work={work}
                    role="Staff"
                  />
                ) : (
                  <QueryState {...incident} />
                )
              ) : (
                <IncidentActionPanel key={work.id} work={work} role="Staff" />
              ))}
            {role === 'Owner' && !query.fetching && !query.error && !work.incidentId && (
              <IncidentActionPanel
                key={work.version}
                work={work}
                role={role!}
                verificationReady={verificationReady}
              />
            )}
            {role === 'Owner' && !query.error && (
              <OwnerCompensationSummary key={work.id} work={work} />
            )}
          </View>
          {detailTab === 'incident' && (
            <Box>
              <QueryState {...incident} />
              {incident.data ? (
                <>
                  <Heading title="Sự cố liên quan" detail={incident.data.description} />
                  <IncidentPlace report={incident.data} />
                  <Info label="Mã sự cố" value={incident.data.code} />
                  <Info label="Mức độ" value={incidentText(incident.data.severity)} />
                  <Info
                    label="Thời điểm xảy ra"
                    value={
                      incident.data.incidentOccurredAt
                        ? incidentDate(incident.data.incidentOccurredAt)
                        : 'Chưa ghi nhận'
                    }
                  />
                  <Info label="Thời điểm báo cáo" value={incidentDate(incident.data.createdAt)} />
                  <QueryState {...sourceEvidence} />
                  {sourceEvidence.data
                    ?.filter((image) => image.kind === 'Report' && !image.workOrderId)
                    .map((image) => (
                      <EvidenceImage key={image.id} incidentId={work.incidentId} evidence={image} />
                    ))}
                  <Action
                    secondary
                    onPress={() => go('incident-detail', { incidentId: work.incidentId! })}
                  >
                    Xem sự cố gốc
                  </Action>
                </>
              ) : !work.incidentId ? (
                <Text>Công việc bảo trì chủ động, không có báo cáo sự cố gốc.</Text>
              ) : null}
            </Box>
          )}
          {detailTab === 'progress' && (
            <>
              <Heading title="Tiến độ công việc" />
              <QueryState {...history} />
              <QueryState {...evidence} />
              {history.data && (
                <IncidentTimeline
                  items={history.data.items}
                  owner={role === 'Owner'}
                  incidentId={work.incidentId}
                  actorId={session?.userId}
                  assignedStaffId={work.assignedStaffId}
                  assignedStaffName={work.assignedStaffName}
                  evidence={evidence.data?.filter(
                    (image) => image.workOrderId === id && (image.activityId || historyPage === 1),
                  )}
                />
              )}
              <Pager query={history} page={historyPage} setPage={setHistoryPage} />
              <Heading title="Lịch sử bảo trì và hiện trạng tài sản" />
              <QueryState {...maintenance} />
              {maintenance.data?.items.filter((item) => item.workOrderId === id).length === 0 && (
                <Text>Chưa có bản ghi bảo trì của lệnh sửa chữa này.</Text>
              )}
              {maintenance.data?.items
                .filter((item) => item.workOrderId === id)
                .map((item) => (
                  <Box key={item.id}>
                    <Heading
                      title={incidentText(item.action)}
                      detail={incidentDate(item.verifiedAt)}
                    />
                    <Info label="Hiện trạng trước" value={item.conditionBefore} />
                    <Info label="Hiện trạng sau" value={item.conditionAfter} />
                    <Info
                      label="Trạng thái trước"
                      value={item.statusBefore ? incidentText(item.statusBefore) : null}
                    />
                    <Info
                      label="Trạng thái sau"
                      value={item.statusAfter ? incidentText(item.statusAfter) : null}
                    />
                    <Info label="Chi phí thực tế" value={incidentMoney(item.actualCost)} />
                  </Box>
                ))}
              <Pager query={maintenance} page={maintenancePage} setPage={setMaintenancePage} />
            </>
          )}
        </>
      )}
    </>
  );
}

export function IncidentInbox() {
  const { api, session } = useSession();
  const { preview, go, role } = useWorkspace();
  const inTenantShell = !!React.useContext(WorkspaceHeaderContext) && role === 'Tenant';
  const [page, setPage] = useState(1);
  const query = useIncidentQuery<IncidentPage<IncidentNotification>>(
    !preview && session ? `${incidentRoot}/notifications?page=${page}&pageSize=20` : null,
  );
  const mutation = useIncidentMutation();
  return (
    <>
      {!inTenantShell && <Heading title="Thông báo sự cố và bảo trì" />}
      <QueryState {...query} />
      {query.data?.items.length === 0 && <Text>Chưa có thông báo sự cố trên trang này.</Text>}
      {query.data?.items.map((item) => (
        <Box key={item.id}>
          <Pill tone={item.highPriority ? 'red' : 'blue'}>
            {item.highPriority ? 'Ưu tiên khẩn cấp' : 'Thông báo sự cố'} ·{' '}
            {item.readAt ? 'Đã đọc' : 'Chưa đọc'}
          </Pill>
          <Text>
            {incidentText(item.event)} · {incidentDate(item.createdAt)}
          </Text>
          <Info label="Đọc lúc" value={item.readAt ? incidentDate(item.readAt) : null} />
          <Action
            disabled={mutation.busy}
            onPress={() => {
              void (async () => {
                if (!api) return;
                if (!item.readAt) {
                  const result = await mutation.run(item.id, async () => {
                    await incidentClient(api).readNotification(item.id);
                    return true;
                  });
                  if (!result) return;
                }
                if (role !== 'Tenant' && item.workOrderId)
                  go('maintenance-detail', { workOrderId: item.workOrderId });
                else if (item.incidentId) go('incident-detail', { incidentId: item.incidentId });
              })();
            }}
          >
            Mở thông báo sự cố
          </Action>
        </Box>
      ))}
      <Pager query={query} page={page} setPage={setPage} />
      {!!mutation.error && (
        <Text style={ui.red} accessibilityRole="alert">
          {mutation.error}
        </Text>
      )}
    </>
  );
}
