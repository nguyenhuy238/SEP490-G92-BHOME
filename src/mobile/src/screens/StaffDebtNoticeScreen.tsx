import React, { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Button, Text } from 'react-native-paper';
import type { DebtInvoice } from '../../../../packages/client-core/src/payments';
import type { Page } from '../../../../packages/client-core/src/invoices';
import { formatVnd } from '../../../../packages/client-core/src/localization';
import { displayContractDate } from '../../../../packages/client-core/src/contracts';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';
import { useWorkspaceQuery } from '../features/workspace/useWorkspaceQuery';
import { QueryState, Pagination } from '../components/WorkspaceQueryState';
import { Box, Heading } from '../components/WorkspaceKit';
import { useWorkspaceHeaderRefresh } from '../components/WorkspaceHeaderContext';

// Staff receives the existing minimal debt DTO. No owner financial detail or
// client-side payment confirmation is added by opening a notification.
export function StaffDebtNoticeScreen() {
  const { invoiceId } = useLocalSearchParams<{ invoiceId?: string }>();
  const { role, staffLocationId } = useWorkspace();
  const [page, setPage] = useState(1);
  const valid =
    !invoiceId ||
    (typeof invoiceId === 'string' &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(invoiceId) &&
      invoiceId !== '00000000-0000-0000-0000-000000000000');
  const path =
    role === 'Staff' && staffLocationId && valid
      ? `/api/v1/debts?page=${page}&pageSize=20&locationId=${encodeURIComponent(staffLocationId)}${invoiceId ? `&invoiceIds=${invoiceId}` : ''}`
      : null;
  const query = useWorkspaceQuery<Page<DebtInvoice>>(path, { notifyError: false });
  const inShell = useWorkspaceHeaderRefresh(query.reload, query.loading, {
    title: 'Theo dõi công nợ',
  });
  if (role !== 'Staff' || !valid) return <Text>Không thể mở thông tin công nợ này.</Text>;
  if (!staffLocationId) return <Text>Chọn cơ sở được phân công để xem công nợ.</Text>;
  const items = (query.data?.items ?? []).filter(
    (item) => item.locationId === staffLocationId && (!invoiceId || item.invoiceId === invoiceId),
  );
  return (
    <>
      <Heading title="Theo dõi công nợ" detail="Công nợ trong cơ sở được phân công" />
      {!inShell && (
        <Button onPress={query.reload} disabled={query.loading}>
          Làm mới
        </Button>
      )}
      <QueryState {...query} />
      {!query.loading && !query.error && !items.length && (
        <Text>Không còn công nợ cần theo dõi hoặc bạn không còn quyền truy cập.</Text>
      )}
      {!query.error &&
        items.map((item) => (
          <Box key={item.invoiceId}>
            <Text variant="titleMedium">
              Phòng {item.roomNumber} · {item.locationName}
            </Text>
            <Text>Kỳ hóa đơn: {displayContractDate(item.billingPeriod)}</Text>
            <Text>Còn phải trả: {formatVnd(Number(item.outstandingAmount))}</Text>
            <Text>Hạn thanh toán: {displayContractDate(item.dueDate)}</Text>
            <Text>
              {item.overdueDays > 0 ? `Quá hạn ${item.overdueDays} ngày` : 'Chưa quá hạn'}
            </Text>
            <Text>Phối hợp với khách thuê và chủ nhà để theo dõi thanh toán.</Text>
          </Box>
        ))}
      {!invoiceId && query.data && (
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
