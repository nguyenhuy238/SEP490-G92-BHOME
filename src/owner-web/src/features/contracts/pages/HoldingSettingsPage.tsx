import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Stack,
  Slider,
  TextField,
  Typography,
} from '@mui/material';
import { History, Save } from 'lucide-react';
import { useAuth } from '../../../../../../packages/client-core/src/auth';
import { createApiClient } from '../../../../../../packages/client-core/src/api';
import {
  holdingSettingsClient,
  simulateHolding,
  validHoldingPolicy,
  type HoldingPolicyFields,
  type HoldingSettings,
} from '../../../../../../packages/client-core/src/holdingSettings';
import {
  contractError,
  formatContractMoney,
} from '../../../../../../packages/client-core/src/contracts';
import { apiBaseUrl, isMockMode } from '../../../services/config';
import { PageHeader } from '../../../components/common/PortalUI';
import { templateApi } from '../../contract-templates/templateApi';
import { ConfiguredTermsVariablePicker } from '../../contract-templates/ConfiguredTermsVariablePicker';

const panelSx = { borderColor: '#E2E8F0', borderRadius: '12px', p: { xs: 2, md: 3 } };
const policyKeys = [
  'maxHoldingDays',
  'minDepositPercent',
  'dailyDepositPercent',
  'paymentDeadlineHours',
] as const;
function editablePolicy(
  settings: HoldingSettings | null,
  defaults: HoldingPolicyFields,
): HoldingPolicyFields {
  if (settings?.isLegacyPolicy || !settings || policyKeys.some((key) => settings[key] == null))
    return defaults;
  return {
    maxHoldingDays: settings.maxHoldingDays!,
    minDepositPercent: settings.minDepositPercent!,
    dailyDepositPercent: settings.dailyDepositPercent!,
    paymentDeadlineHours: settings.paymentDeadlineHours!,
  };
}

export default function HoldingSettingsPage({ embedded = false }: { embedded?: boolean } = {}) {
  return isMockMode ? (
    <Stack spacing={3}>
      {!embedded && <PageHeader title="Chính sách hợp đồng giữ chỗ" />}
      <Alert severity="info">Chính sách giữ chỗ chỉ hoạt động ở chế độ API.</Alert>
    </Stack>
  ) : (
    <LiveHoldingSettingsPage embedded={embedded} />
  );
}

