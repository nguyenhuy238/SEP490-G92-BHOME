import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { CalendarDays, CircleDollarSign, Plus } from 'lucide-react';
import type { Field, Kind } from './templateApi';

import { tokenPattern, illustrativeValue, readTerms, paintTerms } from './automaticTerms';

export function AutomaticTermsEditor({
  value,
  onChange,
  load,
  kind,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  load: (kind: Kind) => Promise<Field[]>;
  kind: Kind;
  disabled: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const range = useRef<Range | null>(null);
  const [fields, setFields] = useState<Field[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  useEffect(() => {
    let active = true;
    load(kind)
      .then((result) => {
        if (active) {
          setFields(
            result.filter(
              (f) => f.usableInConfiguration === true && f.classification !== 'Internal',
            ),
          );
          setReady(true);
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [load, kind, revision]);
  const paintedFields = useRef<Field[]>([]);
  useLayoutEffect(() => {
    if (root.current && (readTerms(root.current) !== value || paintedFields.current !== fields)) {
      paintTerms(root.current, value, fields);
      paintedFields.current = fields;
    }
  }, [value, fields]);
  function remember() {
    const selection = window.getSelection();
    if (
      selection?.rangeCount &&
      root.current?.contains(selection.anchorNode) &&
      root.current.contains(selection.focusNode)
    )
      range.current = selection.getRangeAt(0).cloneRange();
  }
  function restore() {
    const editor = root.current;
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    const saved = range.current;
    const next =
      saved && editor.contains(saved.startContainer) && editor.contains(saved.endContainer)
        ? saved
        : document.createRange();
    if (next !== saved) {
      next.selectNodeContents(editor);
      next.collapse(false);
    }
    selection?.removeAllRanges();
    selection?.addRange(next);
  }
  function insert(text: string) {
    if (disabled) return;
    restore();
    const selection = window.getSelection();
    if (!selection?.rangeCount || !root.current) return;
    const current = selection.getRangeAt(0);
    current.deleteContents();
    const holder = document.createElement('div');
    paintTerms(holder, text, fields);
    const fragment = document.createDocumentFragment();
    while (holder.firstChild) fragment.append(holder.firstChild);
    const last = fragment.lastChild;
    current.insertNode(fragment);
    if (last) {
      current.setStartAfter(last);
      current.collapse(true);
    }
    selection.removeAllRanges();
    selection.addRange(current);
    remember();
    onChange(readTerms(root.current));
  }
  const unknown =
    ready && [...value.matchAll(tokenPattern)].some((m) => !fields.some((f) => f.key === m[1]));
  const visible = fields.filter(
    (f) =>
      (group === 'all' || (f.group ?? 'Khác') === group) &&
      `${f.meaning} ${f.group ?? ''}`
        .toLocaleLowerCase('vi')
        .includes(query.trim().toLocaleLowerCase('vi')),
  );
  const preview = value.replace(tokenPattern, (original, key: string) => {
    const field = fields.find((f) => f.key === key);
    return field ? illustrativeValue(field) : original;
  });
  return (
    <Stack spacing={1.5}>
      <Typography
        id="holding-terms-label"
        component="label"
        onClick={() => root.current?.focus()}
        sx={{ fontWeight: 600 }}
      >
        Điều khoản giữ chỗ
      </Typography>
      <Box
        ref={root}
        role="textbox"
        aria-labelledby="holding-terms-label"
        aria-multiline="true"
        aria-required="true"
        aria-disabled={disabled}
        contentEditable={!disabled}
        suppressContentEditableWarning
        onInput={() => {
          if (root.current) onChange(readTerms(root.current));
          remember();
        }}
        onKeyDown={(event) => {
          if (!disabled && (event.key === 'Backspace' || event.key === 'Delete')) {
            const selected = window.getSelection();
            if (selected?.rangeCount && selected.isCollapsed && root.current) {
              const current = selected.getRangeAt(0);
              const backwards = event.key === 'Backspace';
              const container = current.startContainer;
              const offset = current.startOffset;
              let adjacent: Node | null = null;
              if (container.nodeType === Node.TEXT_NODE) {
                if (backwards && offset === 0) adjacent = container.previousSibling;
                if (!backwards && offset === (container.textContent?.length ?? 0))
                  adjacent = container.nextSibling;
              } else adjacent = container.childNodes[offset - (backwards ? 1 : 0)] ?? null;
              while (adjacent?.nodeType === Node.TEXT_NODE && !adjacent.textContent)
                adjacent = backwards ? adjacent.previousSibling : adjacent.nextSibling;
              if (adjacent instanceof HTMLElement && adjacent.dataset.token) {
                event.preventDefault();
                adjacent.remove();
                remember();
                onChange(readTerms(root.current));
              }
            }
          }

          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            remember();
            insert('\n');
          }
        }}
        onCopy={(event) => {
          const selection = window.getSelection();
          if (!selection?.rangeCount) return;
          event.preventDefault();
          event.clipboardData.setData(
            'text/plain',
            readTerms(selection.getRangeAt(0).cloneContents()),
          );
        }}
        onCut={(event) => {
          if (disabled) return;
          const selection = window.getSelection();
          if (!selection?.rangeCount || !root.current) return;
          event.preventDefault();
          const selected = selection.getRangeAt(0);
          event.clipboardData.setData('text/plain', readTerms(selected.cloneContents()));
          selected.deleteContents();
          remember();
          onChange(readTerms(root.current));
        }}
        onKeyUp={remember}
        onMouseUp={remember}
        onBlur={remember}
        onPaste={(event) => {
          event.preventDefault();
          remember();
          insert(event.clipboardData.getData('text/plain'));
        }}
        sx={{
          minHeight: 180,
          maxHeight: 430,
          overflowY: 'auto',
          p: 1.5,
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: '10px',
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          lineHeight: 2,
          opacity: disabled ? 0.6 : 1,
          '&:focus-visible': {
            outline: '2px solid',
            outlineColor: 'primary.main',
            outlineOffset: 2,
          },
          '& .terms-information-chip': {
            bgcolor: '#ebf2ff',
            color: '#194cbb',
            borderRadius: '4px',
            px: 0.75,
            py: 0.25,
            boxDecorationBreak: 'clone',
            fontWeight: 500,
          },
        }}
      />
      <Box>
        <Button
          disabled={disabled || !ready}
          startIcon={<Plus size={16} />}
          onMouseDown={(e) => {
            remember();
            e.preventDefault();
          }}
          onClick={() => {
            setQuery('');
            setGroup('all');
            setOpen(true);
          }}
        >
          Chèn thông tin tự động
        </Button>
      </Box>
      {error && (
        <Alert
          severity="warning"
          action={
            <Button
              onClick={() => {
                setError(false);
                setReady(false);
                setRevision((v) => v + 1);
              }}
            >
              Thử lại
            </Button>
          }
        >
          Không tải được thông tin tự động. Nội dung điều khoản vẫn được giữ nguyên.
        </Alert>
      )}
      {unknown && (
        <Alert severity="warning">
          Một số thông tin trong điều khoản không còn được hỗ trợ. Nội dung gốc được giữ nguyên; vui
          lòng chọn lại thông tin phù hợp trước khi lưu.
        </Alert>
      )}
      <Box sx={{ bgcolor: 'background.default', p: 2, borderRadius: '10px' }}>
        <Stack
          direction="row"
          spacing={1}
          useFlexGap
          sx={{ flexWrap: 'wrap', alignItems: 'center', mb: 1 }}
        >
          <Typography component="h3" variant="subtitle2">
            Xem trước điều khoản
          </Typography>
          <Chip size="small" label="Dữ liệu minh họa" />
        </Stack>
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {preview || 'Nội dung xem trước sẽ xuất hiện khi bạn nhập điều khoản.'}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          Ví dụ để kiểm tra cách trình bày. Hợp đồng thực tế sử dụng dữ liệu đã xác nhận.
        </Typography>
      </Box>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        fullWidth
        maxWidth="sm"
        slotProps={{ transition: { onExited: restore } }}
      >
        <DialogTitle>Chèn thông tin tự động</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              Chọn thông tin bạn muốn thêm vào điều khoản. BHome sẽ tự động điền thông tin chính xác
              khi tạo hợp đồng.
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField
                autoFocus
                size="small"
                fullWidth
                label="Tìm thông tin"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <TextField
                select
                size="small"
                label="Nhóm thông tin"
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                sx={{ minWidth: 175 }}
              >
                <MenuItem value="all">Tất cả</MenuItem>
                {[...new Set(fields.map((f) => f.group ?? 'Khác'))].map((g) => (
                  <MenuItem key={g} value={g}>
                    {g}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            {!visible.length && (
              <Typography color="text.secondary">
                Không tìm thấy thông tin. Hãy thử từ khóa hoặc nhóm khác.
              </Typography>
            )}
            {visible.map((field) => (
              <Stack
                key={field.key}
                direction="row"
                spacing={1.5}
                sx={{ alignItems: 'center', py: 0.5 }}
              >
                <Box sx={{ color: 'primary.main', display: 'flex' }}>
                  {field.key.includes('Date') ? (
                    <CalendarDays size={19} />
                  ) : (
                    <CircleDollarSign size={19} />
                  )}
                </Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {field.meaning}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Ví dụ: {illustrativeValue(field)}
                  </Typography>
                </Box>
                <Button
                  disabled={disabled}
                  size="small"
                  startIcon={<Plus size={14} />}
                  aria-label={`Chèn ${field.meaning}`}
                  onClick={() => {
                    insert('{{' + field.key + '}}');
                    setOpen(false);
                  }}
                >
                  Chèn
                </Button>
              </Stack>
            ))}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Đóng</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
