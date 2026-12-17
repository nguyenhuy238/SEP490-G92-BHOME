import { businessToday } from '../../../../../packages/client-core/src/contracts';
import { TextField, ValidatedForm } from '../../components/common/ValidatedForm';
import { useState } from 'react';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import { LocationSection, LocationEmpty } from '../locations/components/LocationSection';
import { ConflictReload } from '../locations/components/ConflictReload';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../../../packages/client-core/src/auth';
import type {
  OperatingPolicyInput,
  SetupDocument,
} from '../../../../../packages/client-core/src/propertySetup';
import { ErrorState, LoadingState } from '../../components/common/PortalUI';
import { usePropertySetupApi } from './usePropertySetupApi';
import { useSetupAction } from './useSetupAction';

const policyTimestamp = (document: SetupDocument<OperatingPolicyInput>) =>
  document.recordedAt
    ? new Date(document.recordedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
    : 'Chưa ghi nhận';
const familyId = (document: SetupDocument<OperatingPolicyInput>) =>
  document.data.familyId ?? document.id;
const edition = (document: SetupDocument<OperatingPolicyInput>) => document.data.edition ?? 1;

export function OperatingPoliciesPanel({ locationId }: { locationId: string }) {
  const api = usePropertySetupApi();
  const { session } = useAuth();
  const owner = session?.roles.includes('Owner') ?? false;
  const [editing, setEditing] = useState<SetupDocument<OperatingPolicyInput> | null | undefined>();
  const [historyId, setHistoryId] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<SetupDocument<OperatingPolicyInput> | null>(null);
  const policies = useQuery({
    queryKey: ['property-setup', 'policies', session?.userId, locationId],
    queryFn: ({ signal }) => api.policies(locationId, signal),
  });
  const history = useQuery({
    queryKey: ['property-setup', 'policy-history', session?.userId, historyId],
    queryFn: ({ signal }) => api.policyFamilyRevisions(historyId, signal),
    enabled: !!historyId,
  });
  if (policies.isPending) return <LoadingState />;
  if (policies.error)
    return <ErrorState error={policies.error} retry={() => void policies.refetch()} />;
  const latest = new Map<string, SetupDocument<OperatingPolicyInput>>();
  const eligible = new Map<string, SetupDocument<OperatingPolicyInput>>();
  const today = businessToday();
  for (const policy of policies.data) {
    const key = familyId(policy);
    const prior = latest.get(key);
    if (!prior || edition(policy) > edition(prior)) latest.set(key, policy);
    if (policy.status === 'Published' && policy.data.effectiveFrom <= today) {
      const active = eligible.get(key);
      if (
        !active ||
        edition(policy) > edition(active) ||
        (edition(policy) === edition(active) && policy.version > active.version)
      )
        eligible.set(key, policy);
    }
  }
  const current = [...eligible.values()].sort(
    (a, b) =>
      b.data.effectiveFrom.localeCompare(a.data.effectiveFrom) ||
      (b.recordedAt ?? '').localeCompare(a.recordedAt ?? '') ||
      edition(b) - edition(a) ||
      b.version - a.version ||
      b.id.localeCompare(a.id),
  )[0];
  const policyStatusLabel = (policy: SetupDocument<OperatingPolicyInput>) => {
    if (policy.status !== 'Published')
      return policy.status === 'Draft' ? 'Chưa sử dụng' : policy.status;
    if (current?.id === policy.id) return 'Đang áp dụng';
    const active = eligible.get(familyId(policy));
    if (policy.data.effectiveFrom > today && (!active || edition(active) < edition(policy)))
      return 'Chờ áp dụng (lịch cũ)';
    return 'Đã thay thế';
  };
  const filtered = [...latest.values()].filter(
    (policy) =>
      (!status || policy.status === status) &&
      `${policy.data.title} ${policy.data.content}`
        .toLocaleLowerCase('vi')
        .includes(search.trim().toLocaleLowerCase('vi')),
  );
  return (
    <LocationSection
      title="Nội quy cơ sở"
      actions={
        owner ? (
          <Button
            variant="contained"
            onClick={() => {
              setEditing(null);
            }}
          >
            Tạo nội quy
          </Button>
        ) : undefined
      }
    >
      <Paper variant="outlined" sx={{ p: { xs: 1.5, md: 2 } }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          useFlexGap
          sx={{ flexWrap: 'wrap', alignItems: { sm: 'center' } }}
        >
          <TextField
            fullWidth
            size="small"
            label="Tìm nội quy"
            sx={{ flex: { sm: '1 1 220px' }, minWidth: 0, maxWidth: { sm: 360 } }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <TextField
            select
            size="small"
            label="Trạng thái"
            fullWidth={false}
            sx={{ width: { xs: '100%', sm: 180 }, flexShrink: 0 }}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <MenuItem value="">Tất cả</MenuItem>
            <MenuItem value="Draft">Chưa sử dụng</MenuItem>
            <MenuItem value="Published">Sẵn sàng sử dụng</MenuItem>
          </TextField>
          <Button onClick={() => void policies.refetch()}>Làm mới</Button>
        </Stack>
      </Paper>
      {!filtered.length && (
        <LocationEmpty
          title={policies.data.length ? 'Không tìm thấy nội quy phù hợp' : 'Chưa có nội quy'}
          description={
            policies.data.length
              ? 'Thử đổi từ khóa hoặc trạng thái.'
              : 'Tạo nội quy để áp dụng tại cơ sở.'
          }
        />
      )}
      {filtered.map((policy) => (
        <Paper key={policy.id} variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
          <Stack spacing={1.5}>
            <Typography
              component="h3"
              variant="h6"
              sx={{ fontWeight: 800, overflowWrap: 'anywhere' }}
            >
              {policy.data.title}
            </Typography>
            <Stack
              direction="row"
              useFlexGap
              spacing={1}
              sx={{ alignItems: 'center', flexWrap: 'wrap' }}
            >
              <Chip
                size="small"
                color={
                  current?.id === policy.id
                    ? 'success'
                    : policyStatusLabel(policy).startsWith('Chờ')
                      ? 'warning'
                      : 'default'
                }
                label={policyStatusLabel(policy)}
              />
              <Typography variant="body2" color="text.secondary">
                Phiên bản {edition(policy)} · Cập nhật {policyTimestamp(policy)}
              </Typography>
            </Stack>
            <Typography
              sx={{
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
                display: '-webkit-box',
                WebkitLineClamp: 3,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {policy.data.content}
            </Typography>
            <Stack
              direction="row"
              sx={{
                flexWrap: 'wrap',
                gap: 1,
                pt: 1.5,
                borderTop: '1px solid',
                borderColor: 'divider',
              }}
            >
              <Button variant="outlined" onClick={() => setPreview(policy)}>
                Xem nội dung
              </Button>
              <Button onClick={() => setHistoryId(policy.id)}>Lịch sử sửa đổi</Button>
              {owner && <Button onClick={() => setEditing(policy)}>Chỉnh sửa</Button>}
              {owner && policyStatusLabel(policy).startsWith('Chờ') && (
                <Button variant="contained" onClick={() => setEditing(policy)}>
                  Áp dụng ngay
                </Button>
              )}
            </Stack>
          </Stack>
        </Paper>
      ))}
      <Dialog open={editing !== undefined} fullWidth maxWidth="md">
        <DialogTitle>{editing ? 'Chỉnh sửa nội quy' : 'Tạo nội quy'}</DialogTitle>
        <DialogContent>
          {editing !== undefined && (
            <PolicyEditor
              key={editing?.id ?? 'new'}
              locationId={locationId}
              document={editing}
              onClose={() => setEditing(undefined)}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={!!preview} onClose={() => setPreview(null)} fullWidth maxWidth="md">
        <DialogTitle>{preview?.data.title}</DialogTitle>
        <DialogContent>
          {preview && (
            <Stack direction="row" sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 2 }}>
              <Chip size="small" variant="outlined" label={policyStatusLabel(preview)} />
              <Typography variant="body2" color="text.secondary">
                Phiên bản {edition(preview)} · Cập nhật {policyTimestamp(preview)}
              </Typography>
            </Stack>
          )}
          <Divider sx={{ mb: 2 }} />
          <Typography sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.9 }}>
            {preview?.data.content}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreview(null)}>Đóng</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={!!historyId} onClose={() => setHistoryId('')} fullWidth maxWidth="md">
        <DialogTitle>Lịch sử phiên bản nội quy</DialogTitle>
        <DialogContent>
          {historyId && (
            <Stack spacing={2}>
              {history.isPending ? (
                <LoadingState />
              ) : history.error ? (
                <ErrorState error={history.error} retry={() => void history.refetch()} />
              ) : history.data?.length ? (
                [...history.data].reverse().map((revision) => (
                  <Stack
                    key={revision.id}
                    spacing={1}
                    sx={{ py: 2, borderTop: '1px solid', borderColor: 'divider' }}
                  >
                    <Typography sx={{ fontWeight: 700 }}>
                      Phiên bản {revision.data.edition ?? 1} · {policyStatusLabel(revision)} ·{' '}
                      {revision.recordedAt
                        ? new Date(revision.recordedAt).toLocaleString('vi-VN', {
                            timeZone: 'Asia/Ho_Chi_Minh',
                          })
                        : ''}
                    </Typography>
                    <Typography sx={{ fontWeight: 700 }}>{revision.data.title}</Typography>
                    <Typography sx={{ whiteSpace: 'pre-wrap' }}>{revision.data.content}</Typography>
                  </Stack>
                ))
              ) : (
                <Typography color="text.secondary">Chưa có lịch sử phiên bản.</Typography>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setHistoryId('')}>Đóng</Button>
        </DialogActions>
      </Dialog>
    </LocationSection>
  );
}

function PolicyEditor({
  locationId,
  document,
  onClose,
}: {
  locationId: string;
  document: SetupDocument<OperatingPolicyInput> | null;
  onClose: () => void;
}) {
  const api = usePropertySetupApi();
  const action = useSetupAction();
  const source = document?.data;
  const [title, setTitle] = useState(source?.title ?? '');
  const [content, setContent] = useState(source?.content ?? '');
  const [scheduled, setScheduled] = useState(
    () => !!source && document?.status === 'Published' && source.effectiveFrom > businessToday(),
  );
  const [documentId, setDocumentId] = useState(document?.id ?? null);
  const [version, setVersion] = useState(document?.version ?? 0);
  return (
    <Paper sx={{ p: 2 }}>
      <Stack
        component={ValidatedForm}
        spacing={2}
        onSubmit={(event) => {
          event.preventDefault();
          action.run(async () => {
            await api.saveReadyPolicy(documentId, {
              locationId,
              title,
              content,
              expectedVersion: version,
            });
            onClose();
          }, 'Đã lưu nội quy. Thay đổi được áp dụng ngay; hợp đồng đã chốt được giữ nguyên.');
        }}
      >
        <TextField
          required
          label="Tên nội quy"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <TextField
          required
          multiline
          minRows={4}
          label="Nội dung nội quy"
          value={content}
          onChange={(event) => setContent(event.target.value)}
        />
        <Typography variant="body2" color="text.secondary">
          Nội quy được áp dụng ngay sau khi lưu. Khi thay đổi nội dung đã công bố, hệ thống tạo
          phiên bản mới; hợp đồng đã chốt vẫn giữ nguyên nội quy.
        </Typography>
        {scheduled && (
          <Alert severity="warning">
            Phiên bản này đang chờ theo lịch cũ. Chọn “Lưu và áp dụng ngay” để công bố nội dung này
            ngay bây giờ. Lịch sử cũ vẫn được bảo toàn.
          </Alert>
        )}
        {action.error && <Alert severity="error">{action.error}</Alert>}
        {document && (
          <ConflictReload
            error={action.rawError}
            reload={async () => {
              const revisions = await api.policyFamilyRevisions(documentId ?? document.id);
              const latest = [...revisions].sort(
                (a, b) => edition(b) - edition(a) || b.version - a.version,
              )[0];
              if (!latest) throw new Error('Không tìm thấy phiên bản nội quy.');
              setDocumentId(latest.id);
              setTitle(latest.data.title);
              setContent(latest.data.content);
              setScheduled(
                latest.status === 'Published' && latest.data.effectiveFrom > businessToday(),
              );
              setVersion(latest.version);
            }}
          />
        )}
        <Stack direction="row">
          <Button type="submit" variant="contained" disabled={action.busy}>
            {scheduled ? 'Lưu và áp dụng ngay' : 'Lưu'}
          </Button>
          <Button disabled={action.busy} onClick={onClose}>
            Hủy
          </Button>
        </Stack>
      </Stack>
    </Paper>
  );
}
