import { templateOperationMessage } from '../../../contract-templates/ownerTemplateMessages';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Alert, Box, Button, LinearProgress, Stack, Tab, Tabs, Typography } from '@mui/material';
import {
  contractError,
  formatContractMoney,
  mutationKeys,
  text,
  type ContractClient,
  type ContractView,
} from '../../../../../../../packages/client-core/src/contracts';
import { formatInstant } from '../../../../../../../packages/client-core/src/localization';
import { ChartCard } from '../../../../components/common/PortalUI';
import { ContractDocumentViewer } from '../signing/ContractDocumentViewer';
import { contractPdfName } from '../../../../../../../packages/client-core/src/contractPdfName';
import { ContractTerms } from './ContractTerms';

export function ContractConfigurationPanel({ api }: { api: ContractClient }) {
  const query = useQuery({
    queryKey: ['contract-configuration'],
    queryFn: ({ signal }) => api.configuration(signal),
  });
  return (
    <Box sx={{ pt: 1, pb: 0.5 }}>
      {query.isFetching && <LinearProgress />}
      {query.error && (
        <Alert severity="error">
          {contractError(query.error)}
          <Button onClick={() => void query.refetch()}>Thử lại</Button>
        </Alert>
      )}
      {query.data && (
        <Stack spacing={1}>
          <Typography>
            {query.data.template.title} · phiên bản {query.data.template.version}
          </Typography>
          <Typography>Trường tài liệu: {query.data.template.fields.join(', ')}</Typography>
          <Typography>
            Chế độ ký:{' '}
            {query.data.signingMode === 'Simulated' ? 'Ký mô phỏng' : 'Nhà cung cấp điện tử'}
          </Typography>
          {!query.data.template.available && (
            <Alert severity="warning">{text(query.data.template.blocker ?? '')}</Alert>
          )}
          <Alert severity="info">{text(query.data.holdingBlocker)}</Alert>
        </Stack>
      )}
    </Box>
  );
}

export function ContractWorkflowPanel({
  api,
  contract,
}: {
  api: ContractClient;
  contract: ContractView;
}) {
  const id = contract.id;
  const cache = useQueryClient();
  const workflowKey = [
    'contract-workflow',
    id,
    contract.status,
    contract.signatures.map((s) => s.status).join(','),
  ];
  const versions = useQuery({
    queryKey: ['contract-versions', id, contract.status],
    queryFn: ({ signal }) => api.versions(id, signal),
  });
  const previewKey = [...workflowKey, 'previews'];
  const previewsQuery = useQuery({
    queryKey: previewKey,
    queryFn: ({ signal }) => api.previews(id, signal),
  });
  const depositsQuery = useQuery({
    queryKey: [...workflowKey, 'deposits'],
    queryFn: ({ signal }) => api.deposits(id, signal),
  });
  const auditQuery = useQuery({
    queryKey: [...workflowKey, 'audit'],
    queryFn: ({ signal }) => api.audit(id, signal),
  });
  const [tab, setTab] = useState(0);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false);
  const [keys] = useState(() => mutationKeys(() => crypto.randomUUID()));
  const queries = [auditQuery, versions, previewsQuery, depositsQuery];
  const selectedQuery = queries[tab];
  const previews = currentData(previewsQuery);
  const deposits = currentData(depositsQuery);
  const audit = currentData(auditQuery);
  const versionData = currentData(versions);
  const refresh = () => Promise.all(queries.map((query) => query.refetch()));
  function isCurrentPreview() {
    const current = cache.getQueryState(previewKey);
    return (
      current?.status === 'success' &&
      current.fetchStatus === 'idle' &&
      !current.isInvalidated &&
      current.dataUpdatedAt === previewsQuery.dataUpdatedAt
    );
  }
  async function run(work: () => Promise<void>) {
    if (lock.current || !previews || !isCurrentPreview()) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(templateOperationMessage(e, 'runtime') ?? contractError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <ChartCard
      title="Tài liệu và lịch sử"
      action={
        <Button
          size="small"
          disabled={queries.some((query) => query.isFetching) || busy}
          onClick={() => void refresh()}
        >
          Tải lại tài liệu và lịch sử
        </Button>
      }
    >
      <Tabs
        value={tab}
        onChange={(_, next: number) => setTab(next)}
        variant="scrollable"
        sx={{ minHeight: 36, mb: 1.5, borderBottom: 1, borderColor: 'divider' }}
      >
        <Tab sx={{ minHeight: 36 }} label={`Lịch sử (${audit?.length ?? '—'})`} />
        <Tab sx={{ minHeight: 36 }} label={`Phiên bản (${versionData?.length ?? '—'})`} />
        <Tab sx={{ minHeight: 36 }} label={`PDF xem trước (${previews?.length ?? '—'})`} />
        <Tab sx={{ minHeight: 36 }} label={`Cọc đã xác minh (${deposits?.length ?? '—'})`} />
      </Tabs>
      {selectedQuery.isFetching && <LinearProgress aria-label="Đang tải dữ liệu hợp đồng" />}
      {selectedQuery.fetchStatus === 'paused' && (
        <Alert severity="warning">Chưa thể tải dữ liệu hợp đồng. Chờ kết nối để thử lại.</Alert>
      )}
      {selectedQuery.error && (
        <Alert severity="error">
          {contractError(selectedQuery.error)}
          <Button
            disabled={selectedQuery.isFetching || busy}
            onClick={() => void selectedQuery.refetch()}
          >
            Thử tải lại mục này
          </Button>
        </Alert>
      )}
      {!!error && <Alert severity="error">{error}</Alert>}
      {tab === 0 && audit && (
        <Stack component="ol" spacing={0.5} sx={{ m: 0, pl: 0, listStyle: 'none' }}>
          {!audit.length && <Typography color="text.secondary">Chưa có sự kiện.</Typography>}
          {[...audit].reverse().map((a, i) => (
            <Stack component="li" direction="row" spacing={1.5} key={i}>
              <Typography variant="body2" color="text.secondary" sx={{ minWidth: 130 }}>
                {formatInstant(a.occurredAt)}
              </Typography>
              <Typography variant="body2">{text(a.action)}</Typography>
            </Stack>
          ))}
        </Stack>
      )}
      {tab === 1 && (
        <Stack spacing={1.5}>
          {versionData?.map((v) => (
            <Box key={v.id}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {text(v.kind)} · {text(v.status)} · {v.startDate} → {v.endDate}
                {v.monthlyRent === null ? '' : ` · ${formatContractMoney(v.monthlyRent)}`}
              </Typography>
              <ContractTerms terms={v.terms} />
            </Box>
          ))}
        </Stack>
      )}
      {tab === 2 && (
        <Stack spacing={1}>
          <Typography variant="body2" color="text.secondary">
            Bản PDF tạo từ nội dung đã niêm phong trên máy chủ, trước khi ký.
          </Typography>
          <Box>
            <Button
              variant="outlined"
              size="small"
              disabled={busy || !previews}
              onClick={() =>
                void run(async () => {
                  await api.mutate(id, 'previews', undefined, keys.get('preview', id));
                  keys.confirmed('preview', id);
                  await Promise.all([
                    previewsQuery.refetch(),
                    auditQuery.refetch(),
                    depositsQuery.refetch(),
                  ]);
                })
              }
            >
              Tạo / lấy bản PDF xem trước
            </Button>
          </Box>
          {previews?.length === 0 && <Typography>Chưa tạo bản xem trước.</Typography>}
          {previews && (
            <AvailablePreviews
              key={JSON.stringify([previewKey, previewsQuery.dataUpdatedAt])}
              api={api}
              contract={contract}
              previews={previews}
              busy={busy}
              run={run}
              isCurrent={isCurrentPreview}
            />
          )}
        </Stack>
      )}
      {tab === 3 && (
        <Stack spacing={1}>
          <Typography variant="body2" color="text.secondary">
            Giao dịch Owner đã đối chiếu với ngân hàng; không dựa vào ảnh chuyển khoản.
          </Typography>
          {deposits?.length === 0 && <Typography>Chưa có khoản cọc được xác minh.</Typography>}
          {deposits?.map((d) => (
            <Box key={d.id}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {formatContractMoney(d.amount)} · {d.bankTransactionReference} ·{' '}
                {formatInstant(d.verifiedAt)}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {d.verificationReason}
              </Typography>
            </Box>
          ))}
        </Stack>
      )}
    </ChartCard>
  );
}

