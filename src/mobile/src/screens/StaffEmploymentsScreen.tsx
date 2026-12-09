import React, { useCallback, useState } from 'react';
import { Image, Modal, ScrollView, View, useWindowDimensions } from 'react-native';
import { Button, Text, TouchableRipple } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Box, Heading, Pill, ui } from '../components/WorkspaceKit';
import { QueryState } from '../components/WorkspaceQueryState';
import { PrivateFileDownload } from '../components/PrivateFileDownload';
import { useWorkspaceHeaderRefresh } from '../components/WorkspaceHeaderContext';
import { useWorkspaceQuery } from '../features/workspace/useWorkspaceQuery';
import {
  invalidResponse,
  isResponseDate,
  isResponseInstant,
  isResponseRecord,
  type MobileApi,
} from '../lib/api';
import { useSession } from '../lib/SessionProvider';
import { sessionRole } from '../features/workspace/navigation';
import { businessToday, displayContractDate } from '../../../../packages/client-core/src/contracts';
import { colors } from '../theme/theme';

type DocumentType = 'image/jpeg' | 'image/png' | 'application/pdf';
export interface EmploymentDocument {
  id: string;
  fileName: string;
  contentType: DocumentType;
  fileSize: number;
  sortOrder: number;
  uploadedAt: string;
  status: 'Active' | 'Archived';
}
export interface StaffEmployment {
  id: string;
  contractNumber: string | null;
  startDate: string;
  endDate: string | null;
  salaryType: string | null;
  baseRate: number | string | null;
  status: string;
  documents: EmploymentDocument[];
}
const path = '/api/v1/account/employments';
const maxBytes = 10 * 1024 * 1024;
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isDocument(value: unknown): value is EmploymentDocument {
  return (
    isResponseRecord(value) &&
    typeof value.id === 'string' &&
    guid.test(value.id) &&
    typeof value.fileName === 'string' &&
    value.fileName.length > 0 &&
    ['image/jpeg', 'image/png', 'application/pdf'].includes(String(value.contentType)) &&
    typeof value.fileSize === 'number' &&
    Number.isInteger(value.fileSize) &&
    value.fileSize > 0 &&
    value.fileSize <= maxBytes &&
    typeof value.sortOrder === 'number' &&
    Number.isInteger(value.sortOrder) &&
    value.sortOrder >= 0 &&
    isResponseInstant(value.uploadedAt) &&
    ['Active', 'Archived'].includes(String(value.status))
  );
}
function isEmployment(value: unknown): value is StaffEmployment {
  return (
    isResponseRecord(value) &&
    typeof value.id === 'string' &&
    guid.test(value.id) &&
    (value.contractNumber === null || typeof value.contractNumber === 'string') &&
    isResponseDate(value.startDate) &&
    (value.endDate === null ||
      (isResponseDate(value.endDate) && String(value.endDate) >= String(value.startDate))) &&
    (value.salaryType === null || typeof value.salaryType === 'string') &&
    (value.baseRate === null ||
      (typeof value.baseRate === 'number' &&
        Number.isSafeInteger(value.baseRate) &&
        value.baseRate >= 0) ||
      (typeof value.baseRate === 'string' && /^\d{1,18}$/.test(value.baseRate))) &&
    typeof value.status === 'string' &&
    Array.isArray(value.documents) &&
    value.documents.every(isDocument)
  );
}
async function loadEmployments(api: MobileApi, url: string, signal: AbortSignal) {
  const result = await api.request<unknown>(url, { signal });
  if (!Array.isArray(result) || !result.every(isEmployment)) return invalidResponse();
  return result;
}
export function employmentStatus(period: StaffEmployment, today: string) {
  if (period.status !== 'Active') return 'Đã kết thúc';
  if (period.startDate > today) return 'Chưa đến hạn';
  if (period.endDate && period.endDate < today) return 'Đã hết hạn';
  return 'Đang làm việc';
}
function salary(period: StaffEmployment) {
  return period.baseRate === null
    ? 'Chưa thiết lập'
    : String(period.baseRate).replace(/\B(?=(\d{3})+(?!\d))/g, '.') +
        (period.salaryType === 'Monthly' ? ' đ/tháng' : ' đ');
}
function documentPath(id: string) {
  return '/api/v1/employment-documents/' + encodeURIComponent(id);
}
// Keep preview bytes only in memory. Never place a bearer token in an image URL or
// write a preview of a private employment agreement to persistent storage.
export function employmentImageUri(bytes: Uint8Array, type: 'image/png' | 'image/jpeg') {
  const signature = type === 'image/png' ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  if (
    bytes.length > maxBytes ||
    bytes.length < signature.length ||
    signature.some((byte, index) => bytes[index] !== byte)
  )
    throw new Error('Không thể hiển thị ảnh tài liệu.');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const chunks: string[] = [];
  let chunk = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!,
      b = bytes[i + 1] ?? 0,
      c = bytes[i + 2] ?? 0;
    chunk +=
      alphabet[a >> 2]! +
      alphabet[((a & 3) << 4) | (b >> 4)]! +
      (i + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)]! : '=') +
      (i + 2 < bytes.length ? alphabet[c & 63]! : '=');
    if (chunk.length >= 8192) {
      chunks.push(chunk);
      chunk = '';
    }
  }
  chunks.push(chunk);
  return 'data:' + type + ';base64,' + chunks.join('');
}
async function loadPreviewInfo(api: MobileApi, url: string, signal: AbortSignal) {
  const result = await api.request<{ pageCount: number }>(url, { signal });
  if (
    !result ||
    !Number.isInteger(result.pageCount) ||
    result.pageCount < 1 ||
    result.pageCount > 100
  )
    return invalidResponse();
  return result;
}
function imageLoader(type: 'image/png' | 'image/jpeg') {
  return async (api: MobileApi, url: string, signal: AbortSignal) => {
    const bytes = await api.request<Uint8Array>(url, { signal }, 'bytes');
    try {
      return employmentImageUri(bytes, type);
    } finally {
      bytes.fill(0);
    }
  };
}
const pngLoader = imageLoader('image/png');
const jpegLoader = imageLoader('image/jpeg');
function DocumentPreview({ file, close }: { file: EmploymentDocument; close: () => void }) {
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(false);
  const { width, height } = useWindowDimensions();
  const base = documentPath(file.id);
  const pdf = file.contentType === 'application/pdf';
  const info = useWorkspaceQuery(pdf ? base + '/preview' : null, {
    load: loadPreviewInfo,
    notifyError: false,
  });
  const pageCount = info.data?.pageCount ?? 0;
  const image = useWorkspaceQuery(
    pdf ? (pageCount >= page ? base + '/preview/pages/' + page : null) : base + '/file',
    { load: file.contentType === 'image/jpeg' ? jpegLoader : pngLoader, notifyError: false },
  );
  const displayWidth = Math.max(width - 32, 160) * (zoom ? 2 : 1);
  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.white, padding: 16, gap: 10 }}>
        <View style={ui.between}>
          <Text variant="titleMedium" style={ui.grow} numberOfLines={2}>
            {file.fileName}
          </Text>
          <Button compact onPress={close}>
            Đóng
          </Button>
        </View>
        {pdf && pageCount > 0 && (
          <View style={ui.between}>
            <Button compact disabled={page <= 1} onPress={() => setPage((p) => p - 1)}>
              Trước
            </Button>
            <Text>
              Trang {page}/{pageCount}
            </Text>
            <Button compact disabled={page >= pageCount} onPress={() => setPage((p) => p + 1)}>
              Sau
            </Button>
          </View>
        )}
        <QueryState {...info} loadingLabel="Đang tải thông tin PDF…" />
        <QueryState {...image} loadingLabel="Đang tải trang tài liệu…" />
        {(info.error || image.error) && (
          <Text variant="bodySmall">Bạn có thể mở hoặc lưu bản gốc nếu không xem trước được.</Text>
        )}
        {image.data && (
          <>
            <Button compact onPress={() => setZoom((v) => !v)}>
              {zoom ? 'Thu nhỏ' : 'Phóng to'}
            </Button>
            <ScrollView style={{ flex: 1 }}>
              <ScrollView horizontal>
                <Image
                  accessibilityLabel={pdf ? 'Trang ' + page + ' hợp đồng PDF' : file.fileName}
                  source={{ uri: image.data }}
                  resizeMode="contain"
                  style={{
                    width: displayWidth,
                    height: Math.max(height * 0.65, 300) * (zoom ? 2 : 1),
                  }}
                />
              </ScrollView>
            </ScrollView>
          </>
        )}
        <PrivateFileDownload
          path={base + '/file'}
          contentType={file.contentType}
          label="Mở hoặc lưu bản gốc"
        />
      </SafeAreaView>
    </Modal>
  );
}
function PeriodDetails({
  period,
  onOpen,
}: {
  period: StaffEmployment;
  onOpen: (file: EmploymentDocument) => void;
}) {
  const documents = period.documents
    .filter((file) => file.status === 'Active')
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  return (
    <>
      <Text style={ui.muted}>Thời hạn làm việc</Text>
      <Text>
        {displayContractDate(period.startDate)} –{' '}
        {period.endDate ? displayContractDate(period.endDate) : 'Không xác định thời hạn'}
      </Text>
      <View style={ui.soft}>
        <Text style={ui.muted}>Mức lương thỏa thuận</Text>
        <Text variant="titleLarge" style={ui.money}>
          {salary(period)}
        </Text>
      </View>
      <Text variant="titleMedium">Tài liệu hợp đồng</Text>
      {!documents.length && <Text style={ui.muted}>Chưa có tài liệu hợp đồng đính kèm.</Text>}
      {documents.map((file) => (
        <TouchableRipple
          key={file.id}
          accessibilityRole="button"
          accessibilityLabel={'Xem tài liệu ' + file.fileName}
          onPress={() => onOpen(file)}
          style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8 }}
        >
          <View style={{ padding: 12, gap: 4 }}>
            <Text variant="bodyMedium">{file.fileName}</Text>
            <View style={ui.between}>
              <Text variant="bodySmall" style={ui.muted}>
                {file.contentType === 'application/pdf' ? 'PDF' : 'Ảnh'} ·{' '}
                {Math.ceil(file.fileSize / 1024)} KB
              </Text>
              <Text style={ui.blue}>Xem tài liệu</Text>
            </View>
          </View>
        </TouchableRipple>
      ))}
    </>
  );
}
export function StaffEmploymentsScreen() {
  const { session, api } = useSession();
  const staff = !!session && sessionRole(session.roles) === 'Staff';
  const query = useWorkspaceQuery(staff ? path : null, {
    load: loadEmployments,
    notifyError: false,
  });
  const [selection, setSelection] = useState<{ api: typeof api; fileId: string } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const close = useCallback(() => setSelection(null), []);
  const reloadQuery = query.reload;
  const reload = useCallback(() => {
    close();
    reloadQuery();
  }, [close, reloadQuery]);
  useFocusEffect(
    useCallback(() => {
      return close;
    }, [close]),
  );
  const header = useWorkspaceHeaderRefresh(reload, query.loading, { title: 'Hợp đồng làm việc' });
  if (!staff) return <Text>Chỉ nhân viên đã đăng nhập được xem hợp đồng của mình.</Text>;
  const today = businessToday();
  const periods = [...(query.data ?? [])].sort((a, b) => b.startDate.localeCompare(a.startDate));
  const current = periods.find((period) => employmentStatus(period, today) === 'Đang làm việc');
  const selected =
    selection?.api === api
      ? periods
          .flatMap((p) => p.documents)
          .find((d) => d.id === selection.fileId && d.status === 'Active')
      : undefined;
  function open(file: EmploymentDocument) {
    setSelection({ api, fileId: file.id });
  }
  return (
    <>
      {!header && <Heading title="Hợp đồng làm việc" />}
      <QueryState {...query} loadingLabel="Đang tải hợp đồng làm việc…" />
      {query.data && (
        <>
          <Box>
            <View style={ui.between}>
              <Text variant="titleMedium">Hợp đồng hiện tại</Text>
              {current && <Pill tone="green">Đang làm việc</Pill>}
            </View>
            {current ? (
              <>
                <Text style={ui.muted}>Số hợp đồng</Text>
                <Text>{current.contractNumber || 'Chưa cập nhật'}</Text>
                <PeriodDetails period={current} onOpen={open} />
              </>
            ) : (
              <Text>Chưa có hợp đồng đang hiệu lực.</Text>
            )}
          </Box>
          <Box>
            <Text variant="titleMedium">Các kỳ hợp đồng khác</Text>
            {!periods.some((p) => p.id !== current?.id) && (
              <Text style={ui.muted}>Chưa có kỳ hợp đồng khác.</Text>
            )}
            {periods
              .filter((p) => p.id !== current?.id)
              .map((period) => (
                <View key={period.id} style={{ gap: 10 }}>
                  <Button
                    mode="outlined"
                    icon={expanded === period.id ? 'chevron-up' : 'chevron-down'}
                    onPress={() => setExpanded((id) => (id === period.id ? null : period.id))}
                  >
                    {period.contractNumber || 'Kỳ hợp đồng'}
                  </Button>
                  <Text style={ui.muted}>
                    {displayContractDate(period.startDate)} · {employmentStatus(period, today)}
                  </Text>
                  {expanded === period.id && <PeriodDetails period={period} onOpen={open} />}
                </View>
              ))}
          </Box>
          <Button compact onPress={reload}>
            Tải lại hợp đồng
          </Button>
        </>
      )}
      {selected && <DocumentPreview key={selected.id} file={selected} close={close} />}
    </>
  );
}
