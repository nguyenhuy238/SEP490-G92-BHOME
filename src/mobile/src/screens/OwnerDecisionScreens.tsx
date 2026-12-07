import { OwnerApprovalQueue } from '../features/owner/OwnerApprovalQueue';
import { ownerQueuePolicy } from '../features/owner/ownerQueryPolicy';
import {
  OwnerAdjustmentDecision,
  OwnerPaymentDecision,
} from '../features/owner/OwnerFinancialActions';
import React, { useMemo, useState } from 'react';
import { Text } from 'react-native-paper';
import { useLocalSearchParams } from 'expo-router';
import {
  adjustmentClient,
  adjustmentStatus,
  type Adjustment,
} from '../../../../packages/client-core/src/adjustments';
import { businessToday, formatContractMoney } from '../../../../packages/client-core/src/contracts';
import {
  formatFinanceMoney,
  type FinancialReport,
} from '../../../../packages/client-core/src/finance';
import {
  paymentText,
  type BankTransfer,
  type DebtSummary,
} from '../../../../packages/client-core/src/payments';
import type { Page } from '../../../../packages/client-core/src/invoices';
import { OwnerWebNotice } from '../components/OwnerWebNotice';
import { formatInstant } from '../../../../packages/client-core/src/localization';
import { useWorkspaceQuery } from '../features/workspace/useWorkspaceQuery';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';
import { useSession } from '../lib/SessionProvider';
import type { Named } from '../lib/api';
import { Action, Box, Heading, Metric, Pill, Row, ui } from '../components/WorkspaceKit';
import { ChoiceField } from '../components/WorkflowControls';
import { Pagination, QueryState } from '../components/WorkspaceQueryState';
import { AdjustmentEvidenceImage } from '../features/tenant/billing/TenantAdjustmentPanel';

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function OwnerApprovalCenterScreen({
  initialLocationId = '',
}: { initialLocationId?: string } = {}) {
  return (
    <>
      <OwnerApprovalQueue initialLocationId={initialLocationId} />
    </>
  );
}

export function OwnerAdjustmentListScreen() {
  const { go } = useWorkspace();
  const { session } = useSession();
  const owner = !!session?.roles.includes('Owner');
  const params = useLocalSearchParams<{ locationId?: string }>();
  const [locationId, setLocationId] = useState(
    params.locationId && idPattern.test(params.locationId) ? params.locationId : '',
  );
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('Pending');
  const locations = useWorkspaceQuery<Named[]>(owner ? '/api/v1/capture/locations' : null);
  const query = useWorkspaceQuery<Page<Adjustment>>(
    owner
      ? `/api/v1/invoice-adjustments?page=${page}&pageSize=20${status ? `&status=${status}` : ''}${locationId ? '&locationId=' + encodeURIComponent(locationId) : ''}`
      : null,
    { cache: ownerQueuePolicy },
  );
  if (!owner) return null;
  return (
    <>
      <Heading
        title="Điều chỉnh hóa đơn"
        detail="Owner xem bằng chứng và quyết định từng yêu cầu"
      />
      <QueryState {...locations} />
      <ChoiceField
        label="Cơ sở"
        value={locationId}
        options={[{ id: '', label: 'Tất cả cơ sở' }, ...(locations.data ?? [])]}
        onChange={(value) => {
          setLocationId(value);
          setPage(1);
        }}
      />
      <ChoiceField
        label="Trạng thái"
        value={status}
        options={[
          { id: 'Pending', label: 'Chờ xử lý' },
          { id: 'Approved', label: 'Đã duyệt' },
          { id: 'Rejected', label: 'Đã từ chối' },
          { id: '', label: 'Tất cả' },
        ]}
        onChange={(value) => {
          setStatus(value);
          setPage(1);
        }}
      />
      <QueryState {...query} />
      {!query.error &&
        query.data?.items.map((item) => (
          <Box key={item.id}>
            <Row spread>
              <Pill>{adjustmentStatus(item.status)}</Pill>
              <Text style={ui.muted}>{formatInstant(item.submittedAt)}</Text>
            </Row>
            <Heading
              title={`${item.locationName} · Phòng ${item.roomNumber}`}
              detail={`Kỳ ${item.billingPeriod}`}
            />
            <Text>{item.reason}</Text>
            <Text style={ui.money}>
              {formatContractMoney(item.currentAmount)} →{' '}
              {item.proposedAmount === null
                ? 'Chưa đề xuất'
                : formatContractMoney(item.proposedAmount)}
            </Text>
            <Action onPress={() => go('owner-adjustment-detail', { adjustmentId: item.id })}>
              Xem và quyết định
            </Action>
          </Box>
        ))}
      {!query.error && query.data?.items.length === 0 && (
        <Box>
          <Text>Không có yêu cầu phù hợp.</Text>
        </Box>
      )}
      {!query.error && query.data && (
        <Pagination
          page={page}
          total={query.data.totalCount}
          loading={query.fetching}
          onChange={setPage}
        />
      )}
    </>
  );
}

