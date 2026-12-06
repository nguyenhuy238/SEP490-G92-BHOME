import React from 'react';
import { StyleSheet, View } from 'react-native';
import {
  ActivityIndicator,
  Button,
  Icon,
  IconButton,
  Text,
  TouchableRipple,
} from 'react-native-paper';
import {
  displayContractDate,
  holdingExpiryMessages,
  formatContractMoney,
  text,
} from '../../../../../../packages/client-core/src/contracts';
import { Action, Box, Heading, Pill, ui } from '../../../components/WorkspaceKit';
import { ChoiceField } from '../../../components/WorkflowControls';
import { useWorkspaceHeaderRefresh } from '../../../components/WorkspaceHeaderContext';
import { useTenantTenancy } from './useTenantTenancy';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import { colors as c } from '../../../theme/theme';

function Field({
  label,
  value,
  money = false,
  half = false,
}: {
  label: string;
  value: string;
  money?: boolean;
  half?: boolean;
}) {
  return (
    <View style={[styles.field, half && styles.half]}>
      <Text variant="labelSmall" style={ui.muted}>
        {label}
      </Text>
      <Text variant="bodyMedium" style={money ? ui.money : styles.value}>
        {value}
      </Text>
    </View>
  );
}
function Feedback({
  loading,
  error,
  retry,
  label,
}: {
  loading: boolean;
  error: string;
  retry: () => void;
  label: string;
}) {
  if (loading)
    return (
      <View style={styles.feedback}>
        <ActivityIndicator size="small" />
        <Text style={ui.muted}>{label}</Text>
      </View>
    );
  if (!error) return null;
  return (
    <View style={styles.feedback}>
      <Text accessibilityRole="alert" style={[ui.grow, ui.red]}>
        {error}
      </Text>
      <Button compact onPress={retry}>
        Thử lại
      </Button>
    </View>
  );
}

function ExpandableDetails({
  title,
  summary,
  expanded,
  onPress,
  children,
}: {
  title: string;
  summary: string;
  expanded: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <View>
      <TouchableRipple
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint={summary}
        accessibilityState={{ expanded }}
        style={styles.sectionToggle}
      >
        <View style={styles.sectionToggleContent}>
          <View style={ui.grow}>
            <Text variant="titleMedium" style={styles.sectionTitle}>
              {title}
            </Text>
            <Text variant="bodySmall" style={ui.muted}>
              {summary}
            </Text>
          </View>
          <Icon source={expanded ? 'chevron-up' : 'chevron-down'} size={22} color={c.muted} />
        </View>
      </TouchableRipple>
      {expanded && <View style={styles.sectionBody}>{children}</View>}
    </View>
  );
}

type TenantScope = ReturnType<typeof useTenantTenancy>;

