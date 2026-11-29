import React, { useCallback, useState } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Button, Icon, Text, TouchableRipple } from 'react-native-paper';
import type {
  TenantMeterReading,
  TenantMeterReadingPage,
} from '../../../../../../packages/client-core/src/tenantReadings';
import { formatBillingDecimal } from '../../../../../../packages/client-core/src/invoices';
import { formatInstant } from '../../../../../../packages/client-core/src/localization';
import { Box, Heading } from '../../../components/WorkspaceKit';
import { useWorkspaceHeaderRefresh } from '../../../components/WorkspaceHeaderContext';
import { Pagination, QueryState } from '../../../components/WorkspaceQueryState';
import { TenantMeterReadingEvidence } from '../../../components/TenantMeterReadingEvidence';
import { useWorkspaceQuery } from '../../workspace/useWorkspaceQuery';
import { useSession } from '../../../lib/SessionProvider';
import { loadTenantReadings } from '../../workspace/tenantFinancialLoads';
import { colors as c } from '../../../theme/theme';
import type { MobileApi } from '../../../lib/api';

const guidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function monthKey(reading: TenantMeterReading) {
  // Initial/Final readings may have no billing period.
  return (reading.billingPeriod ?? reading.readingDate).slice(0, 7);
}

function groupKey(reading: TenantMeterReading) {
  const month = monthKey(reading);
  return reading.purpose === 'Initial' ? `${month}:initial` : month;
}

function groupLabel(key: string) {
  if (key.endsWith(':initial')) return 'Khởi tạo chỉ số công tơ';
  const [year, month] = key.split('-');
  return `Tháng ${month}/${year}`;
}

function groupedByMonth(readings: TenantMeterReading[]) {
  const months = new Map<string, TenantMeterReading[]>();
  for (const reading of readings) {
    const key = groupKey(reading);
    const rows = months.get(key) ?? [];
    rows.push(reading);
    months.set(key, rows);
  }
  return [...months]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, rows]) => ({
      key,
      readings: rows.sort(
        (a, b) =>
          b.readingDate.localeCompare(a.readingDate) ||
          b.confirmedAt.localeCompare(a.confirmedAt) ||
          a.id.localeCompare(b.id),
      ),
    }));
}

async function loadMonthReadings(api: MobileApi, path: string, signal: AbortSignal) {
  const first = await loadTenantReadings(api, path, signal);
  if (first.page !== 1) throw new Error('Không tải được trang đầu của tháng.');
  const items = [...first.items];
  for (let page = 2; page <= Math.ceil(first.totalCount / first.pageSize); page++) {
    const next = await loadTenantReadings(api, path.replace('page=1&', `page=${page}&`), signal);
    if (
      next.page !== page ||
      next.pageSize !== first.pageSize ||
      next.totalCount !== first.totalCount
    )
      throw new Error('Dữ liệu chỉ số vừa thay đổi. Vui lòng tải lại.');
    items.push(...next.items);
  }
  if (
    items.length !== first.totalCount ||
    new Set(items.map((reading) => reading.id)).size !== first.totalCount
  )
    throw new Error('Chưa tải đủ chỉ số trong tháng. Vui lòng tải lại.');
  return { ...first, items };
}

function UtilityReading({ reading }: { reading: TenantMeterReading }) {
  const electric = reading.utilityType === 'Electricity';
  const label = electric ? 'Điện' : 'Nước';
  const unit = electric ? 'kWh' : 'm³';
  const isBaseline = reading.purpose === 'Initial';
  const hasConsumption = reading.consumption !== null;

  return (
    <View style={styles.reading} accessibilityLabel={label}>
      <Text variant="titleMedium" style={styles.utilityName}>
        {label}
      </Text>

      <View style={styles.usageArea}>
        <Text
          variant="titleLarge"
          style={[styles.usage, !isBaseline && !hasConsumption && styles.unknownUsage]}
        >
          {isBaseline
            ? `Chỉ số khởi tạo: ${formatBillingDecimal(reading.confirmedValue)} ${unit}`
            : `Tiêu thụ: ${reading.consumption !== null ? `${formatBillingDecimal(reading.consumption)} ${unit}` : 'Chưa có chỉ số'}`}
        </Text>
      </View>

      {!isBaseline && (
        <View style={styles.readingValues}>
          <View style={styles.valueCell}>
            <Text variant="labelSmall" style={styles.muted}>
              Chỉ số đầu kỳ
            </Text>
            <Text variant="bodyMedium" style={styles.readingValue}>
              {reading.previousValue === null
                ? 'Chưa có'
                : `${formatBillingDecimal(reading.previousValue)} ${unit}`}
            </Text>
          </View>
          <View style={styles.valueCell}>
            <Text variant="labelSmall" style={styles.muted}>
              Chỉ số cuối kỳ
            </Text>
            <Text variant="bodyMedium" style={styles.readingValue}>
              {formatBillingDecimal(reading.confirmedValue)} {unit}
            </Text>
          </View>
        </View>
      )}

      <View style={styles.details}>
        <Text variant="bodySmall" style={styles.muted}>
          Xác nhận lúc: {formatInstant(reading.confirmedAt)}
        </Text>
      </View>
      <TenantMeterReadingEvidence
        id={reading.id}
        version={reading.confirmedAt}
        label="Ảnh bằng chứng"
      />
    </View>
  );
}

function MissingUtility({ type }: { type: 'Electricity' | 'Water' }) {
  return (
    <View style={styles.missingUtility}>
      <Text variant="titleSmall" style={styles.muted}>
        {type === 'Electricity' ? 'Điện' : 'Nước'}
      </Text>
      <Text variant="bodyMedium" style={styles.missingText}>
        Chưa có chỉ số
      </Text>
    </View>
  );
}