export function OwnerAdjustmentReviewScreen() {
  const { adjustmentId } = useLocalSearchParams<{ adjustmentId?: string }>();
  const { api, session } = useSession();
  const owner = !!session?.roles.includes('Owner');
  const { go } = useWorkspace();
  const id = adjustmentId && idPattern.test(adjustmentId) ? adjustmentId : '';
  const query = useWorkspaceQuery<Adjustment>(
    owner && id ? `/api/v1/invoice-adjustments/${id}` : null,
    {
      cache: ownerQueuePolicy,
    },
  );
  const client = useMemo(() => (api ? adjustmentClient(api.request.bind(api)) : null), [api]);
  const item = query.data?.id === id ? query.data : null;
  if (!owner) return null;
  if (!id)
    return (
      <Box>
        <Text>Mã yêu cầu điều chỉnh không hợp lệ.</Text>
      </Box>
    );
  return (
    <>
      <Action secondary onPress={() => go('owner-adjustments')}>
        Về danh sách điều chỉnh
      </Action>
      <QueryState {...query} />
      <Action secondary disabled={query.fetching} onPress={query.reload}>
        Tải lại yêu cầu
      </Action>
      {!query.error && query.data && !item && (
        <Text accessibilityRole="alert">Dữ liệu không khớp yêu cầu đang xem.</Text>
      )}
      {item && (query.error || query.stale) && (
        <Text accessibilityRole="alert" style={ui.muted}>
          Dữ liệu lần tải trước, chưa được xác minh lại. Hãy tải lại trước khi quyết định.
        </Text>
      )}
      {item && (
        <>
          <Box>
            <Row spread>
              <Pill>{adjustmentStatus(item.status)}</Pill>
              <Text style={ui.muted}>{formatInstant(item.submittedAt)}</Text>
            </Row>
            <Heading
              title={`${item.locationName} · Phòng ${item.roomNumber}`}
              detail={`Hóa đơn kỳ ${item.billingPeriod}`}
            />
            <Text>Lý do Tenant: {item.reason}</Text>
            <Text>Số tiền khi gửi yêu cầu: {formatContractMoney(item.currentAmount)}</Text>
            <Text>
              Khoản phí hiện tại:{' '}
              {item.currentChargeAmount == null
                ? 'Chưa xác định'
                : formatContractMoney(item.currentChargeAmount)}
            </Text>
            <Text>
              Tenant đề xuất:{' '}
              {item.proposedAmount === null
                ? 'Không nhập'
                : formatContractMoney(item.proposedAmount)}
            </Text>
            <Text>
              Trạng thái khi gửi yêu cầu:{' '}
              {item.invoiceStatus === 'Draft'
                ? 'Bản nháp'
                : item.invoiceStatus === 'Final'
                  ? 'Đã phát hành'
                  : item.invoiceStatus}
            </Text>
            {item.currentInvoice?.id === item.invoiceId && (
              <>
                <Text>
                  Hóa đơn hiện tại:{' '}
                  {item.currentInvoice.status === 'Draft'
                    ? 'Bản nháp'
                    : item.currentInvoice.status === 'Final'
                      ? 'Đã phát hành'
                      : item.currentInvoice.status}
                </Text>
                {item.currentInvoice.lines.map((line) => (
                  <Text key={line.id}>
                    {line.name}: {formatContractMoney(line.amount)}
                  </Text>
                ))}
              </>
            )}
            {item.financials && (
              <>
                <Text>
                  Phải thu hiện hành: {formatContractMoney(item.financials.effectivePayableAmount)}
                </Text>
                <Text>
                  Đã phân bổ: {formatContractMoney(item.financials.allocatedPayments)} · Còn nợ:{' '}
                  {formatContractMoney(item.financials.outstandingAmount)}
                </Text>
                <Text>
                  Tiền thừa cần đối soát:{' '}
                  {formatContractMoney(item.financials.potentialExcessAmount)}
                </Text>
              </>
            )}
            <Text>Bằng chứng: {item.evidence.length} ảnh/tệp</Text>
            {client &&
              item.evidence.map((file, index) => (
                <AdjustmentEvidenceImage
                  key={file.id}
                  client={client}
                  id={item.id}
                  fileId={file.id}
                  mime={file.contentType}
                  number={index + 1}
                />
              ))}
          </Box>
          {item.currentInvoice && (
            <OwnerAdjustmentDecision
              key={`${session?.userId}:${item.id}:${item.version}:${item.currentInvoice.version}:${item.currentFinancialVersion}`}
              item={item}
              onChanged={query.reload}
              fresh={!query.loading && !query.fetching && !query.error && !query.stale}
              reviewToken={String(query.updatedAt)}
            />
          )}
          {item.decision && (
            <Box>
              <Heading title="Kết quả" />
              <Text>{item.decision.reason}</Text>
              <Text>{formatInstant(item.decision.decidedAt)}</Text>
            </Box>
          )}
        </>
      )}
    </>
  );
}

