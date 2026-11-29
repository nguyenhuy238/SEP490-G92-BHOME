import { Box, Stack, Typography } from '@mui/material';
import { useMeterApi } from '../../meters/useMeterApi';
import { PrivateEvidenceViewer } from '../../../components/common/PrivateEvidenceViewer';
import type { TaskEvidence } from '../taskContracts';
import { taskRoot } from '../useOperationalTasksApi';
function EvidenceImage({
  taskId,
  evidence,
  index,
}: {
  taskId: string;
  evidence: TaskEvidence;
  index: number;
}) {
  const { request } = useMeterApi();
  const path = taskRoot + '/' + taskId + '/evidence/' + evidence.id;
  return (
    <Box sx={{ minWidth: 0 }}>
      <PrivateEvidenceViewer
        label={'Bằng chứng ' + (index + 1)}
        filename={
          'bang-chung-nhiem-vu-' +
          (index + 1) +
          (evidence.contentType === 'image/png' ? '.png' : '.jpg')
        }
        contentType={evidence.contentType}
        cacheKey={path}
        inlineThumbnail
        inlineDownload
        fetchBlob={(signal) => request<Blob>(path, { signal }, 'blob')}
        fetchImageVariant={(signal, variant) =>
          request<Blob>(path + '?variant=' + variant, { signal }, 'blob')
        }
      />
      <Typography sx={{ fontSize: 12 }} color="text.secondary">
        {evidence.submissionId ? 'Đã nộp kết quả' : 'Ảnh tiến độ'}
      </Typography>
    </Box>
  );
}
export function TaskEvidenceGallery({
  taskId,
  evidence,
}: {
  taskId: string;
  evidence: TaskEvidence[];
}) {
  if (!evidence.length)
    return (
      <Typography sx={{ fontSize: 14 }} color="text.secondary">
        Chưa có bằng chứng được tải lên.
      </Typography>
    );
  return (
    <Stack sx={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 2 }}>
      {evidence.map((item, index) => (
        <EvidenceImage key={item.id} taskId={taskId} evidence={item} index={index} />
      ))}
    </Stack>
  );
}
