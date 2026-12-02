import React, { useState } from 'react';
import { Text, TextInput } from 'react-native-paper';
import { Action, Box, Heading } from '../components/WorkspaceKit';
import { ChoiceField } from '../components/WorkflowControls';
import { Pagination, QueryState } from '../components/WorkspaceQueryState';
import { OwnerRecordRow, OwnerEmpty } from '../components/OwnerMobileKit';
import { useSession } from '../lib/SessionProvider';
import type { Named } from '../lib/api';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';
import { useWorkspaceQuery } from '../features/workspace/useWorkspaceQuery';
import { ownerQueuePolicy } from '../features/owner/ownerQueryPolicy';
import { queryPolicies } from '../lib/queryPolicies';
import type { Page, Invoice } from '../../../../packages/client-core/src/invoices';
import type {
  DebtInvoice,
  InvoicePayment,
  PaymentHistory,
} from '../../../../packages/client-core/src/payments';
import {
  displayContractDate,
  formatContractMoney,
} from '../../../../packages/client-core/src/contracts';
import { verificationLabel } from '../services/tenantPaymentHistory';
import { formatInstant } from '../../../../packages/client-core/src/localization';

const pageSize = 20;
const roomStatuses = [
  { id: '', label: 'Tất cả trạng thái' },
  { id: 'Available', label: 'Phòng trống' },
  { id: 'OnHold', label: 'Đang giữ chỗ' },
  { id: 'Occupied', label: 'Đang ở' },
  { id: 'Unavailable', label: 'Không khả dụng' },
];
type Occupant = { residentId: string; displayLabel: string; role: string };
type Room = {
  roomId: string;
  locationId: string;
  roomNumber: string;
  roomStatus: string;
  contractId: string | null;
  occupancyFrom: string | null;
  occupancyTo: string | null;
  occupants: Occupant[];
};
type OccupancyHistory = {
  roomId: string;
  locationId: string;
  roomNumber: string;
  periods: {
    contractId: string;
    from: string;
    to: string;
    actualEndDate: string | null;
    contractStatus: string;
    occupants: Occupant[];
  }[];
};
type Staff = {
  userId: string;
  fullName: string;
  phone: string | null;
  email: string;
  isActive: boolean;
};
type Responsibilities = {
  assignments: { id: string; locationName: string; startDate: string; endDate: string }[];
  tasks: { id: string; title: string; locationName: string; taskType: string; status: string }[];
  moveOuts: { contractId: string; locationName: string; roomNumber: string }[];
};
function useLocations(enabled: boolean) {
  return useWorkspaceQuery<Named[]>(enabled ? '/api/v1/capture/locations' : null, {
    cache: queryPolicies.rooms,
  });
}
function scoped(page: number, locationId: string) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (locationId) params.set('locationId', locationId);
  return params;
}
function money(value: string | null | undefined) {
  return value == null ? '—' : formatContractMoney(value);
}
function RoomHistory({ room }: { room: Room }) {
  const { go } = useWorkspace();
  const query = useWorkspaceQuery<OccupancyHistory>(
    '/api/v1/rooms/' + encodeURIComponent(room.roomId) + '/occupancy-history',
    { cache: ownerQueuePolicy },
  );
  const history =
    query.data?.roomId === room.roomId && query.data.locationId === room.locationId
      ? query.data
      : null;
  return (
    <Box>
      <Heading title="Lịch sử người ở" />
      <QueryState {...query} />
      {!query.error &&
        !query.fetching &&
        history &&
        history.periods.map((period) => (
          <Box key={period.contractId}>
            <Text>
              {displayContractDate(period.from)} –{' '}
              {displayContractDate(period.actualEndDate ?? period.to)}
            </Text>
            {period.occupants.map((person) => (
              <Text key={person.residentId}>{person.displayLabel}</Text>
            ))}
            <Action secondary onPress={() => go('signing', { contractId: period.contractId })}>
              Xem hợp đồng trong lịch sử
            </Action>
          </Box>
        ))}
      {!query.error && !query.fetching && history?.periods.length === 0 && (
        <Text>Chưa có lịch sử thuê được ghi nhận.</Text>
      )}
      {!query.error && !query.fetching && !!query.data && !history && (
        <Text accessibilityRole="alert">Dữ liệu lịch sử không khớp phòng đang xem.</Text>
      )}
    </Box>
  );
}
export function OwnerRoomsScreen({ initialLocationId = '' }: { initialLocationId?: string } = {}) {
  const { session } = useSession();
  const owner = !!session?.roles.includes('Owner');
  const { go } = useWorkspace();
  const [locationId, setLocation] = useState(initialLocationId);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const locations = useLocations(owner);
  const params = scoped(page, locationId);
  if (status) params.set('roomStatus', status);
  const rooms = useWorkspaceQuery<Page<Room>>(owner ? '/api/v1/occupancy?' + params : null, {
    cache: ownerQueuePolicy,
  });
  const [selected, setSelected] = useState('');
  if (!owner) return null;
  return (
    <>
      <Heading title="Cơ sở & Phòng" detail="Theo dõi tình trạng phòng và người đang ở" />
      <Action secondary onPress={() => go('owner-inventory', locationId ? { locationId } : {})}>
        Kiểm kê tài sản
      </Action>
      <QueryState {...locations} />
      <ChoiceField
        label="Cơ sở"
        value={locationId}
        options={[{ id: '', label: 'Tất cả cơ sở' }, ...(locations.data ?? [])]}
        onChange={(id) => {
          setLocation(id);
          setPage(1);
          setSelected('');
        }}
      />
      <ChoiceField
        label="Trạng thái phòng"
        value={status}
        options={roomStatuses}
        onChange={(value) => {
          setStatus(value);
          setPage(1);
          setSelected('');
        }}
      />
      <QueryState {...rooms} />
      {!rooms.error &&
        rooms.data?.items.map((room) => (
          <React.Fragment key={room.roomId}>
            <OwnerRecordRow
              title={'Phòng ' + room.roomNumber}
              detail={locations.data?.find((x) => x.id === room.locationId)?.label}
              status={roomStatuses.find((x) => x.id === room.roomStatus)?.label ?? 'Chưa xác định'}
              action={selected === room.roomId ? 'Thu gọn' : 'Xem người ở'}
              onPress={() => setSelected(selected === room.roomId ? '' : room.roomId)}
            />
            {selected === room.roomId && (
              <Box>
                <Heading title="Người đang ở" />
                {room.occupancyFrom && (
                  <Text>
                    Thời gian thuê: {displayContractDate(room.occupancyFrom)}
                    {room.occupancyTo ? ' – ' + displayContractDate(room.occupancyTo) : ''}
                  </Text>
                )}
                {room.occupants.map((person) => (
                  <Text key={person.residentId}>{person.displayLabel}</Text>
                ))}
                {!room.occupants.length && <Text>Chưa có người ở được ghi nhận.</Text>}
                {!!room.contractId && (
                  <Action secondary onPress={() => go('signing', { contractId: room.contractId! })}>
                    Xem hợp đồng
                  </Action>
                )}
                <RoomHistory key={room.roomId} room={room} />
              </Box>
            )}
          </React.Fragment>
        ))}
      {!rooms.error && rooms.data?.totalCount === 0 && (
        <OwnerEmpty title="Chưa có phòng phù hợp" detail="Thử thay đổi bộ lọc." />
      )}
      {!!rooms.data && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={rooms.data.totalCount}
          loading={rooms.fetching}
          onChange={(value) => {
            setPage(value);
            setSelected('');
          }}
        />
      )}
      <Action secondary onPress={() => go('owner-residence')}>
        Theo dõi tạm trú
      </Action>
    </>
  );
}