export function OwnerPaymentListScreen() {
  const { go } = useWorkspace();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('PendingReview');
  const query = useWorkspaceQuery<Page<BankTransfer>>(
    `/api/v1/payment-transactions?page=${page}&pageSize=20${status ? `&paymentStatus=${status}` : ''}`,
    { cache: ownerQueuePolicy },
  );
  return (
    <>
      <Heading
        title="Đối soát giao dịch"
        detail="Chỉ xác nhận sau khi đã đối chiếu sao kê ngân hàng"
      />
      <ChoiceField
        label="Trạng thái"
        value={status}
        options={[
          { id: 'PendingReview', label: 'Chờ đối soát' },
          { id: 'Allocated', label: 'Đã phân bổ' },
          { id: 'Rejected', label: 'Đã từ chối' },
          { id: '', label: 'Tất cả' },
        ]}
        onChange={(v) => {
          setStatus(v);
          setPage(1);
        }}
      />
      <QueryState {...query} />
      {query.data?.items.map((item) => (
        <Box key={item.id}>
          <Row spread>
            <Pill>{paymentText(item.status)}</Pill>
            <Text>{formatInstant(item.occurredAt)}</Text>
          </Row>
          <Heading title={formatContractMoney(item.amount)} detail={item.bankReference} />
          <Text>{item.transferDescription || 'Không có nội dung chuyển khoản'}</Text>
          <Action onPress={() => go('owner-payment-detail', { paymentId: item.id })}>
            Kiểm tra giao dịch
          </Action>
        </Box>
      ))}
      {query.data?.items.length === 0 && (
        <Box>
          <Text>Không có giao dịch phù hợp.</Text>
        </Box>
      )}
      {query.data && (
        <Pagination
          page={page}
          total={query.data.totalCount}
          loading={query.loading}
          onChange={setPage}
        />
      )}
    </>
  );
}

export function OwnerPaymentReviewScreen() {
  const { paymentId } = useLocalSearchParams<{ paymentId?: string }>();
  const id = paymentId && idPattern.test(paymentId) ? paymentId : '';
  const { go } = useWorkspace();
  const transfer = useWorkspaceQuery<BankTransfer>(
    id ? `/api/v1/payment-transactions/${id}` : null,
    { cache: ownerQueuePolicy },
  );
  if (!id)
    return (
      <Box>
        <Text>Mã giao dịch không hợp lệ.</Text>
      </Box>
    );
  const item = transfer.data;
  return (
    <>
      <Action secondary onPress={() => go('owner-payments')}>
        Về danh sách giao dịch
      </Action>
      <QueryState {...transfer} />
      {item && (
        <>
          <Box>
            <Row spread>
              <Pill>{paymentText(item.status)}</Pill>
              <Text>{formatInstant(item.occurredAt)}</Text>
            </Row>
            <Heading
              title={formatContractMoney(item.amount)}
              detail={`${item.providerIdentity.startsWith('SEPAY:') ? (item.providerIdentity === 'SEPAY:TEST' ? 'SePay thử nghiệm' : 'SePay') : 'Sao kê ngân hàng'} · ${item.bankReference}`}
            />
            <Text>Nội dung: {item.transferDescription}</Text>
            <Text>Tham chiếu sao kê: {item.statementReference}</Text>
            <Text>Căn cứ xác minh: {item.verificationReason}</Text>
            <Text>{item.isDevelopmentDemo ? 'Dữ liệu thử nghiệm' : 'Giao dịch thực tế'}</Text>
            {item.allocatedAmount !== undefined && (
              <Text>Đã phân bổ: {formatContractMoney(item.allocatedAmount)}</Text>
            )}
            {item.unallocatedAmount !== undefined && (
              <Text>Chưa phân bổ: {formatContractMoney(item.unallocatedAmount)}</Text>
            )}
            {item.reason && <Text>{paymentText(item.reason)}</Text>}
            {!!item.allocatedDepositContractId && (
              <Action
                secondary
                onPress={() =>
                  go('signing', {
                    contractId: item.allocatedDepositContractId!,
                    section: 'signing',
                  })
                }
              >
                Xem hợp đồng nhận cọc
              </Action>
            )}
          </Box>
          {!transfer.loading && !transfer.error && (
            <OwnerPaymentDecision
              key={`${item.id}:${transfer.updatedAt}`}
              item={item}
              onChanged={transfer.reload}
            />
          )}
          <Action secondary onPress={() => go('signing')}>
            Đối chiếu cọc theo hợp đồng
          </Action>
          <OwnerWebNotice task="Xử lý khoản hoàn tiền và người trả bên ngoài" />
        </>
      )}
    </>
  );
}

