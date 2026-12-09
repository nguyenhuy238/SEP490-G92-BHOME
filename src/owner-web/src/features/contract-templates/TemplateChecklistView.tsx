import { useId, useState } from 'react';
import { Box, Button, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import {
  CheckCircleOutlined,
  ErrorOutlined,
  InfoOutlined,
  WarningAmberOutlined,
} from '@mui/icons-material';
import type { Checklist } from './templateApi';
import {
  distinctMessages,
  messageKey,
  validationResultModel,
  type ResultProblem,
} from './validationResultModel';

export function TemplateChecklistView({ value }: { value: Checklist; compact?: boolean }) {
  const model = validationResultModel(value);
  const information = Array.from(
    new Map(
      [...value.documentIssues, ...value.fields.flatMap((field) => field.issues)]
        .filter((issue) => !issue.blocking && issue.severity === 'Information')
        .map((issue) => [JSON.stringify([issue.name, issue.location, issue.explanation]), issue]),
    ).values(),
  );
  const prefix = useId();
  const [expandedGroup, setExpandedGroup] = useState<string>();
  const [copyNotice, setCopyNotice] = useState('');
  const problemId = (problem: ResultProblem) =>
    `${prefix}-issue-${[...model.errors, ...model.warnings].indexOf(problem)}`;
  async function copy(example: string) {
    try {
      await navigator.clipboard.writeText(example);
      setCopyNotice('Đã sao chép ví dụ.');
    } catch {
      setCopyNotice('Chưa sao chép được. Bạn có thể chọn và sao chép ví dụ bên dưới.');
    }
  }
  function jump(problem: ResultProblem) {
    const target = document.getElementById(problemId(problem));
    target?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    target?.focus({ preventScroll: true });
  }
  const needsRepair = model.errors.length > 0 || value.errorCount > 0 || !value.canPreview;
  function problemList(items: ResultProblem[], warning = false) {
    return [...new Set(items.map((item) => item.group))].map((group) => (
      <Box key={group || 'other'}>
        {group && (
          <Typography variant="subtitle2" sx={{ mb: 0.5, color: 'text.secondary' }}>
            {group}
          </Typography>
        )}
        <Stack component="ul" spacing={0} sx={{ m: 0, p: 0, listStyle: 'none' }}>
          {items
            .filter((item) => item.group === group)
            .map((problem) => (
              <Box
                component="li"
                id={problemId(problem)}
                tabIndex={-1}
                key={problem.key}
                sx={{
                  py: 1.5,
                  borderBottom: '1px solid',
                  borderColor: 'divider',
                  overflowWrap: 'anywhere',
                  '&:focus-visible': {
                    outline: '2px solid',
                    outlineColor: 'primary.main',
                    outlineOffset: 3,
                  },
                }}
              >
                <Typography
                  sx={{ fontWeight: 600, color: warning ? 'warning.dark' : 'error.dark' }}
                >
                  {problem.name} — {problem.category}
                </Typography>
                {problem.location && (
                  <Typography variant="caption" color="text.secondary">
                    {problem.location}
                  </Typography>
                )}
                {problem.reason && (
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    {problem.reason}
                  </Typography>
                )}
                {problem.originalText &&
                  messageKey(problem.originalText) !== messageKey(problem.reason) && (
                    <Typography
                      component="blockquote"
                      variant="body2"
                      sx={{ m: 0, mt: 0.5, color: 'text.secondary' }}
                    >
                      “{problem.originalText}”
                    </Typography>
                  )}
                {problem.instructions[0] && (
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    <Box component="span" sx={{ fontWeight: 600 }}>
                      Cách sửa:{' '}
                    </Box>
                    {problem.instructions[0]}
                  </Typography>
                )}
                {problem.instructions.length > 1 && (
                  <Tooltip title={problem.instructions.slice(1).join('\n')}>
                    <IconButton size="small" aria-label={`Hướng dẫn bổ sung cho ${problem.name}`}>
                      <InfoOutlined fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}
                {problem.example &&
                  !distinctMessages([
                    problem.reason,
                    ...problem.instructions,
                    problem.originalText,
                  ]).some((text) => messageKey(text) === messageKey(problem.example!)) && (
                    <Typography
                      variant="body2"
                      sx={{ mt: 0.5, whiteSpace: 'pre-wrap', userSelect: 'text' }}
                    >
                      {problem.example}
                    </Typography>
                  )}
                {problem.example && (
                  <Button size="small" onClick={() => void copy(problem.example!)}>
                    Sao chép ví dụ
                  </Button>
                )}
              </Box>
            ))}
        </Stack>
      </Box>
    ));
  }
  return (
    <Stack spacing={2} aria-label="Kết quả kiểm tra mẫu hợp đồng">
      <Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          {needsRepair ? <ErrorOutlined color="error" /> : <CheckCircleOutlined color="success" />}
          <Typography sx={{ fontWeight: 600 }}>
            {needsRepair
              ? 'Mẫu hợp đồng cần chỉnh sửa.'
              : value.status === 'Confirmed'
                ? 'Phiên bản đã được xác nhận.'
                : value.status === 'Archived'
                  ? 'Phiên bản đã được lưu trữ.'
                  : 'Mẫu hợp đồng đã vượt qua kiểm tra.'}
          </Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {value.requiredPassed}/{value.requiredTotal} thông tin bắt buộc đã đạt.
          {value.errorCount > 0 && ` ${value.errorCount} lỗi cần sửa.`}
        </Typography>
      </Box>
      {model.errors.length > 0 && (
        <Box component="section" aria-label="Thông tin cần sửa">
          {problemList(model.errors)}
        </Box>
      )}
      {needsRepair && model.errors.length === 0 && (
        <Typography variant="body2">
          BHOME chưa cho phép xem trước mẫu này. Kết quả chưa có đủ chi tiết; hãy tải lại kết quả
          kiểm tra hoặc đối chiếu file Word gốc. Không thể tiếp tục xác nhận ở trạng thái này.
        </Typography>
      )}
      {model.warnings.length > 0 && (
        <Box component="section" aria-label="Cảnh báo">
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', color: 'warning.dark' }}>
            <WarningAmberOutlined fontSize="small" />
            <Typography sx={{ fontWeight: 600 }}>
              Cảnh báo{value.warningCount > 0 ? ` (${value.warningCount})` : ''}
            </Typography>
          </Stack>
          {problemList(model.warnings, true)}
        </Box>
      )}
      {copyNotice && (
        <Typography role="status" variant="body2">
          {copyNotice}
        </Typography>
      )}
      <Box
        component="details"
        onToggle={(event) => {
          if (!event.currentTarget.open) setExpandedGroup(undefined);
        }}
      >
        <Box component="summary" sx={{ cursor: 'pointer', py: 1, color: 'primary.dark' }}>
          Xem chi tiết kiểm tra
        </Box>
        <Stack spacing={0}>
          {information.map((issue, index) => (
            <Box role="note" aria-label={`Thông tin ${issue.name}`} key={index} sx={{ py: 1 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {issue.name}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {issue.explanation}
              </Typography>
            </Box>
          ))}
          {model.groups.map((group, index) => (
            <Box
              key={group.name || 'other'}
              sx={{ borderBottom: '1px solid', borderColor: 'divider' }}
            >
              <Button
                fullWidth
                aria-expanded={expandedGroup === group.name}
                aria-controls={`${prefix}-group-${index}`}
                onClick={() =>
                  setExpandedGroup(expandedGroup === group.name ? undefined : group.name)
                }
                sx={{ justifyContent: 'space-between', py: 1, color: 'text.primary' }}
              >
                {group.name || 'Thông tin khác'}
                <Box component="span" sx={{ color: 'text.secondary', ml: 1 }}>
                  {group.required > 0 ? `${group.passed}/${group.required}` : 'Không bắt buộc'}
                </Box>
              </Button>
              {expandedGroup === group.name && (
                <Stack
                  id={`${prefix}-group-${index}`}
                  component="ul"
                  spacing={0.5}
                  sx={{ m: 0, pl: 2.5, pb: 1 }}
                >
                  {group.fields.map((field) => {
                    const state = model.fieldState(field);
                    const related = [...model.errors, ...model.warnings].filter(
                      (p) => p.fieldId === field.fieldId,
                    );
                    const label =
                      state === 'error'
                        ? 'Cần sửa'
                        : state === 'warning'
                          ? 'Có cảnh báo'
                          : state === 'passed'
                            ? field.state === 'StaticContent'
                              ? 'Nội dung cố định hợp lệ'
                              : 'Đạt yêu cầu'
                            : state === 'exempt'
                              ? 'Được miễn theo tiêu chuẩn'
                              : state === 'optional'
                                ? 'Không bắt buộc'
                                : 'Chưa có kết quả xác định';
                    return (
                      <Box component="li" key={field.fieldId} sx={{ overflowWrap: 'anywhere' }}>
                        <Stack
                          direction="row"
                          spacing={0.5}
                          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                        >
                          {state === 'passed' && (
                            <CheckCircleOutlined sx={{ fontSize: 16, color: 'success.main' }} />
                          )}
                          <Typography
                            variant="body2"
                            color={
                              state === 'error'
                                ? 'error.dark'
                                : state === 'warning'
                                  ? 'warning.dark'
                                  : 'text.secondary'
                            }
                          >
                            {field.name} — {label}
                          </Typography>
                          {related.length === 0 && field.state === 'StaticContent' && (
                            <Tooltip title={field.guidance.instruction}>
                              <IconButton size="small" aria-label={`Thông tin ${field.name}`}>
                                <InfoOutlined fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                          {related.map((problem, i) => (
                            <Button size="small" key={problem.key} onClick={() => jump(problem)}>
                              Đến {problem.blocking ? 'lỗi' : 'cảnh báo'}
                              {related.length > 1 ? ` ${i + 1}` : ''}
                            </Button>
                          ))}
                        </Stack>
                      </Box>
                    );
                  })}
                </Stack>
              )}
            </Box>
          ))}
          {value.fields.some(
            (field) =>
              field.templateValidated &&
              (field.dataRequiredWhenReferenced || field.displayWhenNonempty),
          ) && (
            <Typography variant="caption" color="text.secondary" sx={{ mt: 1 }}>
              Với các mục có yêu cầu dữ liệu hoặc danh sách, hệ thống sẽ đối chiếu dữ liệu và đơn vị
              khi tạo hợp đồng cụ thể. Đạt kiểm tra mẫu chưa có nghĩa hợp đồng đã đủ dữ liệu để ký.
            </Typography>
          )}
        </Stack>
      </Box>
    </Stack>
  );
}