// Remount on contract change so an expanded section from a different tenancy
// never stays open while the new contract's data is loading.
function RoomMembers({ contract }: { contract: NonNullable<TenantScope['detail']['data']> }) {
  const [occupantsOpen, setOccupantsOpen] = React.useState(false);
  const members = contract.roomOccupants ?? contract.occupants ?? [];
  return (
    <Box style={styles.moreDetails}>
      <ExpandableDetails
        title="Thành viên trong phòng"
        summary={`${members.length} người`}
        expanded={occupantsOpen}
        onPress={() => setOccupantsOpen((value) => !value)}
      >
        {members.length ? (
          members.map((person) => (
            <View key={person.id} style={styles.person}>
              <View style={styles.avatar}>
                <Icon source="account-outline" size={20} color={c.primary} />
              </View>
              <Text style={ui.grow}>{person.label}</Text>
            </View>
          ))
        ) : (
          <Text style={ui.muted}>Chưa có thông tin thành viên.</Text>
        )}
      </ExpandableDetails>
    </Box>
  );
}
export function TenantRoomScreen() {
  const scope = useTenantTenancy();
  const { go } = useWorkspace();
  const busy = scope.contracts.loading || scope.detail.loading;
  const inShell = useWorkspaceHeaderRefresh(scope.reload, busy, { title: 'Phòng của tôi' });
  const contract = scope.detail.data;
  const multiplePages = (scope.contracts.data?.totalCount ?? 0) > 20;
  const openContract = () => {
    if (contract) go('contract', { contractId: contract.id, section: 'overview' });
  };
  return (
    <>
      {!inShell && (
        <View style={styles.header}>
          <View style={ui.grow}>
            <Heading title="Phòng của tôi" detail="Thông tin phòng thuê và hợp đồng hiện hành" />
          </View>
          <IconButton
            icon="refresh"
            accessibilityLabel="Tải lại phòng của tôi"
            disabled={busy}
            onPress={scope.reload}
          />
        </View>
      )}
      <Feedback {...scope.contracts} retry={scope.contracts.reload} label="Đang tải phòng thuê…" />
      {!scope.contracts.loading && !scope.contracts.error && !scope.items.length && (
        <Box style={styles.card}>
          <Text variant="titleMedium">Chưa có hợp đồng đang hiệu lực trên trang này.</Text>
          <Text style={ui.muted}>Phòng thuê sẽ hiển thị theo hợp đồng được cấp quyền.</Text>
          <Button compact onPress={() => go('contract')}>
            Xem hợp đồng của tôi
          </Button>
        </Box>
      )}
      {(scope.items.length > 1 ||
        ((multiplePages || scope.selectionUnavailable) && scope.items.length > 0)) && (
        <ChoiceField
          label="Chọn hợp đồng đang thuê"
          value={scope.current?.id ?? ''}
          onChange={scope.select}
          options={scope.items.map((item) => ({
            id: item.id,
            label: `Phòng ${item.roomNumber} · ${item.locationName} · ${displayContractDate(item.startDate)} – ${displayContractDate(item.endDate)} · ${text(item.kind)}`,
          }))}
        />
      )}
      {!scope.contracts.loading && (scope.items.length > 1 || multiplePages) && !scope.selected && (
        <Text style={ui.muted}>Chọn hợp đồng để xem thông tin phòng.</Text>
      )}
      {scope.selectionUnavailable && (
        <Text accessibilityRole="alert" style={ui.muted}>
          Hợp đồng đã chọn không còn trên trang này. Hãy chọn lại hợp đồng; phòng không được tự
          chuyển.
        </Text>
      )}
      {scope.current && (
        <>
          <Feedback
            {...scope.detail}
            retry={scope.detail.reload}
            label="Đang tải thông tin hợp đồng…"
          />
          {contract && (
            <>
              <Box style={styles.primaryCard}>
                <View style={styles.roomHeading}>
                  <View style={ui.grow}>
                    <Text variant="headlineMedium" style={styles.room}>
                      Phòng {contract.roomNumber}
                    </Text>
                    <Text style={ui.muted}>{contract.locationName}</Text>
                  </View>
                  <Pill tone={contract.status === 'Active' ? 'green' : 'neutral'}>
                    {text(contract.status)}
                  </Pill>
                </View>
                {holdingExpiryMessages(contract).map((message) => (
                  <Text key={message}>{message}</Text>
                ))}
                <Text variant="labelMedium" style={ui.muted}>
                  {text(contract.kind)}
                </Text>
                <View style={styles.rentBlock}>
                  <Text variant="labelMedium" style={ui.muted}>
                    Giá thuê / tháng
                  </Text>
                  <Text variant="headlineMedium" style={styles.rentValue}>
                    {formatContractMoney(contract.monthlyRent)}
                  </Text>
                </View>
                <View style={styles.grid}>
                  <Field
                    half
                    label="Ngày bắt đầu"
                    value={displayContractDate(contract.startDate)}
                  />
                  <Field half label="Ngày kết thúc" value={displayContractDate(contract.endDate)} />
                </View>
                <Field
                  label="Tiền cọc yêu cầu"
                  value={formatContractMoney(contract.requiredDeposit)}
                  money
                />
                <Action onPress={openContract} minHeight={48}>
                  Xem hợp đồng và quyền lợi
                </Action>
              </Box>
              <RoomMembers key={contract.id} contract={contract} />
            </>
          )}
        </>
      )}
      {scope.contracts.data && scope.contracts.data.totalCount > 20 && (
        <View style={styles.paging}>
          <IconButton
            icon="chevron-left"
            accessibilityLabel="Trang hợp đồng trước"
            disabled={busy || scope.page <= 1}
            onPress={() => scope.setPage(scope.page - 1)}
          />
          <Text style={ui.muted}>
            Trang {scope.page} / {Math.ceil(scope.contracts.data.totalCount / 20)}
          </Text>
          <IconButton
            icon="chevron-right"
            accessibilityLabel="Trang hợp đồng sau"
            disabled={busy || scope.page * 20 >= scope.contracts.data.totalCount}
            onPress={() => scope.setPage(scope.page + 1)}
          />
        </View>
      )}
    </>
  );
}
const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { gap: 12, padding: 16, borderColor: c.border },
  primaryCard: { gap: 14, padding: 16, borderColor: c.border },
  rentBlock: { gap: 4, paddingVertical: 4 },
  rentValue: { color: c.navy, fontVariant: ['tabular-nums'] },
  moreDetails: { gap: 0, padding: 0, borderColor: c.border, overflow: 'hidden' },
  sectionTitle: { color: c.navy },
  sectionToggle: { minHeight: 62, justifyContent: 'center' },
  sectionToggleContent: { flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14 },
  sectionBody: { gap: 12, paddingHorizontal: 14, paddingBottom: 16 },
  roomHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  room: { color: c.navy, flexShrink: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  field: { minWidth: 0, gap: 4 },
  half: { flexGrow: 1, flexBasis: '45%', minWidth: 100 },
  value: { color: c.ink, flexShrink: 1 },
  person: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: c.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  feedback: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  paging: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});