interface Announcement {
  id: string;
  title: string;
  body: string;
  status: string;
  recipientCount: number;
  sentAt: string | null;
}
export function OwnerAnnouncementScreen() {
  const sent = useWorkspaceQuery<Announcement[]>('/api/v1/announcements/sent?page=1&pageSize=20');
  return (
    <>
      <OwnerWebNotice task="Soạn và gửi thông báo cho Tenant" />
      <Action secondary onPress={sent.reload}>
        Tải lại thông báo đã gửi
      </Action>
      <Heading title="Đã gửi gần đây" />
      <QueryState {...sent} />
      {sent.data?.length === 0 && <Text>Chưa có thông báo đã gửi.</Text>}
      {sent.data?.map((x) => (
        <Box key={x.id}>
          <Heading title={x.title} detail={x.sentAt ? formatInstant(x.sentAt) : x.status} />
          <Text>{x.body}</Text>
          <Text>{x.recipientCount} người nhận</Text>
        </Box>
      ))}
    </>
  );
}

export function OwnerFinanceScreen({
  initialLocationId = '',
}: { initialLocationId?: string } = {}) {
  const { session } = useSession();
  const owner = !!session?.roles.includes('Owner');
  const today = businessToday();
  const [locationId, setLocationId] = useState(
    idPattern.test(initialLocationId) ? initialLocationId : '',
  );
  const from = `${today.slice(0, 8)}01`;
  const locations = useWorkspaceQuery<Named[]>(owner ? '/api/v1/capture/locations' : null);
  const query = useWorkspaceQuery<FinancialReport>(
    owner
      ? `/api/v1/financial-reports?from=${from}&to=${today}${locationId ? `&locationId=${locationId}` : ''}`
      : null,
  );
  const t = !query.error && !query.stale ? query.data?.total : null;
  const debt = useWorkspaceQuery<DebtSummary>(
    owner ? `/api/v1/debts/summary${locationId ? `?locationId=${locationId}` : ''}` : null,
  );
  if (!owner) return null;
  return (
    <>
      <Heading
        title="Tài chính tháng này"
        detail="Số liệu quản trị từ giao dịch đã xác minh; không phải báo cáo thuế"
      />
      <QueryState {...locations} />
      <ChoiceField
        label="Cơ sở"
        value={locationId}
        options={[
          { id: '', label: 'Toàn chuỗi' },
          ...(locations.data ?? []).map((x) => ({ id: x.id, label: x.label })),
        ]}
        onChange={setLocationId}
      />
      <QueryState {...query} />
      <QueryState {...debt} />
      {(query.stale || debt.stale) && (
        <Box>
          <Text accessibilityRole="alert">Số liệu tài chính chưa được xác minh lại.</Text>
          <Action
            secondary
            onPress={() => {
              query.reload();
              debt.reload();
            }}
          >
            Tải lại số liệu
          </Action>
        </Box>
      )}
      {!debt.error && !debt.stale && debt.data && (
        <Box>
          <Text>
            Hóa đơn quá hạn: {debt.data.overdueInvoiceCount} · Nợ quá hạn:{' '}
            {formatContractMoney(debt.data.overdueAmount)}
          </Text>
        </Box>
      )}
      {t && (
        <>
          <Row>
            <Metric
              label="Thực thu"
              value={formatContractMoney(t.verifiedCollections)}
              detail="Đã xác minh"
              icon="cash-check"
            />
            <Metric
              label="Công nợ"
              value={formatContractMoney(t.outstandingNow)}
              detail="Dư nợ hiện tại"
              icon="receipt-text-clock-outline"
            />
          </Row>
          <Row>
            <Metric
              label="Chi phí vận hành"
              value={formatContractMoney(t.operatingExpenses)}
              detail="Trong kỳ"
              icon="cash-minus"
            />
            <Metric
              label="Lợi nhuận vận hành"
              value={formatFinanceMoney(t.operatingProfit)}
              detail="Thu trừ chi phí"
              icon="chart-line"
            />
          </Row>
          <Box>
            <Text>
              Phòng đang ở: {t.occupiedRooms}/{t.totalRooms}
            </Text>
            <Text>Vốn đầu tư: {formatContractMoney(t.initialInvestment)}</Text>
            {query.data?.capital.recoveryPercent != null && (
              <Text>Thu hồi vốn: {query.data.capital.recoveryPercent}%</Text>
            )}
            {query.data?.capital.unavailableReason && (
              <Text style={ui.muted}>
                Chưa tính được payback: {query.data.capital.unavailableReason}
              </Text>
            )}
          </Box>
        </>
      )}
    </>
  );
}