export function TenantMeterHistoryScreen() {
  const [page, setPage] = useState(1);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const { roomId } = useLocalSearchParams<{ roomId?: string }>();
  const validRoomId =
    roomId && guidPattern.test(roomId) && roomId !== '00000000-0000-0000-0000-000000000000'
      ? roomId
      : undefined;
  const { session } = useSession();
  const query = useWorkspaceQuery<TenantMeterReadingPage>(
    session?.roles.includes('Tenant')
      ? `/api/v1/tenant/meter-readings?page=${page}&pageSize=20${validRoomId ? '&roomId=' + encodeURIComponent(validRoomId) : ''}`
      : null,
    { load: loadTenantReadings },
  );
  const reload = query.reload;
  const inShell = useWorkspaceHeaderRefresh(reload, query.loading, {
    title: 'Chỉ số điện nước theo tháng',
  });
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );
  const groups = groupedByMonth(query.data?.items ?? []);
  const selected = groups.find((group) => group.key === selectedMonth);

  return (
    <>
      {!inShell && <Heading title="Chỉ số điện nước theo tháng" />}
      <QueryState {...query} />
      {!query.loading && !query.error && query.data?.items.length === 0 && (
        <Box style={styles.empty}>
          <Text variant="titleMedium" style={styles.utilityName}>
            Chưa có chỉ số đã xác nhận trong thời gian ở của bạn.
          </Text>
        </Box>
      )}
      {groups.map((group) => (
        <Box key={group.key} style={styles.monthCard}>
          <TouchableRipple
            accessibilityRole="button"
            accessibilityLabel={groupLabel(group.key)}
            onPress={() => setSelectedMonth(group.key)}
          >
            <View style={styles.monthRow}>
              <Icon source="calendar-month-outline" size={22} color={c.blue} />
              <Text variant="titleMedium" style={styles.monthHeading}>
                {groupLabel(group.key)}
              </Text>
              <Icon source="chevron-right" size={24} color={c.muted} />
            </View>
          </TouchableRipple>
        </Box>
      ))}
      {selected && (
        <MonthDetails
          key={selected.key}
          group={selected.key}
          readings={selected.readings}
          completeHistory={query.data!.totalCount <= query.data!.items.length}
          roomId={validRoomId}
          onClose={() => setSelectedMonth(null)}
        />
      )}
      {query.data && query.data.totalCount > query.data.pageSize && (
        <Pagination
          page={page}
          total={query.data.totalCount}
          pageSize={query.data.pageSize}
          loading={query.loading}
          onChange={(next) => {
            setSelectedMonth(null);
            setPage(next);
          }}
        />
      )}
    </>
  );
}

function MonthDetails({
  group,
  readings,
  completeHistory,
  roomId,
  onClose,
}: {
  group: string;
  readings: TenantMeterReading[];
  completeHistory: boolean;
  roomId?: string;
  onClose: () => void;
}) {
  const month = group.split(':')[0];
  const query = useWorkspaceQuery<TenantMeterReadingPage>(
    completeHistory
      ? null
      : `/api/v1/tenant/meter-readings?page=1&pageSize=100&readingMonth=${month}-01${roomId ? '&roomId=' + encodeURIComponent(roomId) : ''}`,
    { load: loadMonthReadings },
  );
  const entries = completeHistory
    ? readings
    : query.data && groupedByMonth(query.data.items).find((entry) => entry.key === group)?.readings;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.modalPanel} accessibilityViewIsModal>
          <View style={styles.modalHeader}>
            <Text variant="titleLarge" style={styles.monthHeading}>
              {groupLabel(group)}
            </Text>
            <Button onPress={onClose}>Đóng</Button>
          </View>
          <ScrollView contentContainerStyle={styles.modalBody}>
            {!completeHistory && <QueryState {...query} />}
            {entries &&
              (['Electricity', 'Water'] as const).map((type, index) => {
                const utilityEntries = entries.filter((reading) => reading.utilityType === type);
                return (
                  <View key={type} style={styles.utilityGroup}>
                    {index > 0 && <View style={styles.divider} />}
                    {utilityEntries.length === 0 ? (
                      <MissingUtility type={type} />
                    ) : (
                      utilityEntries.map((reading) => (
                        <UtilityReading key={reading.id} reading={reading} />
                      ))
                    )}
                  </View>
                );
              })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  muted: { color: c.muted },
  monthHeading: { color: c.navy, flex: 1 },
  monthCard: { padding: 0, overflow: 'hidden', borderColor: c.border },
  monthRow: { flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12 },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
    backgroundColor: 'rgba(14,27,47,0.55)',
  },
  modalPanel: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '85%',
    backgroundColor: c.white,
    borderRadius: 14,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderColor: c.border,
  },
  modalBody: { padding: 16, gap: 16 },
  utilityGroup: { gap: 16 },
  divider: { height: 1, backgroundColor: c.border },
  reading: { gap: 12 },
  utilityName: { color: c.navy, flexShrink: 1 },
  usageArea: { gap: 3 },
  usage: { color: c.navy, fontVariant: ['tabular-nums'], flexShrink: 1 },
  unknownUsage: { color: c.muted },
  readingValues: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  valueCell: { flexGrow: 1, flexBasis: '45%', minWidth: 116, gap: 4 },
  readingValue: { color: c.ink, fontVariant: ['tabular-nums'] },
  details: { gap: 4 },
  missingUtility: { paddingVertical: 8, gap: 5 },
  missingText: { color: c.ink },
  empty: { gap: 8, borderColor: c.border },
});