function InvoiceDetail({
  id,
  locationId,
  roomId,
}: {
  id: string;
  locationId: string;
  roomId: string;
}) {
  const invoice = useWorkspaceQuery<Invoice>('/api/v1/invoices/' + encodeURIComponent(id), {
    cache: ownerQueuePolicy,
  });
  const payment = useWorkspaceQuery<InvoicePayment>(
    '/api/v1/invoices/' + encodeURIComponent(id) + '/payment',
    {
      cache: ownerQueuePolicy,
    },
  );
  const exactPayment = payment.data?.invoiceId === id ? payment.data : null;
  const [page, setPage] = useState(1);
  const params = scoped(page, locationId);
  params.set('roomId', roomId);
  const history = useWorkspaceQuery<Page<PaymentHistory>>('/api/v1/payment-history?' + params, {
    cache: ownerQueuePolicy,
  });
  return (
    <Box>
      <Heading title="Chi tiết hóa đơn" />
      <QueryState {...invoice} />
      {!invoice.error &&
        invoice.data?.id === id &&
        invoice.data.lines.map((line) => (
          <Text key={line.id}>
            {line.name}: {money(line.amount)}
          </Text>
        ))}
      <Heading title="Thanh toán của hóa đơn này" />
      <QueryState {...payment} />
      {!payment.error && !payment.fetching && exactPayment && (
        <>
          <Text>
            Phải thu: {money(exactPayment.payableAmount)} · Đã thu: {money(exactPayment.paidAmount)}
          </Text>
          <Text>Còn nợ: {money(exactPayment.outstandingAmount)}</Text>
          {exactPayment.pendingReview && <Text>Đang chờ đối soát giao dịch.</Text>}
          {exactPayment.history.map((entry) => (
            <Text key={entry.id}>
              {formatInstant(entry.paidAt)} · {money(entry.amount)} ·{' '}
              {verificationLabel(entry.verificationSource)}
            </Text>
          ))}
          {!exactPayment.history.length && (
            <Text>Chưa có giao dịch đã xác minh cho hóa đơn này.</Text>
          )}
        </>
      )}
      {!payment.error && !payment.fetching && !!payment.data && !exactPayment && (
        <Text accessibilityRole="alert">Dữ liệu thanh toán không khớp hóa đơn đang xem.</Text>
      )}
      <Heading title="Lịch sử thanh toán của phòng" />
      <QueryState {...history} />
      {!history.error &&
        history.data?.items.map((entry) => (
          <Text key={entry.id}>
            Kỳ {displayContractDate(entry.billingPeriod)} · {formatInstant(entry.paidAt)} ·{' '}
            {money(entry.amount)} · {verificationLabel(entry.verificationSource)}
          </Text>
        ))}
      {!history.error && history.data?.totalCount === 0 && (
        <Text>Chưa có giao dịch đã ghi nhận.</Text>
      )}
      {!!history.data && (
        <Pagination
          page={page}
          total={history.data.totalCount}
          loading={history.fetching}
          onChange={setPage}
        />
      )}
    </Box>
  );
}
export function OwnerInvoicesScreen({
  initialLocationId = '',
}: { initialLocationId?: string } = {}) {
  const { session } = useSession();
  const owner = !!session?.roles.includes('Owner');
  const { go } = useWorkspace();
  const [locationId, setLocation] = useState(initialLocationId);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState('');
  const locations = useLocations(owner);
  const params = scoped(page, locationId);
  if (status === 'overdue') params.set('overdueOnly', 'true');
  else if (status) params.set('paymentStatus', status);
  const invoices = useWorkspaceQuery<Page<DebtInvoice>>(
    owner ? '/api/v1/payment-invoices?' + params : null,
    { cache: ownerQueuePolicy },
  );
  if (!owner) return null;
  return (
    <>
      <Heading
        title="Hóa đơn & công nợ"
        detail="Số tiền và trạng thái theo dữ liệu đối soát của hệ thống"
      />
      <Action secondary onPress={() => go('owner-adjustments', locationId ? { locationId } : {})}>
        Yêu cầu điều chỉnh hóa đơn
      </Action>
      <QueryState {...locations} />
      <ChoiceField
        label="Cơ sở"
        value={locationId}
        options={[{ id: '', label: 'Tất cả cơ sở' }, ...(locations.data ?? [])]}
        onChange={(id) => {
          setLocation(id);
          setPage(1);
          setSelected('');
        }}
      />
      <ChoiceField
        label="Thanh toán"
        value={status}
        options={[
          { id: '', label: 'Tất cả' },
          { id: 'Unpaid', label: 'Chưa thanh toán đủ' },
          { id: 'Paid', label: 'Đã thanh toán' },
          { id: 'overdue', label: 'Quá hạn' },
        ]}
        onChange={(value) => {
          setStatus(value);
          setPage(1);
          setSelected('');
        }}
      />
      <QueryState {...invoices} />
      {!invoices.error &&
        invoices.data?.items.map((invoice) => (
          <React.Fragment key={invoice.invoiceId}>
            <OwnerRecordRow
              title={invoice.locationName + ' · Phòng ' + invoice.roomNumber}
              detail={'Kỳ ' + invoice.billingPeriod + ' · Hạn ' + invoice.dueDate}
              status={
                invoice.paymentStatus === 'Paid'
                  ? 'Đã thanh toán'
                  : invoice.paymentStatus !== 'Unpaid'
                    ? 'Chưa xác định'
                    : invoice.overdueDays > 0
                      ? 'Quá hạn'
                      : 'Chưa thanh toán đủ'
              }
              urgent={invoice.paymentStatus === 'Unpaid' && invoice.overdueDays > 0}
              action={selected === invoice.invoiceId ? 'Thu gọn' : 'Xem hóa đơn'}
              onPress={() => setSelected(selected === invoice.invoiceId ? '' : invoice.invoiceId)}
            >
              <Text>Phải thu: {money(invoice.payableAmount)}</Text>
              <Text>
                Đã thu: {money(invoice.paidAmount)} · Còn nợ: {money(invoice.outstandingAmount)}
              </Text>
            </OwnerRecordRow>
            {selected === invoice.invoiceId && (
              <InvoiceDetail
                key={invoice.invoiceId}
                id={invoice.invoiceId}
                locationId={invoice.locationId}
                roomId={invoice.roomId}
              />
            )}
          </React.Fragment>
        ))}
      {!invoices.error && invoices.data?.totalCount === 0 && (
        <OwnerEmpty title="Chưa có hóa đơn phù hợp" detail="Thử thay đổi bộ lọc." />
      )}
      {!!invoices.data && (
        <Pagination
          page={page}
          total={invoices.data.totalCount}
          loading={invoices.fetching}
          onChange={(value) => {
            setPage(value);
            setSelected('');
          }}
        />
      )}
    </>
  );
}