function LiveHoldingSettingsPage({ embedded }: { embedded: boolean }) {
  const { client } = useAuth();
  const request = useMemo(
    () =>
      createApiClient(apiBaseUrl, () => client.session?.accessToken, client.clear, client.refresh),
    [client],
  );
  const api = useMemo(() => holdingSettingsClient(request), [request]);
  const catalog = useMemo(() => templateApi(request), [request]);
  const termsInput = useRef<HTMLTextAreaElement>(null);
  const [settings, setSettings] = useState<HoldingSettings | null>(null);
  const [terms, setTerms] = useState('');
  const [baseline, setBaseline] = useState('');
  const [policy, setPolicy] = useState<HoldingPolicyFields | null>(null);
  const [baselinePolicy, setBaselinePolicy] = useState<HoldingPolicyFields | null>(null);
  const [referenceRent, setReferenceRent] = useState('3000000');
  const [referenceDays, setReferenceDays] = useState(1);
  const [revision, setRevision] = useState(0);
  const [history, setHistory] = useState<HoldingSettings[] | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [historyRevision, setHistoryRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const lock = useRef(false);
  const legacy =
    settings !== null &&
    (settings.isLegacyPolicy || policyKeys.some((key) => settings[key] == null));
  const dirty =
    terms !== baseline || JSON.stringify(policy) !== JSON.stringify(baselinePolicy) || legacy;
  const [quote, setQuote] = useState<{
    key: string;
    result: ReturnType<typeof simulateHolding>;
    error: string;
  } | null>(null);
  const [quoteRevision, setQuoteRevision] = useState(0);
  const valid = !!policy && validHoldingPolicy(policy);
  const quoteKey =
    policy &&
    valid &&
    /^\d{1,18}$/.test(referenceRent) &&
    BigInt(referenceRent) > 0n &&
    referenceDays >= 1 &&
    referenceDays <= policy.maxHoldingDays
      ? JSON.stringify([referenceRent, referenceDays, policy])
      : null;
  const currentQuote = quoteKey !== null && quote?.key === quoteKey ? quote : null;
  const preview = currentQuote?.result ?? null;
  const previewError = currentQuote?.error ?? '';
  const previewBusy = quoteKey !== null && currentQuote === null;
  useEffect(() => {
    if (!policy || quoteKey === null) return;
    const abort = new AbortController();
    const delay = setTimeout(() => {
      void api
        .simulate(referenceRent, referenceDays, policy, abort.signal)
        .then((result) => {
          if (!abort.signal.aborted) setQuote({ key: quoteKey, result, error: '' });
        })
        .catch(() => {
          if (!abort.signal.aborted)
            setQuote({
              key: quoteKey,
              result: null,
              error: 'Không tính được mô phỏng từ Backend.',
            });
        });
    }, 200);
    return () => {
      clearTimeout(delay);
      abort.abort();
    };
  }, [api, policy, quoteKey, referenceRent, referenceDays, quoteRevision]);

  useEffect(() => {
    const abort = new AbortController();
    void Promise.all([api.get(abort.signal), api.defaults(abort.signal)])
      .then(([value, defaults]) => {
        if (abort.signal.aborted) return;
        if (!validHoldingPolicy(defaults)) throw new Error('Invalid policy defaults');
        setSettings(value);
        setTerms(value?.terms ?? '');
        setBaseline(value?.terms ?? '');
        const editable = editablePolicy(value, defaults);
        setPolicy(editable);
        setBaselinePolicy(editable);
        setReferenceDays(editable.maxHoldingDays);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(contractError(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [api, revision]);

  useEffect(() => {
    if (!historyOpen) return;
    const abort = new AbortController();
    void api
      .versions(abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setHistory(value);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setHistoryError(contractError(e));
      });
    return () => abort.abort();
  }, [api, historyOpen, settings?.version, historyRevision]);

  async function save() {
    if (lock.current || !terms.trim() || !policy || !valid) return;
    lock.current = true;
    setSaving(true);
    setError('');
    try {
      await api.save({ terms: terms.trim(), expectedVersion: settings?.version ?? 0, ...policy });
      const persisted = await api.get();
      setSettings(persisted);
      setTerms(persisted?.terms ?? '');
      setBaseline(persisted?.terms ?? '');
      const savedPolicy = editablePolicy(persisted, policy);
      setPolicy(savedPolicy);
      setBaselinePolicy(savedPolicy);
      setSuccess('Đã lưu chính sách giữ chỗ toàn hệ thống.');
      setConfirmOpen(false);
    } catch (e) {
      setError(contractError(e));
      setConfirmOpen(false);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return (
    <Stack spacing={2.5} sx={{ maxWidth: 1120, mx: 'auto', minWidth: 0 }}>
      {embedded ? (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button variant="outlined" href="/configuration/contract-templates?type=Holding">
            Tải và quản lý mẫu giữ chỗ
          </Button>
        </Box>
      ) : (
        <>
          <PageHeader
            title="Chính sách hợp đồng giữ chỗ"
            actions={
              <Button variant="outlined" href="/configuration/contract-templates?type=Holding">
                Tải và quản lý mẫu giữ chỗ
              </Button>
            }
          />
          <Alert severity="info" sx={{ borderRadius: 2 }}>
            Áp dụng thống nhất cho tất cả cơ sở hiện tại và cơ sở tạo mới thuộc Owner này.
          </Alert>
        </>
      )}
      {legacy && (
        <Alert severity="warning">
          Chính sách hiện tại vẫn giữ một tháng dương lịch và cọc bằng một tháng tiền thuê. Các
          thông số mới dưới đây chỉ áp dụng sau khi xác nhận lưu.
        </Alert>
      )}
      {policy && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
          <Paper variant="outlined" sx={panelSx}>
            <Stack spacing={2}>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                Chính sách giữ chỗ
              </Typography>
              {(
                [
                  ['maxHoldingDays', 'Thời gian giữ chỗ tối đa', 1, 30, 'ngày'],
                  ['minDepositPercent', 'Tỷ lệ cọc tối thiểu', 5, 100, '%'],
                  ['dailyDepositPercent', 'Tỷ lệ cọc theo giá thuê ngày', 0, 100, '%'],
                ] as const
              ).map(([key, label, min, max, unit]) => (
                <Box key={key}>
                  <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                    <Typography variant="body2">{label}</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {policy[key]} {unit}
                    </Typography>
                  </Stack>
                  <Slider
                    aria-label={label}
                    value={policy[key]}
                    min={min}
                    max={max}
                    step={1}
                    disabled={saving || loading}
                    onChange={(_, value) => {
                      if (typeof value !== 'number') return;
                      setPolicy({ ...policy, [key]: value });
                      if (key === 'maxHoldingDays')
                        setReferenceDays((days) => Math.min(days, value));
                    }}
                  />
                  <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                    <Typography variant="caption">
                      {min} {unit}
                    </Typography>
                    <Typography variant="caption">
                      {max} {unit}
                    </Typography>
                  </Stack>
                </Box>
              ))}
              <TextField
                type="number"
                label="Hạn thanh toán (giờ)"
                value={Number.isNaN(policy.paymentDeadlineHours) ? '' : policy.paymentDeadlineHours}
                disabled={saving || loading}
                slotProps={{ htmlInput: { min: 1, step: 1 } }}
                error={
                  !Number.isSafeInteger(policy.paymentDeadlineHours) ||
                  policy.paymentDeadlineHours < 1
                }
                onChange={(e) =>
                  setPolicy({
                    ...policy,
                    paymentDeadlineHours: e.target.value === '' ? NaN : Number(e.target.value),
                  })
                }
              />
            </Stack>
          </Paper>
          <Paper variant="outlined" sx={panelSx}>
            <Stack spacing={1.5}>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                Mô phỏng tiền giữ chỗ
              </Typography>
              <TextField
                label="Giá thuê tháng tham khảo (VNĐ)"
                value={referenceRent}
                onChange={(e) => setReferenceRent(e.target.value)}
                slotProps={{ htmlInput: { inputMode: 'numeric' } }}
              />
              <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                <Typography variant="body2">Số ngày giữ chỗ</Typography>
                <Typography sx={{ fontWeight: 600 }}>{referenceDays} ngày</Typography>
              </Stack>
              <Slider
                aria-label="Số ngày giữ chỗ mô phỏng"
                value={referenceDays}
                min={1}
                max={policy.maxHoldingDays}
                step={1}
                disabled={policy.maxHoldingDays === 1}
                onChange={(_, value) => {
                  if (typeof value === 'number') setReferenceDays(value);
                }}
              />
              {previewBusy ? (
                <CircularProgress size={22} aria-label="Đang tính mô phỏng" />
              ) : previewError ? (
                <Alert
                  severity="error"
                  action={
                    <Button
                      size="small"
                      onClick={() => {
                        setQuote(null);
                        setQuoteRevision((value) => value + 1);
                      }}
                    >
                      Thử lại
                    </Button>
                  }
                >
                  {previewError}
                </Alert>
              ) : preview ? (
                <>
                  {[
                    ['Giá thuê quy đổi/ngày', preview.dailyRent],
                    ['Mức cọc mỗi ngày', preview.dailyDeposit],
                    ['Cọc tối thiểu', preview.minDeposit],
                    ['Cọc theo số ngày giữ', preview.depositByDays],
                  ].map(([label, amount]) => (
                    <Stack key={label} direction="row" sx={{ justifyContent: 'space-between' }}>
                      <Typography variant="body2" color="text.secondary">
                        {label}
                      </Typography>
                      <Typography variant="body2">{formatContractMoney(amount)}</Typography>
                    </Stack>
                  ))}
                  <Box sx={{ pt: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="body2" color="text.secondary">
                      Tiền giữ chỗ phải thanh toán
                    </Typography>
                    <Typography variant="h5" color="success.main" sx={{ fontWeight: 700 }}>
                      {formatContractMoney(preview.total)}
                    </Typography>
                  </Box>
                  <Typography variant="caption" color="text.secondary">
                    {preview.threshold === null || preview.threshold >= policy.maxHoldingDays
                      ? 'Tiền cọc không tăng trong thời gian giữ chỗ cho phép.'
                      : `Tiền cọc bắt đầu tăng từ ngày ${Math.max(1, preview.threshold + 1)}.`}
                  </Typography>
                </>
              ) : (
                <Typography color="error" variant="body2">
                  Nhập giá thuê dương và thông số hợp lệ để mô phỏng.
                </Typography>
              )}
            </Stack>
          </Paper>
        </Box>
      )}
      <Paper
        variant="outlined"
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && dirty && terms.trim()) setConfirmOpen(true);
        }}
        sx={panelSx}
      >
        <Stack spacing={2}>
          <Box>
            <Typography component="h2" variant="h6" sx={{ fontWeight: 700 }}>
              Điều khoản giữ chỗ
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Chỉnh sửa nội dung áp dụng cho các hợp đồng giữ chỗ tạo sau khi lưu.
            </Typography>
          </Box>
          {loading && <CircularProgress size={22} aria-label="Đang tải chính sách" />}
          {error && <Alert severity="error">{error}</Alert>}
          {error && (
            <Button
              disabled={saving}
              onClick={() => {
                setLoading(true);
                setError('');
                setConfirmOpen(false);
                setRevision((v) => v + 1);
              }}
            >
              Tải lại chính sách
            </Button>
          )}
          {success && !dirty && <Alert severity="success">{success}</Alert>}
          {!loading && !settings && !terms && (
            <Alert severity="warning">
              Chưa có chính sách toàn cục. Nhập điều khoản và lưu để bật tạo hợp đồng giữ chỗ.
            </Alert>
          )}
          <TextField
            label="Điều khoản giữ chỗ"
            inputRef={termsInput}
            multiline
            minRows={7}
            maxRows={18}
            required
            value={terms}
            disabled={loading || saving}
            onChange={(e) => setTerms(e.target.value)}
            helperText="Điều khoản áp dụng cho hợp đồng mới theo chính sách toàn hệ thống."
          />
          <Box>
            <ConfiguredTermsVariablePicker
              kind="Holding"
              load={catalog.catalog}
              input={termsInput}
              value={terms}
              onChange={setTerms}
              disabled={loading || saving}
            />
          </Box>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.25}
            sx={{ justifyContent: 'space-between', alignItems: { xs: 'stretch', sm: 'center' } }}
          >
            <Button
              startIcon={<History size={17} />}
              onClick={() => {
                setHistory(null);
                setHistoryError('');
                setHistoryOpen(true);
              }}
              disabled={loading}
            >
              Lịch sử phiên bản
            </Button>
            <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
              <Button
                disabled={!dirty || saving}
                onClick={() => {
                  setTerms(baseline);
                  setPolicy(baselinePolicy);
                  if (baselinePolicy) setReferenceDays(baselinePolicy.maxHoldingDays);
                  setError('');
                  setSuccess('');
                }}
              >
                Hủy thay đổi
              </Button>
              <Button
                variant="contained"
                type="submit"
                disabled={loading || saving || !dirty || !terms.trim() || !valid}
                startIcon={
                  saving ? <CircularProgress size={16} color="inherit" /> : <Save size={17} />
                }
              >
                {saving ? 'Đang lưu…' : 'Lưu chính sách'}
              </Button>
            </Stack>
          </Stack>
          {settings && (
            <Typography variant="caption" color="text.secondary">
              Phiên bản {settings.version} · Cập nhật{' '}
              {new Date(settings.updatedAt).toLocaleString('vi-VN')}
            </Typography>
          )}
        </Stack>
      </Paper>
      <Dialog open={confirmOpen} onClose={() => !saving && setConfirmOpen(false)}>
        <DialogTitle>Xác nhận cập nhật chính sách?</DialogTitle>
        <DialogContent>
          Chính sách mới áp dụng cho hợp đồng giữ chỗ được tạo sau khi lưu. Hợp đồng và cấu hình
          lịch sử hiện có được giữ nguyên.
        </DialogContent>
        <DialogActions>
          <Button disabled={saving} onClick={() => setConfirmOpen(false)}>
            Quay lại
          </Button>
          <Button
            variant="contained"
            disabled={saving || !terms.trim() || !valid}
            onClick={() => void save()}
          >
            Xác nhận lưu
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={historyOpen} onClose={() => setHistoryOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Lịch sử chính sách giữ chỗ</DialogTitle>
        <DialogContent>
          {historyError ? (
            <Alert
              severity="error"
              action={
                <Button
                  onClick={() => {
                    setHistoryError('');
                    setHistory(null);
                    setHistoryRevision((v) => v + 1);
                  }}
                >
                  Tải lại
                </Button>
              }
            >
              {historyError}
            </Alert>
          ) : history === null ? (
            <CircularProgress size={22} />
          ) : history.length === 0 ? (
            <Typography color="text.secondary">Chưa có lịch sử chính sách.</Typography>
          ) : (
            <Stack spacing={2}>
              {history.map((revision) => (
                <Box
                  key={revision.version}
                  sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 1.5 }}
                >
                  <Typography sx={{ fontWeight: 700 }}>
                    Phiên bản {revision.version}
                    {revision.version === settings?.version ? ' · Hiện tại' : ''}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {new Date(revision.updatedAt).toLocaleString('vi-VN')} ·{' '}
                    {revision.maxHoldingDays == null
                      ? 'Thời hạn 1 tháng · Tiền giữ chỗ bằng 1 tháng tiền thuê'
                      : `${revision.maxHoldingDays} ngày · Cọc tối thiểu ${revision.minDepositPercent}% · Cọc theo ngày ${revision.dailyDepositPercent}% · Hạn thanh toán ${revision.paymentDeadlineHours} giờ`}
                  </Typography>
                  <Typography
                    variant="body2"
                    sx={{ mt: 1, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                  >
                    {revision.terms}
                  </Typography>
                </Box>
              ))}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setHistoryOpen(false)}>Đóng</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