function currentData<T>(query: UseQueryResult<T>): T | undefined {
  return query.isSuccess && query.fetchStatus === 'idle' ? query.data : undefined;
}

function AvailablePreviews({
  api,
  contract,
  previews,
  busy,
  run,
  isCurrent,
}: {
  api: ContractClient;
  contract: ContractView;
  previews: Awaited<ReturnType<ContractClient['previews']>>;
  busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  isCurrent: () => boolean;
}) {
  const id = contract.id;
  const [url, setUrl] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  async function openFile(fileId: string, downloadName?: string) {
    if (!isCurrent()) return;
    const controller = new AbortController();
    pending.current = controller;
    try {
      const blob = await api.preview(id, fileId, controller.signal);
      if (controller.signal.aborted || !isCurrent()) return;
      const source = URL.createObjectURL(blob);
      if (downloadName) {
        const a = document.createElement('a');
        a.href = source;
        a.download = downloadName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(source), 1000);
      } else setUrl(source);
    } catch (error) {
      if (!controller.signal.aborted && isCurrent()) throw error;
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }
  return (
    <>
      {previews.map((f) => (
        <Stack
          key={f.id}
          direction="row"
          spacing={1}
          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        >
          <Typography variant="body2">
            {f.templateId} · v{f.templateVersion} · {formatInstant(f.recordedAt)}
          </Typography>
          <Button size="small" disabled={busy} onClick={() => void run(() => openFile(f.id))}>
            Xem PDF
          </Button>
          <Button
            size="small"
            disabled={busy}
            onClick={() =>
              void run(() =>
                openFile(f.id, contractPdfName(contract.kind, `${id}-v${f.templateVersion}`)),
              )
            }
          >
            Tải PDF xem trước
          </Button>
        </Stack>
      ))}
      {url && (
        <ContractDocumentViewer
          title="Bản PDF hợp đồng từ máy chủ"
          url={url}
          filename={contractPdfName(contract.kind, id)}
        />
      )}
    </>
  );
}