function StaffResponsibilities({ id }: { id: string }) {
  const { go } = useWorkspace();
  const data = useWorkspaceQuery<Responsibilities>(
    '/api/v1/staff/' + encodeURIComponent(id) + '/responsibilities',
    { cache: ownerQueuePolicy },
  );
  return (
    <Box>
      <QueryState {...data} />
      {!data.error && data.data && (
        <>
          <Heading title="Cơ sở đang phụ trách" />
          {data.data.assignments.map((item) => (
            <Text key={item.id}>
              {item.locationName} · {item.startDate} – {item.endDate}
            </Text>
          ))}
          {!data.data.assignments.length && <Text>Chưa có phân công.</Text>}
          <Heading title="Công việc đang phụ trách" />
          {data.data.tasks.map((item) => (
            <Box key={item.id}>
              <Text>
                {item.locationName} · {item.title}
              </Text>
              {item.taskType === 'GENERAL' && (
                <Action secondary onPress={() => go('task-detail', { taskId: item.id })}>
                  Xem công việc
                </Action>
              )}
              {item.taskType === 'WORK_ORDER' && (
                <Action
                  secondary
                  onPress={() => go('maintenance-detail', { workOrderId: item.id })}
                >
                  Xem bảo trì
                </Action>
              )}
            </Box>
          ))}
          {data.data.moveOuts.map((item) => (
            <Box key={item.contractId}>
              <Text>
                {item.locationName} · Trả phòng {item.roomNumber}
              </Text>
              <Action
                secondary
                onPress={() => go('signing', { contractId: item.contractId, section: 'lifecycle' })}
              >
                Xem trả phòng
              </Action>
            </Box>
          ))}
          {!data.data.tasks.length && !data.data.moveOuts.length && (
            <Text>Chưa có công việc cần bàn giao.</Text>
          )}
        </>
      )}
    </Box>
  );
}
export function OwnerStaffScreen() {
  const { session } = useSession();
  const owner = !!session?.roles.includes('Owner');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState('');
  const params = scoped(page, '');
  if (search) params.set('search', search);
  const staff = useWorkspaceQuery<Page<Staff>>(owner ? '/api/v1/staff?' + params : null, {
    cache: ownerQueuePolicy,
  });
  if (!owner) return null;
  return (
    <>
      <Heading title="Nhân viên" detail="Theo dõi nhân viên và công việc phụ trách" />
      <TextInput
        mode="outlined"
        label="Tìm nhân viên"
        value={draft}
        onChangeText={setDraft}
        maxLength={200}
      />
      <Action
        secondary
        onPress={() => {
          setSearch(draft.trim());
          setPage(1);
          setSelected('');
        }}
      >
        Tìm kiếm
      </Action>
      <QueryState {...staff} />
      {!staff.error &&
        staff.data?.items.map((person) => (
          <React.Fragment key={person.userId}>
            <OwnerRecordRow
              title={person.fullName}
              status={person.isActive ? 'Đang hoạt động' : 'Ngừng hoạt động'}
              detail={person.phone || person.email}
              action={selected === person.userId ? 'Thu gọn' : 'Xem phân công'}
              onPress={() => setSelected(selected === person.userId ? '' : person.userId)}
            />
            {selected === person.userId && <StaffResponsibilities id={person.userId} />}
          </React.Fragment>
        ))}
      {!staff.error && staff.data?.totalCount === 0 && (
        <OwnerEmpty title="Không tìm thấy nhân viên" detail="Thử tìm kiếm tên khác." />
      )}
      {!!staff.data && (
        <Pagination
          page={page}
          total={staff.data.totalCount}
          loading={staff.fetching}
          onChange={(value) => {
            setPage(value);
            setSelected('');
          }}
        />
      )}
    </>
  );
}
