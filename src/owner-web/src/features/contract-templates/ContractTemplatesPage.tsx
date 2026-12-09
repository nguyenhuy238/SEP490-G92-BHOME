import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  Step,
  StepLabel,
  Stepper,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useAuth } from '../../../../../packages/client-core/src/auth';
import {
  createApiClient,
  getUserFriendlyMessage,
  infrastructureError,
} from '../../../../../packages/client-core/src/api';
import { apiBaseUrl } from '../../services/config';
import { PageHeader } from '../../components/common/PortalUI';
import {
  templateApi,
  hasBlockingIssues,
  type Assignment,
  type RecognitionItem,
  type Checklist,
  type Standard,
  type Kind,
  type Library,
  type Preview,
  type Version,
} from './templateApi';

import { RecognitionSummary } from './RecognitionSummary';
import { TemplateChecklistView } from './TemplateChecklistView';
import { TemplateVariableLibrary } from './TemplateVariableLibrary';

const status = (v: Version) =>
  v.status === 'Archived'
    ? 'Đã lưu trữ'
    : v.status === 'Confirmed'
      ? 'Đã xác nhận'
      : hasBlockingIssues(v)
        ? 'Cần chỉnh sửa'
        : 'Chờ xác nhận';
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function ContractTemplatesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { client } = useAuth();
  const request = useMemo(
    () =>
      createApiClient(apiBaseUrl, () => client.session?.accessToken, client.clear, client.refresh),
    [client],
  );
  const api = useMemo(() => templateApi(request), [request]);
  const [searchParams, setSearchParams] = useSearchParams();
  const kind: Kind = searchParams.get('type') === 'Holding' ? 'Holding' : 'Main';
  const [area, setArea] = useState(0);
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [recognition, setRecognition] = useState<RecognitionItem[]>([]);
  const [checklist, setChecklist] = useState<Checklist>();
  const [standard, setStandard] = useState<Standard>();
  const [guideOpen, setGuideOpen] = useState(false);
  const [locations, setLocations] = useState<{ id: string; name: string }[]>([]);
  const [assignments, setAssignments] = useState<Record<string, Assignment>>({});
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [flags, setFlags] = useState<{ mainEnabled: boolean; holdingEnabled: boolean }>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [catalog, setCatalog] = useState(false);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [file, setFile] = useState<File>();
  const [libraryId, setLibraryId] = useState<string>();
  const [selected, setSelected] = useState<Version>();
  const [hashes, setHashes] = useState<Preview>();
  const [pdf, setPdf] = useState<string>();
  const [pdfBlob, setPdfBlob] = useState<Blob>();
  const [viewed, setViewed] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [warningsAccepted, setWarningsAccepted] = useState(false);
  const hasWarnings = selected?.validation.some((issue) => issue.severity === 'Warning') ?? false;
  const [pdfPage, setPdfPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [archive, setArchive] = useState<Version>();
  const [removing, setRemoving] = useState<{ version: Version; name: string }>();
  useEffect(
    () => () => {
      if (pdf) URL.revokeObjectURL(pdf);
    },
    [pdf],
  );
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [list, places] = await Promise.all([
        api.list(kind),
        request<{ items: { id: string; name: string; isActive: boolean }[] }>(
          '/api/v1/locations?page=1&pageSize=100',
        ),
        api.flags().then(setFlags),
      ]);
      const all = [...places.items];
      for (let page = 2; ; page++) {
        if ((page === 2 ? places.items : all.slice((page - 2) * 100)).length < 100) break;
        const next = await request<{ items: typeof places.items }>(
          `/api/v1/locations?page=${page}&pageSize=100`,
        );
        all.push(...next.items);
        if (next.items.length < 100) break;
      }
      const active = all.filter((x) => x.isActive);
      setLibraries(list);
      setLocations(active);
      const values = await Promise.all(
        active.map(async (x) => [x.id, await api.assignment(x.id, kind)] as const),
      );
      setAssignments(Object.fromEntries(values));
      setChoices(
        Object.fromEntries(
          values.map(([id, x]) => [id, x.isDefault ? 'default' : x.templateVersionId]),
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [api, kind, request]);
  useEffect(() => {
    const task = setTimeout(() => {
      void reload().catch((e) => setError(infrastructureError(e) ?? getUserFriendlyMessage(e)));
    }, 0);
    return () => clearTimeout(task);
  }, [reload]);
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(infrastructureError(e) ?? getUserFriendlyMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function resetPreview() {
    setChecklist(undefined);
    setPdf(undefined);
    setPdfBlob(undefined);
    setHashes(undefined);
    setViewed(false);
    setReviewed(false);
    setAccepted(false);
    setWarningsAccepted(false);
    setPdfPage(1);
    setZoom(100);
  }
  function start(id?: string, title = '') {
    resetPreview();
    setRecognition([]);
    setLibraryId(id);
    setSelected(undefined);
    setName(title);
    setFile(undefined);
    setStep(0);
    setOpen(true);
  }
  async function show(v: Version) {
    resetPreview();
    setRecognition([]);
    setLibraryId(v.templateId);
    setName(libraries.find((l) => l.id === v.templateId)?.name ?? name);
    setSelected(v);
    setStep(1);
    setOpen(true);
    setRecognition(await api.recognition(v.id));
    setChecklist(await api.checklist(v.id));
    if (hasBlockingIssues(v)) return;
    let result: Preview;
    if (v.status === 'Confirmed' || v.status === 'Archived')
      result = { templateHash: v.sha256, previewHash: v.previewHash! };
    else result = await api.preview(v.id);
    const blob = await api.file(`/versions/${v.id}/preview`);
    setPdfBlob(blob);
    setPdf(URL.createObjectURL(blob));
    setHashes(result);
  }
  async function showDefault() {
    resetPreview();
    setSelected(undefined);
    setLibraryId(undefined);
    setStep(1);
    setOpen(true);
    const blob = await api.file(`/defaults/${kind}/preview`);
    setPdfBlob(blob);
    setPdf(URL.createObjectURL(blob));
  }
  const confirmed = libraries.flatMap((l) =>
    l.versions.filter((v) => v.status === 'Confirmed').map((v) => ({ ...v, name: l.name })),
  );
  const enabled = kind === 'Main' ? flags?.mainEnabled : flags?.holdingEnabled;
  return (
    <Stack spacing={2}>
      {!embedded && <PageHeader title="Mẫu hợp đồng" />}
      <Typography color="text.secondary">
        Thay đổi mẫu chỉ áp dụng cho hợp đồng được tạo sau khi cập nhật. Các hợp đồng đã tạo trước
        đó không bị ảnh hưởng.
      </Typography>
      {error && (
        <Alert severity="error" onClose={() => setError('')}>
          {error}
          <Button onClick={() => void run(reload)}>Tải lại dữ liệu</Button>
        </Alert>
      )}
      {notice && (
        <Alert severity="success" onClose={() => setNotice('')}>
          {notice}
        </Alert>
      )}
      <Tabs value={area} onChange={(_, value) => setArea(value)}>
        <Tab label="Thư viện mẫu" />
        <Tab label="Cấu hình theo cơ sở" />
      </Tabs>
      <Tabs
        value={kind}
        onChange={(_, value: Kind) => {
          if (!busy && !loading && value !== kind) {
            setLoading(true);
            setLibraries([]);
            setAssignments({});
            setSearchParams((current) => {
              const next = new URLSearchParams(current);
              next.set('type', value);
              return next;
            });
          }
        }}
      >
        <Tab value="Main" label="Hợp đồng chính thức" />
        <Tab value="Holding" label="Hợp đồng giữ chỗ" />
      </Tabs>
      {!enabled && (flags || !error) && (
        <Alert severity="info">
          {flags
            ? 'Mẫu có thể được xác nhận và cấu hình, nhưng chức năng áp dụng mẫu động chưa được kích hoạt. Việc xác nhận mẫu không tự bật chức năng này.'
            : 'Đang kiểm tra trạng thái áp dụng mẫu động.'}
        </Alert>
      )}
      {(loading || busy) && <LinearProgress aria-label="Đang xử lý mẫu hợp đồng" />}
      {area === 0 ? (
        <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <Button variant="contained" disabled={busy || loading} onClick={() => start()}>
              Thêm mẫu
            </Button>
            <Button
              onClick={() =>
                void run(async () =>
                  download(await api.file(`/standards/${kind}/file`), `BHOME-${kind}.docx`),
                )
              }
            >
              Tải mẫu chuẩn BHOME
            </Button>
            <Button onClick={() => setCatalog(true)}>Hướng dẫn tải mẫu</Button>
            <TemplateVariableLibrary key={kind} kind={kind} load={api.catalog} />
          </Stack>
          <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell>Mẫu / phiên bản</TableCell>
                  <TableCell>Trạng thái</TableCell>
                  <TableCell>Ngày tạo</TableCell>
                  <TableCell>Thao tác</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                <TableRow>
                  <TableCell>
                    Mẫu chuẩn BHOME · {kind === 'Main' ? 'Chính thức' : 'Giữ chỗ'}
                  </TableCell>
                  <TableCell>
                    <Chip size="small" label="Mẫu mặc định" />
                  </TableCell>
                  <TableCell>—</TableCell>
                  <TableCell>
                    <Button disabled={busy || loading} onClick={() => void run(showDefault)}>
                      Xem PDF mẫu chuẩn
                    </Button>
                    <Button
                      onClick={() =>
                        void run(async () =>
                          download(await api.file(`/standards/${kind}/file`), `BHOME-${kind}.docx`),
                        )
                      }
                    >
                      Tải DOCX
                    </Button>
                  </TableCell>
                </TableRow>
                {libraries.map((l) =>
                  l.versions.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell>
                        <Typography sx={{ fontWeight: 600 }}>{l.name}</Typography>Phiên bản{' '}
                        {v.versionNumber}
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={status(v)}
                          color={v.status === 'Confirmed' ? 'success' : 'default'}
                        />
                      </TableCell>
                      <TableCell>{new Date(v.createdAt).toLocaleDateString('vi-VN')}</TableCell>
                      <TableCell>
                        <Stack direction="row" sx={{ flexWrap: 'wrap' }}>
                          <Button disabled={busy} onClick={() => void run(() => show(v))}>
                            Xem / xác nhận
                          </Button>
                          <Button
                            onClick={() =>
                              void run(async () =>
                                download(
                                  await api.file(`/versions/${v.id}/original`),
                                  `${l.name}-v${v.versionNumber}.docx`,
                                ),
                              )
                            }
                          >
                            DOCX
                          </Button>
                          <Button onClick={() => start(l.id, l.name)}>Thêm phiên bản</Button>
                          {v.status === 'Confirmed' && (
                            <Button onClick={() => setArchive(v)}>Lưu trữ</Button>
                          )}
                          <Button
                            color="error"
                            disabled={busy || loading}
                            onClick={() => setRemoving({ version: v, name: l.name })}
                          >
                            Xóa
                          </Button>
                        </Stack>
                      </TableCell>
                    </TableRow>
                  )),
                )}
              </TableBody>
            </Table>
          </Paper>
          {!loading && !error && !libraries.length && (
            <Typography color="text.secondary">
              Chưa có mẫu riêng. Tải file Word của bạn để bắt đầu.
            </Typography>
          )}
        </>
      ) : (
        <Stack spacing={2}>
          {locations.map((location) => (
            <Paper variant="outlined" key={location.id} sx={{ p: 2 }}>
              <Typography variant="h6">{location.name}</Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }}>
                <TextField
                  select
                  label="Mẫu áp dụng"
                  value={choices[location.id] ?? 'default'}
                  onChange={(e) => setChoices((c) => ({ ...c, [location.id]: e.target.value }))}
                  sx={{ flex: 1 }}
                >
                  <MenuItem value="default">Mẫu mặc định BHOME</MenuItem>
                  {confirmed.map((v) => (
                    <MenuItem key={v.id} value={v.id}>
                      {v.name} · Phiên bản {v.versionNumber}
                    </MenuItem>
                  ))}
                </TextField>
                <Button
                  disabled={busy || !assignments[location.id]}
                  onClick={() => {
                    const v = confirmed.find((v) => v.id === choices[location.id]);
                    if (v) void run(() => show(v));
                    else void run(showDefault);
                  }}
                >
                  Xem mẫu
                </Button>
                <Button
                  variant="contained"
                  disabled={busy || !assignments[location.id]}
                  onClick={() =>
                    void run(async () => {
                      try {
                        await api.assign(
                          location.id,
                          kind,
                          choices[location.id],
                          assignments[location.id].revision,
                        );
                        setNotice('Đã cập nhật cấu hình mẫu cho cơ sở.');
                        await reload();
                      } catch (e) {
                        if ((e as { status?: number }).status === 409) {
                          await reload();
                          setError(
                            'Cấu hình đã được thay đổi. Dữ liệu mới nhất đã được tải lại; hãy chọn và xác nhận lại.',
                          );
                        } else throw e;
                      }
                    })
                  }
                >
                  Áp dụng
                </Button>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
      <Dialog
        open={open}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        fullWidth
        maxWidth="lg"
      >
        <DialogTitle>
          {selected
            ? `Phiên bản ${selected.versionNumber}`
            : step > 0
              ? 'Mẫu chuẩn BHOME'
              : libraryId
                ? `Phiên bản mới · ${name}`
                : 'Thêm mẫu hợp đồng'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            {error && <Alert severity="error">{error}</Alert>}
            <Stepper activeStep={step}>
              {['Tải mẫu lên', 'Kiểm tra và xem trước', 'Xác nhận mẫu'].map((label) => (
                <Step key={label}>
                  <StepLabel>{label}</StepLabel>
                </Step>
              ))}
            </Stepper>
            {busy && <LinearProgress />}
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () =>
                    download(
                      await api.file(`/standards/${kind}/file`),
                      `BHOME-${kind}-mau-Word.docx`,
                    ),
                  )
                }
              >
                Tải mẫu Word BHOME
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    setStandard(await api.standard(kind));
                    setGuideOpen(true);
                  })
                }
              >
                Hướng dẫn định dạng
              </Button>
              {selected && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () =>
                      download(
                        await api.file(`/versions/${selected.id}/original`),
                        selected.originalFileName ?? 'hop-dong-goc.docx',
                      ),
                    )
                  }
                >
                  Tải lại file gốc
                </Button>
              )}
            </Stack>
            {step === 0 && (
              <>
                <TextField
                  label="Tên mẫu"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  disabled={!!libraryId}
                />
                <Button component="label" variant="outlined">
                  Chọn DOCX · tối đa 5 MB
                  <input
                    hidden
                    type="file"
                    accept=".docx"
                    onChange={(e) => {
                      const value = e.target.files?.[0];
                      if (
                        value &&
                        (!value.name.toLowerCase().endsWith('.docx') ||
                          value.size > 5 * 1024 * 1024)
                      ) {
                        setError('Chọn file DOCX không quá 5 MB.');
                        setFile(undefined);
                      } else setFile(value);
                    }}
                  />
                </Button>
                {file && (
                  <Typography>
                    {file.name} · {(file.size / 1024).toFixed(0)} KB
                  </Typography>
                )}
              </>
            )}
            {selected &&
              step > 0 &&
              (checklist ? (
                <TemplateChecklistView value={checklist} />
              ) : (
                <RecognitionSummary items={recognition} />
              ))}
            {step > 0 && (!selected || !hasBlockingIssues(selected)) && (
              <>
                <Alert severity="info">
                  PDF xem trước sử dụng dữ liệu giả lập. Hãy kiểm tra từng trang, nội dung và vùng
                  ký.
                </Alert>
                {pdf ? (
                  <Box
                    component="iframe"
                    title="PDF xem trước mẫu hợp đồng"
                    src={`${pdf}#page=${pdfPage}&zoom=${zoom}&toolbar=1`}
                    onLoad={() => setViewed(true)}
                    sx={{
                      width: '100%',
                      height: step === 2 ? '36vh' : '46vh',
                      minHeight: 220,
                      border: 0,
                    }}
                  />
                ) : (
                  <Button
                    disabled={busy}
                    onClick={() => void run(() => (selected ? show(selected) : showDefault()))}
                  >
                    Tạo / thử lại PDF xem trước
                  </Button>
                )}
                {pdf && (
                  <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Button disabled={pdfPage <= 1} onClick={() => setPdfPage((p) => p - 1)}>
                      Trang trước
                    </Button>
                    <TextField
                      label="Trang"
                      type="number"
                      value={pdfPage}
                      onChange={(e) => setPdfPage(Math.max(1, Number(e.target.value) || 1))}
                      sx={{ width: 90 }}
                    />
                    <Button onClick={() => setPdfPage((p) => p + 1)}>Trang sau</Button>
                    <Button disabled={zoom <= 50} onClick={() => setZoom((z) => z - 25)}>
                      Thu nhỏ
                    </Button>
                    <Typography sx={{ alignSelf: 'center' }}>{zoom}%</Typography>
                    <Button disabled={zoom >= 200} onClick={() => setZoom((z) => z + 25)}>
                      Phóng to
                    </Button>
                  </Stack>
                )}
                {pdfBlob && (
                  <Button onClick={() => download(pdfBlob, 'mau-hop-dong-xem-truoc.pdf')}>
                    Tải PDF
                  </Button>
                )}
              </>
            )}
            {step === 2 && (
              <>
                <FormControlLabel
                  control={
                    <Checkbox checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
                  }
                  label="Tôi đã kiểm tra nội dung và bố cục hợp đồng."
                />
                <FormControlLabel
                  control={
                    <Checkbox checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
                  }
                  label="Tôi đồng ý và chịu trách nhiệm về các điều khoản của mẫu hợp đồng này."
                />
                {hasWarnings && (
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={warningsAccepted}
                        onChange={(e) => setWarningsAccepted(e.target.checked)}
                      />
                    }
                    label="Tôi đã đọc và chấp nhận các cảnh báo không chặn; hợp đồng thật vẫn phải kiểm tra dữ liệu."
                  />
                )}
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setOpen(false)}>
            Đóng
          </Button>
          {step === 0 && (
            <Button
              variant="contained"
              disabled={busy || !file || (!libraryId && !name.trim())}
              onClick={() =>
                void run(async () => {
                  const result = await api.upload(kind, name.trim(), file!, libraryId);
                  const v = 'versions' in result ? result.versions[0] : result;
                  setLibraryId(v.templateId);
                  await reload();
                  await show(v);
                })
              }
            >
              Tải lên và kiểm tra
            </Button>
          )}
          {selected && hasBlockingIssues(selected) ? (
            <Button
              onClick={() => {
                setLibraryId(selected.templateId);
                setStep(0);
              }}
            >
              Tải phiên bản đã sửa
            </Button>
          ) : (
            step === 1 &&
            !!selected &&
            selected?.status !== 'Confirmed' &&
            selected?.status !== 'Archived' && (
              <Button disabled={!viewed || !hashes || busy} onClick={() => setStep(2)}>
                Tiếp tục xác nhận
              </Button>
            )
          )}
          {step === 2 && (
            <Button
              variant="contained"
              disabled={
                !reviewed ||
                !accepted ||
                !viewed ||
                !hashes ||
                !selected ||
                hasBlockingIssues(selected) ||
                busy ||
                (hasWarnings && !warningsAccepted)
              }
              onClick={() =>
                void run(async () => {
                  await api.confirm(selected!.id, hashes!, warningsAccepted);
                  setOpen(false);
                  setNotice('Đã xác nhận mẫu. Bạn có thể cấu hình mẫu cho cơ sở.');
                  await reload();
                })
              }
            >
              Xác nhận mẫu
            </Button>
          )}
        </DialogActions>
      </Dialog>
      <Dialog open={guideOpen} onClose={() => setGuideOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>
          Hướng dẫn mẫu {standard?.contractType === 'Holding' ? 'giữ chỗ' : 'thuê chính thức'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Typography>{standard?.introduction}</Typography>
            <Alert severity="info">
              Nội dung tĩnh về giá, tiền cọc và thanh toán phải khớp dữ liệu hợp đồng. Mẫu đạt kiểm
              tra chưa có nghĩa mọi hợp đồng cụ thể đều đủ dữ liệu để ký. Mẫu tiền nước theo m³ chỉ
              dùng khi cơ sở tính theo đồng hồ.
            </Alert>
            {standard?.fields.map((field, index) => (
              <Box key={index} component="details">
                <Box component="summary" sx={{ cursor: 'pointer' }}>
                  {field.group} · {field.name} ·{' '}
                  {field.requiredInDocument
                    ? 'Bắt buộc theo tiêu chuẩn'
                    : 'Không bắt buộc xuất hiện'}
                </Box>
                <Typography variant="body2">{field.instruction}</Typography>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', my: 1 }}>
                  {field.example}
                </Typography>
                <Typography variant="body2">Không hỗ trợ: {field.unsupportedExample}.</Typography>
                {field.requiredWhenReferenced && (
                  <Typography variant="body2">
                    Khi mẫu yêu cầu mục này, hợp đồng phải có dữ liệu backend tương ứng.
                  </Typography>
                )}
                {field.displayWhenNonempty && (
                  <Typography variant="body2">
                    Nếu hợp đồng có danh sách này, mẫu phải có vùng hiển thị để không mất thông tin.
                  </Typography>
                )}
              </Box>
            ))}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setGuideOpen(false)}>Đóng hướng dẫn</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={catalog} onClose={() => setCatalog(false)} fullWidth maxWidth="md">
        <DialogTitle>Tải mẫu Word của bạn</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Typography>
              Chọn file DOCX, xem kết quả nhận diện, kiểm tra PDF bằng dữ liệu minh họa rồi xác nhận
              mẫu.
            </Typography>
            <Typography>
              Hệ thống nhận diện nhãn, vùng trống và vai trò bên cho thuê/người thuê. Bạn không cần
              chèn mã trường hoặc liên kết dữ liệu thủ công.
            </Typography>
            <Typography>
              Điều khoản cố định được giữ nguyên. Nếu bố cục chưa được hỗ trợ hoặc thông tin quan
              trọng còn mơ hồ, hệ thống sẽ chỉ rõ giới hạn trước khi cho phép xác nhận.
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCatalog(false)}>Đóng</Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={!!removing}
        onClose={() => {
          if (!busy) setRemoving(undefined);
        }}
        aria-labelledby="delete-template-title"
      >
        <DialogTitle id="delete-template-title">Xóa phiên bản mẫu hợp đồng?</DialogTitle>
        <DialogContent>
          <Typography>
            Xóa “{removing?.name}” — phiên bản {removing?.version.versionNumber} khỏi thư viện? Hợp
            đồng đã tạo và tài liệu lịch sử vẫn được giữ nguyên. Phiên bản đang áp dụng cho cơ sở
            không thể xóa.
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setRemoving(undefined)}>
            Hủy
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.remove(removing!.version.id);
                setRemoving(undefined);
                setNotice('Đã xóa phiên bản mẫu khỏi thư viện.');
                await reload();
              })
            }
          >
            {busy ? 'Đang xóa…' : 'Xóa phiên bản'}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={!!archive} onClose={() => setArchive(undefined)}>
        <DialogTitle>Lưu trữ phiên bản mẫu?</DialogTitle>
        <DialogContent>
          Phiên bản đang áp dụng cho cơ sở không thể lưu trữ. Hợp đồng đã tạo vẫn giữ nguyên tài
          liệu.
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setArchive(undefined)}>Hủy</Button>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.archive(archive!.id);
                setArchive(undefined);
                await reload();
              })
            }
          >
            Lưu trữ
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
