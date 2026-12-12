import { TextField } from '../../../components/common/ValidatedForm';
import { useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  LinearProgress,
  Paper,
  Stack,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { useAuth } from '../../../../../../packages/client-core/src/auth';
import {
  contractError,
  displayContractDate,
  formatContractMoney,
  validTerminationDepositReturn,
  type ContractClient,
  type MoveOut,
} from '../../../../../../packages/client-core/src/contracts';
import { formatInstant } from '../../../../../../packages/client-core/src/localization';
import { useContractsApi } from '../hooks/useContractsApi';
import { MoneyField } from '../../../components/common/MoneyField';

const title = 'Yêu cầu kết thúc hợp đồng';
const labels = {
  Requested: 'Chờ phê duyệt',
  Approved: 'Đã chấp nhận',
  Rejected: 'Đã từ chối',
  AwaitingConsent: 'Yêu cầu cũ chưa duyệt',
} as const;
const colors = {
  Requested: 'warning',
  Approved: 'success',
  Rejected: 'error',
  AwaitingConsent: 'warning',
} as const;

export default function TerminationReviewPage() {
  const { contractId = '' } = useParams();
  const api = useContractsApi();
  const { session } = useAuth();
  return (
    <TerminationReviewPanel key={contractId} id={contractId} api={api} ownerId={session?.userId} />
  );
}

export function TerminationReviewPanel({
  id,
  api,
  ownerId,
  embedded = false,
  onChanged,
}: {
  id: string;
  api: ContractClient;
  ownerId?: string;
  embedded?: boolean;
  onChanged?: () => void;
}) {
  const cache = useQueryClient();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const queryKey = ['contract-termination-review', ownerId, id];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.terminationReview(id, signal),
    retry: false,
  });
  const [decisionDialog, setDecisionDialog] = useState<{
    action: 'approve' | 'reject';
    version: number;
  } | null>(null);
  const dialog = decisionDialog?.action;
  const [reason, setReason] = useState('');
  const [depositReturn, setDepositReturn] = useState('0');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ severity: 'success' | 'error'; text: string }>();
  const submission = useRef<{
    action: string;
    reason: string;
    version: number;
    key: string;
  } | null>(null);
  const lock = useRef(false);
  const review = query.data;
  const pending = review?.status === 'Requested';
  const chooseDeposit = review?.canChooseDepositReturn === true;
  const validDeposit =
    !chooseDeposit || validTerminationDepositReturn(depositReturn, review?.availableDeposit);

  function openDecision(action: 'approve' | 'reject') {
    if (!review) return;
    setReason('');
    setDepositReturn(review.approvedEarlyTerminationDepositReturn?.split('.')[0] ?? '0');
    setMessage(undefined);
    setDecisionDialog({ action, version: review.version });
  }

  async function decide() {
    if (
      !decisionDialog ||
      !pending ||
      lock.current ||
      (dialog === 'reject' && !reason.trim()) ||
      (dialog === 'approve' && !validDeposit)
    )
      return;
    const { action: decision, version } = decisionDialog;
    const note = decision === 'reject' ? reason.trim() : chooseDeposit ? depositReturn : '';
    if (
      submission.current?.action !== decision ||
      submission.current.reason !== note ||
      submission.current.version !== version
    ) {
      submission.current = { action: decision, reason: note, version, key: crypto.randomUUID() };
    }
    lock.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      const updated = await api.mutate<MoveOut>(
        id,
        decision === 'approve' ? `move-out/approve?expectedVersion=${version}` : 'move-out/reject',
        decision === 'reject'
          ? { reason: note, expectedVersion: version }
          : chooseDeposit
            ? { earlyTerminationDepositReturn: depositReturn }
            : {},
        submission.current.key,
      );
      cache.setQueryData(queryKey, {
        ...review,
        version: updated.version,
        status: decision === 'approve' ? 'Approved' : 'Rejected',
        ...(decision === 'reject' ? { rejectionReason: note } : {}),
      });
      setDecisionDialog(null);
      setMessage({
        severity: 'success',
        text: decision === 'approve' ? 'Đã chấp nhận yêu cầu.' : 'Đã từ chối yêu cầu.',
      });
      await Promise.all([
        query.refetch(),
        cache.invalidateQueries({ queryKey: ['contracts'] }),
        cache.invalidateQueries({ queryKey: ['contract-workflow', id] }),
        cache.invalidateQueries({ queryKey: ['contract-expiry-reminders'] }),
        cache.invalidateQueries({ queryKey: ['notification-list'] }),
        cache.invalidateQueries({ queryKey: ['move-out-inbox'] }),
      ]);
      onChanged?.();
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        error.status === 409
      ) {
        setDecisionDialog(null);
        await query.refetch();
        setMessage({
          severity: 'error',
          text: 'Yêu cầu đã thay đổi. Vui lòng kiểm tra trạng thái mới trước khi tiếp tục.',
        });
        onChanged?.();
      } else {
        setMessage({ severity: 'error', text: contractError(error) });
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Stack spacing={2} sx={{ width: '100%', maxWidth: 820, mx: 'auto', minWidth: 0 }}>
      <Box>
        {!embedded && (
          <Button
            component={Link}
            to={`/contracts?contractId=${encodeURIComponent(id)}`}
            sx={{ mb: 1 }}
          >
            Về chi tiết hợp đồng
          </Button>
        )}
        <Typography component={embedded ? 'h2' : 'h1'} variant={embedded ? 'h6' : 'h4'}>
          {embedded ? 'Xét duyệt yêu cầu chấm dứt hợp đồng' : title}
        </Typography>
      </Box>
      {query.isPending && <LinearProgress aria-label="Đang tải yêu cầu" />}
      {query.error && (
        <Alert
          severity="error"
          action={<Button onClick={() => void query.refetch()}>Tải lại</Button>}
        >
          {contractError(query.error)}
        </Alert>
      )}
      {message && !dialog && <Alert severity={message.severity}>{message.text}</Alert>}
      {review && (
        <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, minWidth: 0 }}>
          <Stack spacing={2.5}>
            <Box>
              <Chip label={labels[review.status]} color={colors[review.status]} size="small" />
              {review.isForced && <Typography variant="body2">Trả phòng bắt buộc</Typography>}
            </Box>
            <Box component="dl" sx={{ m: 0, display: 'grid', gap: 1.75 }}>
              {[
                ['Cơ sở', review.locationName],
                ['Phòng', review.roomNumber],
                ['Người thuê', review.tenantName || 'Chưa có thông tin'],
                [
                  'Thời hạn hợp đồng',
                  `${displayContractDate(review.startDate)} – ${displayContractDate(review.endDate)}`,
                ],
                ['Ngày đề xuất kết thúc', displayContractDate(review.proposedDate)],
                ['Lý do kết thúc', review.reason],
                ...(!pending && review.status !== 'AwaitingConsent'
                  ? [
                      ['Người xét duyệt', review.decidedBy || 'Chưa có thông tin'],
                      [
                        'Thời điểm xét duyệt',
                        review.decidedAt ? formatInstant(review.decidedAt) : 'Chưa có thông tin',
                      ],
                    ]
                  : []),
                ...(review.status === 'Rejected'
                  ? [['Lý do từ chối', review.rejectionReason]]
                  : []),
              ].map(([label, value]) => (
                <Box
                  key={label}
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '190px minmax(0, 1fr)' },
                    gap: { xs: 0.25, sm: 2 },
                  }}
                >
                  <Typography component="dt" variant="body2" color="text.secondary">
                    {label}
                  </Typography>
                  <Typography
                    component="dd"
                    variant="body2"
                    sx={{ m: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}
                  >
                    {value || '—'}
                  </Typography>
                </Box>
              ))}
            </Box>
            {!pending && review.approvedEarlyTerminationDepositReturn != null && (
              <Typography>
                Cọc đồng ý trả lại trước cấn trừ:{' '}
                {formatContractMoney(review.approvedEarlyTerminationDepositReturn)}
              </Typography>
            )}
            {pending && (
              <>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ pt: 2, borderTop: 1, borderColor: 'divider' }}
                >
                  {review.isForced
                    ? 'Phê duyệt tạo nhiệm vụ kiểm tra trả phòng cho Staff. Owner quyết toán sau khi kiểm tra, không cần người thuê phản hồi.'
                    : 'Hợp đồng cá nhân sẽ chấm dứt theo ngày được duyệt; nếu là khách thuê cuối cùng, hệ thống tạo nhiệm vụ trả phòng.'}
                </Typography>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={1}
                  sx={{ justifyContent: 'flex-end' }}
                >
                  <Button
                    variant="outlined"
                    disabled={busy || query.isError}
                    onClick={() => openDecision('reject')}
                  >
                    Từ chối
                  </Button>
                  <Button
                    variant="contained"
                    disabled={busy || query.isError}
                    onClick={() => openDecision('approve')}
                  >
                    {embedded ? 'Duyệt yêu cầu chấm dứt hợp đồng' : 'Chấp nhận yêu cầu'}
                  </Button>
                </Stack>
              </>
            )}
          </Stack>
        </Paper>
      )}
      <Dialog
        open={!!dialog}
        onClose={() => !busy && setDecisionDialog(null)}
        fullWidth
        fullScreen={narrow}
        maxWidth="xs"
        aria-labelledby="termination-decision-title"
      >
        <DialogTitle id="termination-decision-title">
          {dialog === 'reject'
            ? 'Từ chối yêu cầu kết thúc hợp đồng'
            : 'Chấp nhận yêu cầu kết thúc hợp đồng?'}
        </DialogTitle>
        <DialogContent>
          {dialog === 'reject' ? (
            <TextField
              autoFocus
              required
              fullWidth
              multiline
              minRows={3}
              margin="dense"
              label="Lý do từ chối"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={busy}
              slotProps={{ htmlInput: { maxLength: 2000 } }}
            />
          ) : (
            <DialogContentText>
              {review?.isForced
                ? 'Sau khi phê duyệt, hệ thống tạo nhiệm vụ kiểm tra trả phòng cho Staff. Hợp đồng chưa kết thúc cho đến khi Owner hoàn tất.'
                : 'Hệ thống xử lý hợp đồng cá nhân theo ngày đề nghị. Nếu đây là khách thuê cuối cùng, hệ thống tạo nhiệm vụ kiểm tra trả phòng cho nhân viên.'}
            </DialogContentText>
          )}
          {dialog === 'approve' && chooseDeposit && (
            <Stack spacing={2} sx={{ mt: 2 }}>
              <Alert severity="warning">
                Trả phòng trước hạn mặc định mất cọc. Số tiền đồng ý trả lại sẽ được cấn trừ phí khi
                quyết toán, chưa phải số tiền chuyển cho khách thuê.
              </Alert>
              <MoneyField
                fullWidth
                label="Số tiền cọc muốn trả lại (₫)"
                value={depositReturn}
                onValueChange={setDepositReturn}
                disabled={busy}
                error={!validDeposit}
                helperText={
                  review?.availableDeposit == null
                    ? 'Chưa xác minh được cọc khả dụng. Hãy tải lại yêu cầu.'
                    : `Nhập từ 0 đến ${formatContractMoney(review.availableDeposit)} (cọc còn khả dụng).`
                }
              />
            </Stack>
          )}
          {message?.severity === 'error' && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {message.text}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setDecisionDialog(null)}>
            Hủy
          </Button>
          <Button
            variant="contained"
            color={dialog === 'reject' ? 'error' : 'primary'}
            disabled={
              busy ||
              !pending ||
              (dialog === 'reject' && !reason.trim()) ||
              (dialog === 'approve' && !validDeposit)
            }
            onClick={() => void decide()}
          >
            {dialog === 'reject' ? 'Xác nhận từ chối' : 'Xác nhận chấp nhận'}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
