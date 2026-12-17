import { templateOperationMessage } from '../../../contract-templates/ownerTemplateMessages';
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
  type MainDraftAppendixChange,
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
import {
  rentPaymentPeriodFieldLabel,
  rentPaymentPeriodOptionLabel,
} from '../../../../../../../packages/client-core/src/advanceRent';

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
  const [appendixUpload, setAppendixUpload] = useState<{ file: File; key: string } | null>(null);
  const advanceRent = quote.summary ?? (dirty ? null : draft?.preparation.advanceRent);
  const staleV2Quote =
    dirty &&
    (draft?.preparation.advanceRent?.rentPeriodVersion === 2 ||
      quote.summary?.rentPeriodVersion === 2) &&
    (quote.loading ||
      !!quote.error ||
      !quote.summary ||
      !quote.preparation ||
      quote.preparation.blockers.length > 0);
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
          setDirty(v.preparation.blockers.includes('rent_periods_save_again'));
          setAppendixUpload(null);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(templateOperationMessage(e, 'runtime') ?? contractError(e));
      });
    return () => c.abort();
  }, [api, id]);
  async function save(preview: boolean) {
    if (!draft || lock.current) return;
    if (draft.status === 'Draft' && staleV2Quote) {
      setError('Cần cập nhật báo giá theo kỳ thuê mới trước khi lưu bản nháp.');
      return;
    }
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
      setError(
        templateOperationMessage(e, 'runtime') ??
          (code && mainDraftMessages[code] ? mainDraftMessages[code] : contractError(e)),
      );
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
      setError(templateOperationMessage(e, 'runtime') ?? contractError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function changeAppendix(fileId?: string) {
    if (!draft || draft.status !== 'Draft' || dirty || lock.current) return;
    if (!fileId && !appendixUpload) return;
    if (fileId && !window.confirm('Bỏ phụ lục này khỏi bản nháp và tạo lại PDF để duyệt?')) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      let change: MainDraftAppendixChange | undefined;
      if (fileId) {
        const input = { fileId, expectedVersion: draft.version };
        change = await api.removeAppendix(
          id,
          fileId,
          draft.version,
          keys.get('main-draft-appendix-remove', input),
        );
        keys.confirmed('main-draft-appendix-remove', input);
      } else if (appendixUpload) {
        change = await api.addAppendix(id, draft.version, appendixUpload.file, appendixUpload.key);
        setAppendixUpload(null);
      }
      setFiles(null);
      setPreviewFile(null);
      if (change) {
        setDraft({ ...draft, version: change.version, appendices: change.appendices });
      }
      setDraft(await api.get(id));
      onChanged();
    } catch (e) {
      const code = (e as { code?: string }).code;
      setError(code && mainDraftMessages[code] ? mainDraftMessages[code] : contractError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function downloadAppendix(fileId: string, name: string) {
    if (!draft || draft.status !== 'Draft' || lock.current || dirty) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const bytes = await api.appendixFile(id, fileId, draft.version);
      try {
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
      } finally {
        bytes.fill(0);
      }
    } catch (e) {
      const code = (e as { code?: string }).code;
      setError(code && mainDraftMessages[code] ? mainDraftMessages[code] : contractError(e));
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
          {draft.preparation.blockers.includes('rent_periods_save_again') && (
            <Alert severity="warning">{mainDraftMessages.rent_periods_save_again}</Alert>
          )}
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
          {draft.preparation.charges
            .filter((p) => !draft.preparation.personFees?.some((fee) => fee.policyId === p.id))
            .map((p) => (
              <Typography key={p.id}>
                {p.name}: {formatDraftMoney(p.rate)}
              </Typography>
            ))}
          {draft.preparation.personFees?.map((fee) => (
            <Typography key={fee.policyId}>
              {fee.name}: {fee.payingCount} người · {formatDraftMoney(fee.monthlyAmount)}/tháng
              {fee.minimumChargeAge != null && ` · Miễn dưới ${fee.minimumChargeAge} tuổi`}
              {fee.exemptNames.length > 0 && ` (${fee.exemptNames.join(', ')})`}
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
            label={rentPaymentPeriodFieldLabel(
              quote.summary ?? (dirty ? null : draft.preparation.advanceRent),
            )}
            value={draft.input.rentPaymentPeriods ?? 1}
            disabled={
              busy ||
              quote.loading ||
              !!quote.error ||
              draft.status !== 'Draft' ||
              !(quote.summary ?? (dirty ? null : draft.preparation.advanceRent))
                ?.registrationAllowed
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
                  (quote.summary ?? (dirty ? null : draft.preparation.advanceRent))?.maxPeriods ??
                    1,
                ),
              },
              (_, index) => (
                <MenuItem key={index + 1} value={index + 1}>
                  {rentPaymentPeriodOptionLabel(
                    index + 1,
                    quote.summary ?? (dirty ? null : draft.preparation.advanceRent),
                  )}
                </MenuItem>
              ),
            )}
          </TextField>
          {quote.loading && (
            <Typography role="status">Đang cập nhật số tháng trả trước…</Typography>
          )}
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
              <Button disabled={busy || staleV2Quote} onClick={() => void save(false)}>
                Lưu nháp
              </Button>
              <Button
                disabled={busy || staleV2Quote}
                variant="contained"
                onClick={() => void save(true)}
              >
                Xem trước hợp đồng
              </Button>
            </Stack>
          )}
          <Stack spacing={1}>
            <Typography variant="subtitle1">Phụ lục PDF ký cùng hợp đồng</Typography>
            <Typography variant="body2" color="text.secondary">
              Phụ lục được chuyển thành các trang ảnh PDF, ghép vào cuối hợp đồng để hai bên cùng
              xem và ký. Bản DOCX chỉ chứa nội dung hợp đồng chính. Tối đa 3 tệp, 5 trang mỗi tệp,
              tổng 10 trang và 5 MiB sau xử lý.
            </Typography>
            {(draft.appendices ?? []).length === 0 && (
              <Typography variant="body2">Chưa có phụ lục.</Typography>
            )}
            {(draft.appendices ?? []).map((appendix) => (
              <Stack
                key={appendix.fileId}
                direction="row"
                sx={{ alignItems: 'center' }}
                spacing={1}
              >
                <Typography variant="body2" sx={{ flex: 1, overflowWrap: 'anywhere' }}>
                  {appendix.name} · {appendix.pageCount} trang
                </Typography>
                {draft.status === 'Draft' && (
                  <>
                    <Button
                      disabled={busy || dirty}
                      onClick={() => void downloadAppendix(appendix.fileId, appendix.name)}
                    >
                      Tải phụ lục
                    </Button>
                    <Button
                      color="error"
                      disabled={busy || dirty}
                      onClick={() => void changeAppendix(appendix.fileId)}
                    >
                      Bỏ phụ lục
                    </Button>
                  </>
                )}
              </Stack>
            ))}
            {draft.status === 'Draft' && (draft.appendices ?? []).length < 3 && (
              <Stack spacing={1}>
                {dirty && (
                  <Typography variant="body2">Lưu nháp trước khi thay đổi phụ lục.</Typography>
                )}
                <Button component="label" variant="outlined" disabled={dirty || busy}>
                  Chọn PDF phụ lục
                  <input
                    hidden
                    type="file"
                    aria-label="Tệp phụ lục PDF"
                    disabled={dirty || busy}
                    accept=".pdf,application/pdf"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (!file) return;
                      setAppendixUpload(null);
                      if (
                        !file.name.toLowerCase().endsWith('.pdf') ||
                        file.size > 5 * 1024 * 1024
                      ) {
                        setError('Chọn tệp PDF không quá 5 MiB.');
                        return;
                      }
                      setError('');
                      setAppendixUpload({ file, key: crypto.randomUUID() });
                    }}
                  />
                </Button>
                {appendixUpload && (
                  <Stack direction="row" sx={{ alignItems: 'center' }} spacing={1}>
                    <Typography variant="body2" sx={{ flex: 1, overflowWrap: 'anywhere' }}>
                      {appendixUpload.file.name}
                    </Typography>
                    <Button disabled={dirty || busy} onClick={() => setAppendixUpload(null)}>
                      Hủy
                    </Button>
                    <Button
                      variant="contained"
                      disabled={dirty || busy}
                      onClick={() => void changeAppendix()}
                    >
                      Thêm phụ lục
                    </Button>
                  </Stack>
                )}
              </Stack>
            )}
          </Stack>
          {files?.previewError && (
            <Alert severity="warning">
              {templateOperationMessage({ code: files.previewError }, 'runtime') ??
                mainDraftMessages[files.previewError] ??
                'Chưa tạo được PDF cho bản nháp này. Hãy kiểm tra nội dung và dữ liệu hợp đồng trước khi thử lại.'}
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
              disabled={dirty || busy || !!appendixUpload}
              onReleased={onReleased || onChanged}
            />
          )}
        </>
      )}
    </Stack>
  );
}
