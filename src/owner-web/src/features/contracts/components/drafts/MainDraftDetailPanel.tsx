import { TextField } from '../../../../components/common/ValidatedForm';
import { useEffect, useRef, useState } from 'react';
import { contactPhoneError } from '../../../../../../../packages/client-core/src/contactPhone';
import { Alert, Button, MenuItem, Stack, Typography } from '@mui/material';
import { useMainDraftApi } from '../../hooks/useContractsApi';
import {
  contractError,
  mutationKeys,
} from '../../../../../../../packages/client-core/src/contracts';
import {
  mainDraftMessages,
  formatDraftMoney,
  type MainDraftFiles,
  type MainDraftView,
} from '../../../../../../../packages/client-core/src/mainDrafts';
import { MainDraftReleasePanel } from './MainDraftReleasePanel';
import { ContractDocumentViewer } from '../signing/ContractDocumentViewer';
import { useObjectUrl } from '../../hooks/useObjectUrl';
import { contractPdfName } from '../../../../../../../packages/client-core/src/contractPdfName';
import { downloadBlob } from '../../../../utils/downloadBlob';
import { AdvanceRentOverview } from './AdvanceRentOverview';
import { MainInitialFinancialOverview } from './MainInitialFinancialOverview';
import { useAdvanceRentQuote } from '../../hooks/useAdvanceRentQuote';

