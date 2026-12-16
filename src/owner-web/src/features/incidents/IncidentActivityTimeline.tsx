import { Box, Button, Stack, Typography } from '@mui/material';
import { formatInstant } from '../../../../../packages/client-core/src/localization';
import { PrivateEvidenceViewer } from '../../components/common/PrivateEvidenceViewer';
import { OwnerFeedback, OwnerPagination } from '../../components/common/OwnerWorkspace';
import { useOwnerAction } from '../../hooks/useOwnerWorkspace';
import { useAuth } from '../../../../../packages/client-core/src/auth';
import type { IncidentEvidence } from './incidentContracts';

export interface IncidentActivity {
  id: string;
  workOrderId?: string | null;
  action: string;
  note: string;
  occurredAt: string;
  actorId: string | null;
  actorDisplayName?: string | null;
}

function evidenceLabel(kind: string) {
  const labels: Record<string, string> = {
    Report: 'Ảnh báo cáo ban đầu',
    Direct: 'Ảnh Owner xử lý trực tiếp',
    EmergencyAction: 'Ảnh ứng phó khẩn cấp',
    Inspection: 'Ảnh kiểm tra',
    Completion: 'Ảnh kết quả sửa chữa',
    Before: 'Ảnh trước sửa chữa',
    After: 'Ảnh sau sửa chữa',
  };
  return labels[kind] || 'Bằng chứng đính kèm';
}

function activityTone(action: string): 'error' | 'success' | 'warning' | 'info' | 'default' {
  if (
    [
      'blocker',
      'rework',
      'plan_rejected',
      'rejected',
      'duplicate',
      'cancelled',
      'work_order_cancelled',
      'work_order_revoked',
      'asset_rejected',
      'fast_repair_blocked',
      'emergency_response_rework',
    ].includes(action)
  )
    return 'error';
  if (
    [
      'verified',
      'resolved',
      'direct_completed',
      'asset_confirmed',
      'emergency_response_confirmed_close',
    ].includes(action)
  )
    return 'success';
  if (['submit', 'emergency_response_submitted'].includes(action)) return 'warning';
  if (
    [
      'start',
      'progress',
      'assigned',
      'acknowledged',
      'proposal_submitted',
      'plan_approved',
      'fast_repair_started',
      'emergency_response_confirmed_repair',
    ].includes(action)
  )
    return 'info';
  return 'default';
}

export function IncidentActivityTimeline({
  activities,
  evidence,
  labels,
  evidencePath,
  page,
  total,
  busy,
  error,
  reload,
  changePage,
  actorName,
}: {
  activities: IncidentActivity[];
  evidence: IncidentEvidence[];
  labels: Record<string, string>;
  evidencePath: string;
  page: number;
  total: number;
  busy: boolean;
  error: string | undefined | null;
  reload: () => void;
  changePage: (page: number) => void;
  actorName?: (id: string) => string | undefined | null;
}) {
  const action = useOwnerAction();
  const { session } = useAuth();
  // Exact persisted foreign key only: an image for another page must never be
  // treated as unlinked just because that activity is not currently visible.
  const unique = [...new Map(evidence.map((item) => [item.id, item])).values()];
  const byActivity = new Map<string, IncidentEvidence[]>();
  for (const item of unique) {
    if (!item.activityId) continue;
    const group = byActivity.get(item.activityId) ?? [];
    group.push(item);
    byActivity.set(item.activityId, group);
  }
  const legacy = unique.filter((item) => !item.activityId);
  function images(items: IncidentEvidence[]) {
    if (!items.length) return null;
    return (
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 180px), 1fr))',
          gap: 1,
        }}
      >
        {items.map((item) => {
          const path = `${evidencePath}/${item.id}`;
          const label = evidenceLabel(item.kind);
          return (
            <Stack
              key={item.id}
              spacing={0.75}
              sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1, minWidth: 0 }}
            >
              <Typography variant="body2" sx={{ fontWeight: 650 }}>
                {label}
              </Typography>
              <PrivateEvidenceViewer
                label={label}
                filename={`bang-chung-${item.id}.${item.contentType === 'image/png' ? 'png' : 'jpg'}`}
                cacheKey={path}
                inlineThumbnail
                inlineDownload
                contentType={item.contentType}
                fetchBlob={(signal) => action.request<Blob>(path, { signal }, 'blob')}
                fetchImageVariant={(signal, variant) =>
                  action.request<Blob>(path + '?variant=' + variant, { signal }, 'blob')
                }
              />
            </Stack>
          );
        })}
      </Box>
    );
  }
  return (
    <Stack spacing={1.5} aria-label="Timeline tiến độ">
      <OwnerFeedback busy={busy} error={error} />
      {error && (
        <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={reload}>
          Tải lại tiến độ
        </Button>
      )}
      {!busy && !error && !activities.length && !legacy.length && (
        <Typography color="text.secondary">Chưa có cập nhật tiến độ.</Typography>
      )}
      {[...new Map(activities.map((event) => [event.id, event])).values()].map((event) => (
        <Stack
          key={event.id}
          spacing={0.75}
          component="article"
          aria-label={labels[event.action] ?? 'Đã cập nhật công việc'}
          sx={(theme) => {
            const tone = activityTone(event.action);
            const color =
              tone === 'default' ? theme.palette.text.disabled : theme.palette[tone].main;
            const rail = tone === 'default' ? theme.palette.divider : theme.palette[tone].light;
            return {
              pl: 2,
              pb: 1.5,
              borderLeft: 2,
              borderColor: rail,
              position: 'relative',
              '&:before': {
                content: '""',
                position: 'absolute',
                top: 6,
                left: -6,
                width: 10,
                height: 10,
                bgcolor: color,
                borderRadius: '50%',
              },
            };
          }}
        >
          <Typography
            sx={(theme) => {
              const tone = activityTone(event.action);
              return {
                fontWeight: 700,
                color: tone === 'default' ? theme.palette.text.primary : theme.palette[tone].main,
              };
            }}
          >
            {labels[event.action] ?? 'Đã cập nhật công việc'}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            {formatInstant(event.occurredAt)} ·{' '}
            {event.actorDisplayName ||
              (event.actorId
                ? actorName?.(event.actorId) ||
                  (event.actorId === session?.userId ? 'Owner' : 'Người thực hiện')
                : 'Chưa ghi nhận người thực hiện')}
          </Typography>
          {!!event.note && (
            <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {event.note}
            </Typography>
          )}
          {images(byActivity.get(event.id) ?? [])}
        </Stack>
      ))}
      {total > 0 && <OwnerPagination page={page} total={total} change={changePage} busy={busy} />}
      {page === 1 && legacy.length > 0 && (
        <Stack spacing={1}>
          <Typography variant="subtitle2">Ảnh chưa gắn hoạt động</Typography>
          <Typography variant="caption" color="text.secondary">
            Chưa có liên kết hoạt động trong dữ liệu máy chủ.
          </Typography>
          {images(legacy)}
        </Stack>
      )}
    </Stack>
  );
}
