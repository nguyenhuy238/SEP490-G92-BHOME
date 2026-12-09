import { useState } from 'react';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import type { Checklist, ChecklistField } from './templateApi';

const groupOrder = [
  'Bên cho thuê',
  'Bên thuê',
  'Phòng thuê',
  'Thời gian hợp đồng',
  'Tài chính',
  'Điều khoản',
  'Chữ ký',
  'Thông tin bổ sung',
];
const labels: Record<string, string> = {
  TemplateValidated: 'Đạt kiểm tra mẫu',
  MissingRequired: 'Thiếu thông tin',
  Unrecognized: 'Không nhận diện được',
  StaticContent: 'Nội dung cố định',
  PolicyExempt: 'Được miễn theo tiêu chuẩn',
  OptionalMissing: 'Không bắt buộc',
  Warning: 'Cảnh báo',
};

export function TemplateChecklistView({ value }: { value: Checklist }) {
  const [copyNotice, setCopyNotice] = useState('');
  const severity = (field: ChecklistField) =>
    field.issues.some((i) => i.blocking || i.severity === 'Error')
      ? 'error'
      : field.state === 'Warning' || field.issues.some((i) => i.severity === 'Warning')
        ? 'warning'
        : undefined;
  async function copy(example: string) {
    try {
      await navigator.clipboard.writeText(example);
      setCopyNotice('Đã sao chép ví dụ.');
    } catch {
      setCopyNotice('Chưa sao chép được. Bạn có thể chọn và sao chép dòng ví dụ bên dưới.');
    }
  }
  return (
    <Stack spacing={2} aria-label="Checklist mẫu hợp đồng">
      <Box>
        <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
          {value.fileName} ·{' '}
          {value.contractType === 'Main' ? 'Hợp đồng thuê chính thức' : 'Hợp đồng giữ chỗ'}
        </Typography>
        <Typography>
          {value.requiredPassed}/{value.requiredTotal} thông tin bắt buộc đã đạt ·{' '}
          {value.errorCount} lỗi cần sửa · {value.warningCount} cảnh báo
        </Typography>
        <Typography color={value.canPreview ? 'success.main' : 'error.main'}>
          {value.status === 'Confirmed'
            ? 'Phiên bản đã xác nhận; kết quả đối chiếu không thay đổi file và phiên bản đã lưu.'
            : value.canPreview
              ? 'Đủ điều kiện xem trước; cần kiểm tra PDF trước khi xác nhận.'
              : 'Chưa đủ điều kiện: chỉnh file Word theo hướng dẫn và tải phiên bản mới.'}
        </Typography>
      </Box>
      {copyNotice && (
        <Typography role="status" variant="body2">
          {copyNotice}
        </Typography>
      )}
      {value.documentIssues.map((issue, i) => (
        <Alert
          key={i}
          severity={
            issue.blocking || issue.severity === 'Error'
              ? 'error'
              : issue.severity === 'Information'
                ? 'info'
                : 'warning'
          }
        >
          <Typography sx={{ fontWeight: 600 }}>{issue.name}</Typography>
          <Typography variant="body2">{issue.explanation}</Typography>
          {issue.originalText && (
            <Typography component="blockquote" sx={{ m: 0 }}>
              {issue.originalText}
            </Typography>
          )}
          <Typography variant="body2">{issue.resolution}</Typography>
        </Alert>
      ))}
      {groupOrder.map((group) => {
        const fields = value.fields
          .filter((f) => f.group === group)
          .sort((a, b) => Number(Boolean(severity(b))) - Number(Boolean(severity(a))));
        if (!fields.length) return null;
        return (
          <Box key={group} component="details" open={fields.some((f) => severity(f))}>
            <Box component="summary" sx={{ cursor: 'pointer', py: 0.5 }}>
              <Typography component="span" sx={{ fontWeight: 600 }}>
                {group} · {fields.filter((f) => f.required && f.templateValidated).length}/
                {fields.filter((f) => f.required).length} bắt buộc đã đạt
              </Typography>
            </Box>
            <Stack component="ul" spacing={1.5} sx={{ m: 0, pl: 2.5, pt: 1 }}>
              {fields.map((field) => (
                <Box component="li" key={field.fieldId} sx={{ overflowWrap: 'anywhere' }}>
                  <Typography
                    color={severity(field) ? `${severity(field)}.main` : 'text.primary'}
                    sx={{ fontWeight: severity(field) ? 600 : 400 }}
                  >
                    {field.name} · {labels[field.state] ?? 'Chưa thể kiểm tra tại bước này'}
                  </Typography>
                  {severity(field) && (
                    <>
                      <Typography variant="body2">{field.guidance.reason}</Typography>
                      {field.issues.map((issue, index) => (
                        <Box key={index}>
                          {issue.location && (
                            <Typography variant="body2" color="text.secondary">
                              {issue.location}
                            </Typography>
                          )}
                          {issue.originalText && (
                            <Typography
                              component="blockquote"
                              variant="body2"
                              sx={{ m: 0, my: 0.5 }}
                            >
                              “{issue.originalText}”
                            </Typography>
                          )}
                        </Box>
                      ))}
                      <Typography variant="body2">{field.guidance.instruction}</Typography>
                      {field.guidance.example && (
                        <Box sx={{ mt: 0.5 }}>
                          <Typography
                            variant="body2"
                            sx={{ whiteSpace: 'pre-wrap', userSelect: 'text' }}
                          >
                            {field.guidance.example}
                          </Typography>
                          <Button size="small" onClick={() => void copy(field.guidance.example!)}>
                            Sao chép ví dụ
                          </Button>
                        </Box>
                      )}
                    </>
                  )}
                  {!severity(field) && field.detected && (
                    <Typography variant="body2" color="text.secondary">
                      Dữ liệu và đơn vị sẽ được đối chiếu khi tạo hợp đồng cụ thể.
                    </Typography>
                  )}
                  {field.issues
                    .filter((issue) => !issue.blocking && issue.severity === 'Information')
                    .map((issue, index) => (
                      <Typography key={index} variant="body2" color="info.main">
                        Thông tin: {issue.explanation}
                      </Typography>
                    ))}
                </Box>
              ))}
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
}
