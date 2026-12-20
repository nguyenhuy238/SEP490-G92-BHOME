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
  Menu,
  IconButton,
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

import { MoreVert, DescriptionOutlined } from '@mui/icons-material';
import { RecognitionSummary } from './RecognitionSummary';
import { TemplateChecklistView } from './TemplateChecklistView';
import { TemplateVariableLibrary } from './TemplateVariableLibrary';
import { SupportedTemplateInformation } from './SupportedTemplateInformation';
import { templateOperationMessage, templateScopeNote } from './ownerTemplateMessages';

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
  const [guideLoading, setGuideLoading] = useState(false);
  const [guideError, setGuideError] = useState('');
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
  const [previewOpen, setPreviewOpen] = useState(false);
  const [history, setHistory] = useState<Library>();
  const [menu, setMenu] = useState<{ anchor: HTMLElement; library: Library; version: Version }>();
  const [editingLocation, setEditingLocation] = useState<string>();
  const [completed, setCompleted] = useState(false);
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
      setError(
        infrastructureError(e) ??
          templateOperationMessage(e, 'preview') ??
          getUserFriendlyMessage(e),
      );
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
    setPreviewOpen(false);
  }
  function start(id?: string, title = '') {
    setError('');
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
    const [recognitionResult, checklistResult] = await Promise.allSettled([
      api.recognition(v.id),
      api.checklist(v.id),
    ]);
    if (recognitionResult.status === 'fulfilled') setRecognition(recognitionResult.value);
    if (checklistResult.status === 'rejected') throw checklistResult.reason;
    const checked = checklistResult.value;
    setChecklist(checked);
    if (
      hasBlockingIssues(v) ||
      !checked.canPreview ||
      checked.errorCount > 0 ||
      [...checked.documentIssues, ...checked.fields.flatMap((f) => f.issues)].some(
        (i) => i.blocking,
      )
    )
      return;
    let result: Preview;
    if (v.status === 'Confirmed' || v.status === 'Archived')
      result = { templateHash: v.sha256, previewHash: v.previewHash! };
    else result = await api.preview(v.id);
    const blob = await api.file(`/versions/${v.id}/preview`);
    setChecklist(await api.checklist(v.id));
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
    setPreviewOpen(true);
    const blob = await api.file(`/defaults/${kind}/preview`);
    setPdfBlob(blob);
    setPdf(URL.createObjectURL(blob));
  }
  const confirmed = libraries.flatMap((l) =>
    l.versions.filter((v) => v.status === 'Confirmed').map((v) => ({ ...v, name: l.name })),
  );
  const enabled = kind === 'Main' ? flags?.mainEnabled : flags?.holdingEnabled;
  const blocked =
    !!selected &&
    (hasBlockingIssues(selected) ||
      (!!checklist &&
        (!checklist.canPreview ||
          checklist.errorCount > 0 ||
          [...checklist.documentIssues, ...checklist.fields.flatMap((f) => f.issues)].some(
            (i) => i.blocking,
          ))));
  async function loadGuide() {
    setGuideOpen(true);
    setGuideLoading(true);
    setGuideError('');
    setStandard(undefined);
    try {
      setStandard(await api.standard(kind));
    } catch (e) {
      setGuideError(infrastructureError(e) ?? getUserFriendlyMessage(e));
    } finally {
      setGuideLoading(false);
    }
  }
  return (
    <Stack spacing={2.5} sx={{ maxWidth: 1280, width: '100%', mx: 'auto', minWidth: 0 }}>
      {embedded ? (
        area === 0 && (
          <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button variant="contained" disabled={busy || loading} onClick={() => start()}>
              Thêm mẫu
            </Button>
          </Box>
        )
      ) : (
        <PageHeader
          title="Mẫu hợp đồng"
          subtitle="Quản lý mẫu hợp đồng sử dụng tại các cơ sở của bạn."
          actions={
            area === 0 ? (
              <Button variant="contained" disabled={busy || loading} onClick={() => start()}>
                Thêm mẫu
              </Button>
            ) : undefined
          }
        />
      )}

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
      <Tabs aria-label="Khu vực quản lý mẫu" value={area} onChange={(_, value) => setArea(value)}>
        <Tab label="Thư viện mẫu" />
        <Tab label="Cấu hình theo cơ sở" />
      </Tabs>
      <Tabs
        aria-label="Loại hợp đồng"
        variant="scrollable"
        sx={{
          minHeight: 36,
          '& .MuiTab-root': { minHeight: 36, borderRadius: 1, mr: 1 },
          '& .Mui-selected': { bgcolor: 'action.selected' },
          '& .MuiTabs-indicator': { display: 'none' },
        }}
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
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={2}
              sx={{ alignItems: { sm: 'center' } }}
            >
              <DescriptionOutlined color="action" />
              <Box sx={{ flex: 1 }}>
                <Typography sx={{ fontWeight: 600 }}>
                  Mẫu chuẩn BHOME · {kind === 'Main' ? 'Chính thức' : 'Giữ chỗ'}
                </Typography>
                <Chip size="small" label="Mẫu mặc định" sx={{ mt: 0.5 }} />
              </Box>
              <Button disabled={busy || loading} onClick={() => void run(showDefault)}>
                Xem mẫu
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () =>
                    download(
                      await api.file(
                        kind === 'Main'
                          ? '/defaults/Main/file?original=true'
                          : '/standards/Holding/file',
                      ),
                      kind === 'Main' ? '01_truyen_thong.docx' : 'BHOME-Holding.docx',
                    ),
                  )
                }
              >
                Tải Word
              </Button>
            </Stack>
          </Paper>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="h6">Mẫu của bạn</Typography>
            <Button onClick={() => setCatalog(true)}>Hướng dẫn tải mẫu</Button>
            <TemplateVariableLibrary key={kind} kind={kind} load={api.catalog} />
          </Stack>
          <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
            <Table aria-label="Thư viện mẫu của bạn">
              <TableHead>
                <TableRow>
                  <TableCell>Tên mẫu</TableCell>
                  <TableCell>Trạng thái</TableCell>
                  <TableCell>Cập nhật</TableCell>
                  <TableCell align="right">Thao tác</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {libraries.map((l) => {
                  const v = [...l.versions].sort((a, b) => b.versionNumber - a.versionNumber)[0];
                  if (!v) return null;
                  const applied = l.versions.filter((item) =>
                    Object.values(assignments).some(
                      (assignment) =>
                        !assignment.isDefault && assignment.templateVersionId === item.id,
                    ),
                  );
                  return (
                    <TableRow key={l.id}>
                      <TableCell>
                        <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                          {l.name}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Phiên bản mới nhất: {v.versionNumber}
                        </Typography>
                        {applied.length > 0 && (
                          <Typography variant="body2" color="text.secondary">
                            Đang áp dụng:{' '}
                            {applied.map((item) => `v${item.versionNumber}`).join(', ')}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={status(v)}
                          sx={
                            v.status !== 'Archived' &&
                            v.status !== 'Confirmed' &&
                            !hasBlockingIssues(v)
                              ? { bgcolor: 'primary.light', color: 'primary.dark' }
                              : undefined
                          }
                          color={
                            v.status === 'Archived'
                              ? 'default'
                              : v.status === 'Confirmed'
                                ? 'success'
                                : hasBlockingIssues(v)
                                  ? 'warning'
                                  : 'info'
                          }
                        />
                      </TableCell>
                      <TableCell>{new Date(v.createdAt).toLocaleDateString('vi-VN')}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Button disabled={busy} onClick={() => void run(() => show(v))}>
                          Chi tiết
                        </Button>
                        <IconButton
                          aria-label={`Thao tác mẫu ${l.name}`}
                          disabled={busy}
                          onClick={(e) =>
                            setMenu({ anchor: e.currentTarget, library: l, version: v })
                          }
                        >
                          <MoreVert />
                        </IconButton>
                      </TableCell>
                    </TableRow>
                  );
                })}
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
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table aria-label="Mẫu áp dụng theo cơ sở">
            <TableHead>
              <TableRow>
                <TableCell>Cơ sở</TableCell>
                <TableCell>Mẫu đang áp dụng</TableCell>
                <TableCell>Phiên bản</TableCell>
                <TableCell>Thao tác</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {locations.map((location) => {
                const assignment = assignments[location.id];
                const current = libraries
                  .flatMap((l) => l.versions.map((v) => ({ ...v, name: l.name })))
                  .find((v) => v.id === assignment?.templateVersionId);
                return (
                  <TableRow key={location.id}>
                    <TableCell>{location.name}</TableCell>
                    <TableCell>
                      {!assignment
                        ? 'Chưa tải được cấu hình'
                        : assignment.isDefault
                          ? 'Mẫu chuẩn BHOME'
                          : (current?.name ?? 'Mẫu đã được gán')}
                    </TableCell>
                    <TableCell>{current ? `v${current.versionNumber}` : '—'}</TableCell>
                    <TableCell>
                      <Button
                        disabled={busy || !assignment}
                        onClick={() =>
                          void run(() =>
                            assignment.isDefault
                              ? showDefault()
                              : current
                                ? show(current)
                                : Promise.reject(
                                    new Error(
                                      'Không tìm thấy phiên bản mẫu. Vui lòng tải lại dữ liệu.',
                                    ),
                                  ),
                          )
                        }
                      >
                        Xem mẫu
                      </Button>
                      <Button
                        disabled={busy || !assignment}
                        onClick={() => setEditingLocation(location.id)}
                      >
                        Thay đổi mẫu
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {!loading && !error && !locations.length && (
            <Typography sx={{ p: 3 }}>Chưa có cơ sở đang hoạt động.</Typography>
          )}
        </Paper>
      )}
      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(undefined)}>
        <MenuItem
          onClick={() => {
            const item = menu!;
            setMenu(undefined);
            void run(async () =>
              download(
                await api.file(`/versions/${item.version.id}/original`),
                `${item.library.name}-v${item.version.versionNumber}.docx`,
              ),
            );
          }}
        >
          Tải file Word
        </MenuItem>
        <MenuItem
          onClick={() => {
            start(menu!.library.id, menu!.library.name);
            setMenu(undefined);
          }}
        >
          Thêm phiên bản
        </MenuItem>
        <MenuItem
          onClick={() => {
            setHistory(menu!.library);
            setMenu(undefined);
          }}
        >
          Lịch sử phiên bản
        </MenuItem>
        {menu?.version.status === 'Confirmed' && (
          <MenuItem
            onClick={() => {
              setArchive(menu!.version);
              setMenu(undefined);
            }}
          >
            Lưu trữ
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            setRemoving({ version: menu!.version, name: menu!.library.name });
            setMenu(undefined);
          }}
          sx={{ color: 'error.main' }}
        >
          Xóa
        </MenuItem>
      </Menu>
      <Dialog open={!!history} onClose={() => setHistory(undefined)} maxWidth="sm" fullWidth>
        <DialogTitle>Lịch sử phiên bản · {history?.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            {history?.versions
              .slice()
              .sort((a, b) => b.versionNumber - a.versionNumber)
              .map((v) => (
                <Stack
                  key={v.id}
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                >
                  <Box sx={{ flex: 1 }}>
                    <Typography>
                      Phiên bản {v.versionNumber} · {status(v)}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {new Date(v.createdAt).toLocaleDateString('vi-VN')}
                    </Typography>
                  </Box>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setHistory(undefined);
                      void run(() => show(v));
                    }}
                  >
                    Chi tiết
                  </Button>
                  <IconButton
                    aria-label={`Thao tác phiên bản ${v.versionNumber}`}
                    disabled={busy}
                    onClick={(e) =>
                      setMenu({ anchor: e.currentTarget, library: history!, version: v })
                    }
                  >
                    <MoreVert />
                  </IconButton>
                </Stack>
              ))}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setHistory(undefined)}>Đóng</Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={!!editingLocation && !open}
        onClose={() => {
          if (!busy) setEditingLocation(undefined);
        }}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          Thay đổi mẫu · {locations.find((x) => x.id === editingLocation)?.name}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography>
              Mẫu hiện tại:{' '}
              {assignments[editingLocation ?? '']?.isDefault
                ? 'Mẫu chuẩn BHOME'
                : (confirmed.find(
                    (v) => v.id === assignments[editingLocation ?? '']?.templateVersionId,
                  )?.name ?? 'Mẫu đã được gán')}
              {!assignments[editingLocation ?? '']?.isDefault &&
                ` · v${confirmed.find((v) => v.id === assignments[editingLocation ?? '']?.templateVersionId)?.versionNumber ?? '—'}`}
            </Typography>
            <TextField
              select
              label="Mẫu mới"
              value={choices[editingLocation ?? ''] ?? 'default'}
              disabled={busy}
              onChange={(e) => setChoices((c) => ({ ...c, [editingLocation!]: e.target.value }))}
            >
              <MenuItem value="default">Mẫu mặc định BHOME</MenuItem>
              {confirmed.map((v) => (
                <MenuItem key={v.id} value={v.id}>
                  {v.name} · Phiên bản {v.versionNumber}
                </MenuItem>
              ))}
            </TextField>
            <Button
              disabled={busy}
              onClick={() => {
                const v = confirmed.find((v) => v.id === choices[editingLocation!]);
                void run(() => (v ? show(v) : showDefault()));
              }}
            >
              Xem trước mẫu được chọn
            </Button>
            <Typography variant="body2" color="text.secondary">
              Thay đổi này chỉ áp dụng cho các hợp đồng được tạo sau khi cập nhật. Các hợp đồng đã
              tạo trước đó không bị ảnh hưởng.
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setEditingLocation(undefined)}>
            Hủy
          </Button>
          <Button
            variant="contained"
            disabled={
              busy ||
              !editingLocation ||
              !assignments[editingLocation] ||
              choices[editingLocation] ===
                (assignments[editingLocation].isDefault
                  ? 'default'
                  : assignments[editingLocation].templateVersionId) ||
              (choices[editingLocation] !== 'default' &&
                !confirmed.some((v) => v.id === choices[editingLocation]))
            }
            onClick={() =>
              void run(async () => {
                try {
                  await api.assign(
                    editingLocation!,
                    kind,
                    choices[editingLocation!],
                    assignments[editingLocation!].revision,
                  );
                  await reload();
                  setEditingLocation(undefined);
                  setNotice('Đã cập nhật mẫu hợp đồng cho cơ sở.');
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
        </DialogActions>
      </Dialog>
      <Dialog
        open={open && !previewOpen}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        fullWidth
        maxWidth={step === 1 ? 'md' : 'sm'}
        slotProps={{ paper: { sx: step === 1 ? { maxWidth: 720 } : undefined } }}
      >
        <DialogTitle>
          {selected
            ? `${name} · Phiên bản ${selected.versionNumber}`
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
            {step === 0 && (
              <Typography color="text.secondary">
                Bạn có thể sử dụng mẫu hợp đồng Word của mình hoặc tải mẫu chuẩn BHOME để chỉnh sửa.
              </Typography>
            )}
            {step !== 2 && (
              <Box component={step === 1 ? 'details' : 'div'}>
                {step === 1 && (
                  <Box
                    component="summary"
                    sx={{ cursor: 'pointer', color: 'text.secondary', py: 0.5 }}
                  >
                    Trợ giúp về mẫu Word
                  </Box>
                )}
                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <Button disabled={guideLoading} onClick={() => void loadGuide()}>
                    Thông tin BHOME hỗ trợ
                  </Button>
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
                  <Button disabled={busy} onClick={() => void loadGuide()}>
                    Hướng dẫn định dạng
                  </Button>
                  {selected && step !== 1 && (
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
              </Box>
            )}
            {step === 0 && (
              <>
                <Typography variant="body2" color="text.secondary">
                  {kind === 'Main' ? 'Hợp đồng chính thức' : 'Hợp đồng giữ chỗ'}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {templateScopeNote}
                </Typography>
                <TextField
                  label="Tên mẫu"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  disabled={!!libraryId}
                />
                <Button
                  component="label"
                  variant="outlined"
                  disabled={busy}
                  sx={{ py: 4, borderStyle: 'dashed' }}
                >
                  {file ? 'Thay thế file DOCX' : 'Chọn DOCX · tối đa 5 MB'}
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
                      } else {
                        setError('');
                        setFile(value);
                      }
                      e.target.value = '';
                    }}
                  />
                </Button>
                {file && (
                  <Typography>
                    {file.name} · {(file.size / 1024).toFixed(0)} KB
                    <Button disabled={busy} onClick={() => setFile(undefined)}>
                      Bỏ chọn
                    </Button>
                  </Typography>
                )}
              </>
            )}
            {selected &&
              step === 1 &&
              (checklist ? (
                <TemplateChecklistView key={selected.id} value={checklist} />
              ) : (
                <>
                  <Typography sx={{ fontWeight: 600 }}>
                    {hasBlockingIssues(selected)
                      ? 'Mẫu hợp đồng cần chỉnh sửa.'
                      : busy
                        ? 'Đang tải kết quả kiểm tra mẫu.'
                        : 'Chưa tải được kết quả kiểm tra mẫu.'}
                  </Typography>
                  <RecognitionSummary items={recognition} />
                </>
              ))}
            {step > 0 && !blocked && (
              <Button
                variant={step === 1 ? 'contained' : 'text'}
                disabled={busy || !pdf}
                onClick={() => setPreviewOpen(true)}
              >
                {step === 2 ? 'Xem lại PDF' : 'Xem trước hợp đồng'}
              </Button>
            )}
            {step === 1 && !pdf && !blocked && (
              <Button
                disabled={busy}
                onClick={() => void run(() => (selected ? show(selected) : showDefault()))}
              >
                {selected && !checklist
                  ? 'Tải lại kết quả kiểm tra'
                  : 'Tạo / thử lại PDF xem trước'}
              </Button>
            )}
            {step === 2 && (
              <>
                <Typography>
                  {kind === 'Main' ? 'Hợp đồng chính thức' : 'Hợp đồng giữ chỗ'} ·{' '}
                  {selected && status(selected)}
                </Typography>
                <Typography color="text.secondary">
                  Sau khi xác nhận, bạn có thể áp dụng mẫu này cho cơ sở của mình.
                </Typography>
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
            {step === 0 ? 'Hủy' : 'Đóng'}
          </Button>
          {step === 2 && (
            <Button disabled={busy} onClick={() => setStep(1)}>
              Quay lại
            </Button>
          )}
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
          {selected && step === 1 && (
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
              Tải Word gốc
            </Button>
          )}
          {selected && blocked ? (
            <Button
              variant="contained"
              disabled={busy}
              onClick={() => {
                setLibraryId(selected.templateId);
                setSelected(undefined);
                setFile(undefined);
                resetPreview();
                setStep(0);
              }}
            >
              Tải lên mẫu đã sửa
            </Button>
          ) : (
            step === 1 &&
            !!selected &&
            selected?.status !== 'Confirmed' &&
            selected?.status !== 'Archived' && (
              <Button
                disabled={!viewed || !hashes || busy || !checklist?.canConfirm}
                onClick={() => setStep(2)}
              >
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
                blocked ||
                !checklist?.canConfirm ||
                busy ||
                (hasWarnings && !warningsAccepted)
              }
              onClick={() =>
                void run(async () => {
                  if (hasWarnings) await api.confirm(selected!.id, hashes!, warningsAccepted);
                  else await api.confirm(selected!.id, hashes!);
                  setOpen(false);
                  setCompleted(true);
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
      <Dialog
        open={open && previewOpen}
        onClose={() => {
          if (!busy) {
            setPreviewOpen(false);
            if (!selected) setOpen(false);
          }
        }}
        fullWidth
        maxWidth="xl"
        slotProps={{ paper: { sx: { height: '92dvh', maxHeight: 'calc(100dvh - 32px)', m: 2 } } }}
      >
        <DialogTitle>
          {selected ? `${name} · Phiên bản ${selected.versionNumber}` : 'Mẫu chuẩn BHOME'}
          {selected && <Chip size="small" label={status(selected)} sx={{ ml: 2 }} />}
        </DialogTitle>
        <DialogContent
          sx={{
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            overflow: 'hidden',
            gap: 1,
          }}
        >
          <Typography variant="body2" color="text.secondary">
            Bản xem trước sử dụng dữ liệu minh họa. Nội dung thực tế sẽ được kiểm tra lại khi tạo
            hợp đồng.
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Các giá trị ghi sẵn trong mẫu cần phù hợp với dữ liệu của hợp đồng thực tế.{' '}
            {templateScopeNote}
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          {busy && <LinearProgress />}
          {pdf ? (
            <Box
              component="iframe"
              title="PDF xem trước mẫu hợp đồng"
              src={`${pdf}#view=FitH&toolbar=1`}
              onLoad={() => setViewed(true)}
              sx={{ width: '100%', flex: 1, minHeight: 240, border: 0 }}
            />
          ) : (
            <Button
              disabled={busy}
              onClick={() => void run(() => (selected ? show(selected) : showDefault()))}
            >
              Tạo / thử lại PDF xem trước
            </Button>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            disabled={busy}
            onClick={() => {
              setPreviewOpen(false);
              if (!selected) setOpen(false);
            }}
          >
            Quay lại
          </Button>
          {pdfBlob && (
            <Button onClick={() => download(pdfBlob, `${selected ? name : 'BHOME'}-xem-truoc.pdf`)}>
              Tải PDF
            </Button>
          )}
          {selected &&
            selected.status !== 'Confirmed' &&
            selected.status !== 'Archived' &&
            !blocked &&
            checklist?.canConfirm && (
              <Button
                variant="contained"
                disabled={!viewed || !hashes || busy || !checklist?.canConfirm}
                onClick={() => {
                  setPreviewOpen(false);
                  setStep(2);
                }}
              >
                Tiếp tục xác nhận
              </Button>
            )}
        </DialogActions>
      </Dialog>
      <Dialog open={completed} onClose={() => setCompleted(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Đã xác nhận mẫu hợp đồng</DialogTitle>
        <DialogContent>Bạn có thể áp dụng mẫu này cho cơ sở của mình.</DialogContent>
        <DialogActions>
          <Button onClick={() => setCompleted(false)}>Hoàn tất</Button>
          <Button
            variant="contained"
            onClick={() => {
              setCompleted(false);
              setArea(1);
            }}
          >
            Cấu hình theo cơ sở
          </Button>
        </DialogActions>
      </Dialog>
      <SupportedTemplateInformation
        open={guideOpen}
        kind={kind}
        standard={standard}
        loading={guideLoading}
        error={guideError}
        onRetry={() => void loadGuide()}
        onClose={() => setGuideOpen(false)}
      />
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
            <Typography>{templateScopeNote}</Typography>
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
      <Dialog
        open={!!archive}
        onClose={() => {
          if (!busy) setArchive(undefined);
        }}
      >
        <DialogTitle>Lưu trữ phiên bản mẫu?</DialogTitle>
        <DialogContent>
          <Typography>
            Phiên bản đang áp dụng cho cơ sở không thể lưu trữ. Hợp đồng đã tạo vẫn giữ nguyên tài
            liệu.
          </Typography>
          {error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {error}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setArchive(undefined)}>
            Hủy
          </Button>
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