export function MainDraftDetailPanel({
  id,
  onChanged,
  onReleased,
}: {
  id: string;
  onChanged: () => void;
  onReleased?: () => void;
}) {
  const api = useMainDraftApi();
  const [draft, setDraft] = useState<MainDraftView | null>(null);
  const quote = useAdvanceRentQuote(
    api,
    draft
      ? { ...draft.input, contractId: draft.id }
      : {
          roomId: '',
          representativeResidentId: '',
          residentIds: [],
          startDate: '',
          endDate: '',
        },
    draft?.status === 'Draft',
  );
  const [files, setFiles] = useState<MainDraftFiles | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const lock = useRef(false),
    [keys] = useState(() => mutationKeys(() => crypto.randomUUID()));
  const [dirty, setDirty] = useState(false);
  const advanceRent = quote.summary ?? (dirty ? null : draft?.preparation.advanceRent);
  const [previewFile, setPreviewFile] = useState<{ id: string; blob: Blob } | null>(null);
  const previewUrl = useObjectUrl(
    `${id}/${files?.pdf?.id ?? ''}`,
    previewFile && previewFile.id === files?.pdf?.id ? async () => previewFile.blob : null,
  );
  useEffect(() => {
    const c = new AbortController();
    api
      .get(id, c.signal)
      .then((v) => {
        if (!c.signal.aborted) {
          setDraft(v);
          setDirty(false);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(contractError(e));
      });
    return () => c.abort();
  }, [api, id]);
  async function save(preview: boolean) {
    if (!draft || lock.current) return;
    if (contactPhoneError(draft.input.tenantPhone ?? '', true)) {
      setError(contactPhoneError(draft.input.tenantPhone ?? '', true));
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    setFiles(null);
    setPreviewFile(null);
    try {
      const input = { ...draft.input, expectedVersion: draft.version };
      const updated = await api.save(id, input, keys.get('main-draft', input));
      keys.confirmed('main-draft', input);
      setDraft(updated);
      setDirty(false);
      onChanged();
      if (preview) setFiles(await api.generate(id));
    } catch (e) {
      const code = (e as { code?: string }).code;
      setError(code && mainDraftMessages[code] ? mainDraftMessages[code] : contractError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function download(pdf: boolean) {
    const file = pdf ? files?.pdf : files?.docx;
    if (!file || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const bytes = await api.file(id, file.id);
      try {
        if (pdf) {
          setPreviewFile({ id: file.id, blob: new Blob([bytes], { type: 'application/pdf' }) });
          return;
        }
        downloadBlob(
          new Blob([bytes], {
            type: pdf
              ? 'application/pdf'
              : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          }),
          `hop-dong-nhap.${pdf ? 'pdf' : 'docx'}`,
        );
      } finally {
        bytes.fill(0);
      }
    } catch (e) {
      setError(contractError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Stack spacing={2}>
      {!!error && <Alert severity="error">{error}</Alert>}
      {!draft ? (
        <Typography>Đang tải bản nháp…</Typography>
      ) : (
        <>
          <Typography variant="h6">Hợp đồng nháp</Typography>
          {!!draft.contractCode && (
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              Mã hợp đồng: {draft.contractCode}
            </Typography>
          )}
          <Typography>Trạng thái: {draft.status}</Typography>
          {draft.preparation.initialFinancialSummary && (
            <MainInitialFinancialOverview
              value={draft.preparation.initialFinancialSummary}
              stale={dirty}
            />
          )}
          <Typography>
            {draft.preparation.locationName} · Phòng {draft.preparation.roomNumber}
          </Typography>
          <Typography>{draft.preparation.residents.map((r) => r.fullName).join(', ')}</Typography>
          {draft.preparation.charges.map((p) => (
            <Typography key={p.id}>
              {p.name}: {formatDraftMoney(p.rate)}
            </Typography>
          ))}
          <Typography>
            Tiền cọc:{' '}
            {draft.preparation.securityDeposit === null
              ? 'Chưa cấu hình'
              : formatDraftMoney(draft.preparation.securityDeposit)}
          </Typography>
          <TextField
            select
            label="Số kỳ tiền thuê thanh toán"
            value={draft.input.rentPaymentPeriods ?? 1}
            disabled={
              busy ||
              quote.loading ||
              draft.status !== 'Draft' ||
              !(quote.summary ?? draft.preparation.advanceRent)?.registrationAllowed
            }
            onChange={(e) => {
              setFiles(null);
              setDirty(true);
              setDraft(
                (v) =>
                  v && { ...v, input: { ...v.input, rentPaymentPeriods: Number(e.target.value) } },
              );
            }}
          >
            {Array.from(
              {
                length: Math.max(
                  1,
                  (quote.summary ?? draft.preparation.advanceRent)?.maxPeriods ?? 1,
                ),
              },
              (_, index) => (
                <MenuItem key={index + 1} value={index + 1}>
                  {index + 1} kỳ
                </MenuItem>
              ),
            )}
          </TextField>
          {quote.loading && <Typography role="status">Đang cập nhật các kỳ thanh toán…</Typography>}
          {quote.error && <Alert severity="error">{quote.error}</Alert>}
          {!quote.loading && advanceRent && <AdvanceRentOverview summary={advanceRent} agreement />}
          {(['startDate', 'endDate', 'tenantPhone', 'tenantPlaceOfIssue', 'notes'] as const).map(
            (key) => (
              <TextField
                key={key}
                label={
                  {
                    startDate: 'Ngày bắt đầu',
                    endDate: 'Ngày kết thúc',
                    tenantPhone: 'Điện thoại người thuê',
                    tenantPlaceOfIssue: 'Nơi cấp CCCD',
                    notes: 'Ghi chú',
                  }[key]
                }
                type={key.endsWith('Date') ? 'date' : key === 'tenantPhone' ? 'tel' : 'text'}
                error={
                  key === 'tenantPhone' && !!contactPhoneError(draft.input.tenantPhone ?? '', true)
                }
                helperText={
                  key === 'tenantPhone'
                    ? contactPhoneError(draft.input.tenantPhone ?? '', true)
                    : undefined
                }
                slotProps={{ inputLabel: { shrink: true } }}
                value={draft.input[key]}
                disabled={busy || draft.status !== 'Draft'}
                onChange={(e) => {
                  setFiles(null);
                  setDirty(true);
                  setDraft(
                    (v) =>
                      v && {
                        ...v,
                        input: {
                          ...v.input,
                          ...(key.endsWith('Date') ? { rentPaymentPeriods: 1 } : {}),
                          [key]: e.target.value,
                        },
                      },
                  );
                }}
              />
            ),
          )}
          {draft.status === 'Draft' && (
            <Stack direction="row" spacing={1}>
              <Button disabled={busy} onClick={() => void save(false)}>
                Lưu nháp
              </Button>
              <Button disabled={busy} variant="contained" onClick={() => void save(true)}>
                Xem trước hợp đồng
              </Button>
            </Stack>
          )}
          {files?.previewError && (
            <Alert severity="warning">
              {mainDraftMessages[files.previewError] ?? files.previewError}
            </Alert>
          )}
          {files?.pdf && (
            <Button disabled={busy} onClick={() => void download(true)}>
              Mở hoặc tải PDF
            </Button>
          )}
          {previewUrl && (
            <ContractDocumentViewer
              url={previewUrl}
              title="PDF hợp đồng nháp"
              filename={contractPdfName('Main', id)}
            />
          )}
          {files?.docx && (
            <Button disabled={busy} onClick={() => void download(false)}>
              Tải DOCX
            </Button>
          )}
          {draft.status === 'Draft' && (
            <MainDraftReleasePanel
              key={`${draft.id}:${draft.version}`}
              draft={draft}
              disabled={dirty || busy}
              onReleased={onReleased || onChanged}
            />
          )}
        </>
      )}
    </Stack>
  );
}
