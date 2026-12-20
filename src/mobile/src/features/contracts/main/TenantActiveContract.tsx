import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon, Text } from 'react-native-paper';
import {
  displayContractDate,
  formatContractMoney,
  text,
  type ContractClient,
  type ContractView,
} from '../../../../../../packages/client-core/src/contracts';
import { formatBillingDecimal } from '../../../../../../packages/client-core/src/invoices';
import { Box, Heading, Pill, ui } from '../../../components/WorkspaceKit';
import { colors as c } from '../../../theme/theme';
import { ContractEvidence } from '../ContractEvidence';
import { TenantPrepaidRent } from './TenantPrepaidRent';

type HandoverStatus = 'loading' | 'confirmed' | 'pending' | 'unavailable';

export function isTenantActiveContract(contract: ContractView | undefined, role: string) {
  return (
    role === 'Tenant' &&
    contract?.status === 'Active' &&
    ['Main', 'Renewal'].includes(contract.kind)
  );
}

export function TenantActiveContract({
  api,
  contract,
  refreshRevision = 0,
}: {
  api: ContractClient;
  contract: ContractView;
  refreshRevision?: number;
}) {
  const [handover, setHandover] = useState<{
    api: ContractClient;
    id: string;
    revision: number;
    status: HandoverStatus;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const update = (status: HandoverStatus) => {
      if (!controller.signal.aborted)
        setHandover({ api, id: contract.id, revision: refreshRevision, status });
    };
    void api.handover(contract.id, controller.signal).then(
      (record) => update(record?.status === 'Confirmed' ? 'confirmed' : 'pending'),
      (error: unknown) =>
        update((error as { status?: number } | null)?.status === 404 ? 'pending' : 'unavailable'),
    );
    return () => controller.abort();
  }, [api, contract.id, refreshRevision]);
  const status =
    handover?.api === api && handover.id === contract.id && handover.revision === refreshRevision
      ? handover.status
      : 'loading';
  const charges = contract.agreedCharges
    ?.filter((charge) => charge.chargeCode !== 'RENT')
    .sort((a, b) => a.category - b.category);
  const tenants = contract.occupants
    ?.map((occupant) => occupant.label)
    .filter(Boolean)
    .join(', ');
  return (
    <View style={styles.root}>
      <Box>
        <View style={styles.roomHeader}>
          <View style={ui.grow}>
            <Heading title={contract.roomNumber ? `Phòng ${contract.roomNumber}` : 'Phòng thuê'} />
            {!!contract.locationName && <Text style={ui.muted}>{contract.locationName}</Text>}
          </View>
          <Pill tone="green">{text(contract.status)}</Pill>
        </View>
        <Value label="Người thuê" value={tenants || '—'} />
        <Value
          label="Thời hạn"
          value={`${displayContractDate(contract.startDate)} – ${displayContractDate(contract.endDate)}`}
        />
        <Value label="Giá thuê" value={`${formatContractMoney(contract.monthlyRent)} / tháng`} />
        {charges?.map((charge) => (
          <Value
            key={charge.chargeCode}
            label={
              charge.category === 1
                ? 'Giá chỉ số công tơ điện'
                : charge.category === 2
                  ? 'Giá chỉ số công tơ nước'
                  : charge.name || charge.chargeCode
            }
            value={`${formatBillingDecimal(charge.rate)} đ/${charge.category === 1 ? 'kWh' : charge.category === 2 ? 'm³' : charge.method === 2 ? 'người/tháng' : 'tháng'}`}
          />
        ))}
        {!contract.agreedCharges?.length && (
          <Text style={ui.muted}>Chưa có thông tin đơn giá đã chốt trong hợp đồng.</Text>
        )}
      </Box>
      <TenantPrepaidRent summary={contract.advanceRent} />
      <Box>
        <Heading title="Trạng thái hoàn tất" />
        <Completion label="Hợp đồng đã kích hoạt" done />
        <Completion
          label={
            status === 'confirmed'
              ? 'Phòng đã bàn giao'
              : status === 'loading'
                ? 'Đang kiểm tra trạng thái bàn giao'
                : status === 'unavailable'
                  ? 'Chưa tải được trạng thái bàn giao'
                  : 'Phòng chưa hoàn tất bàn giao'
          }
          done={status === 'confirmed'}
        />
      </Box>
      <Box>
        <Heading title="Tài liệu hợp đồng" />
        <ContractEvidence
          api={api}
          contractId={contract.id}
          contractKind={contract.kind}
          pdf
          downloadOnly
          testOnly={contract.isDevelopmentDemo}
          label={contract.isDevelopmentDemo ? 'Tải PDF hợp đồng thử nghiệm' : 'Tải PDF hợp đồng'}
        />
      </Box>
    </View>
  );
}

function Value({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={ui.muted}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

function Completion({ label, done }: { label: string; done: boolean }) {
  return (
    <View style={styles.row}>
      <Icon
        source={done ? 'check-circle-outline' : 'clock-outline'}
        size={20}
        color={done ? c.green : c.muted}
      />
      <Text style={ui.grow}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 12 },
  roomHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  value: { flex: 1, minWidth: 0, color: c.ink, textAlign: 'right', fontWeight: '600' },
});
