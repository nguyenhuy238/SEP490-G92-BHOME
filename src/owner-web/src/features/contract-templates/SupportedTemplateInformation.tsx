import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Stack,
  Typography,
  Alert,
} from '@mui/material';
import { useState } from 'react';
import type { Kind, Standard } from './templateApi';
import { templateScopeNote } from './ownerTemplateMessages';

export function SupportedTemplateInformation({
  open,
  kind,
  standard,
  loading,
  error,
  onRetry,
  onClose,
}: {
  open: boolean;
  kind: Kind;
  standard?: Standard;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onClose: () => void;
}) {
  const [notice, setNotice] = useState('');
  const fields = standard?.contractType === kind ? standard.fields : undefined;
  async function copy(example: string) {
    try {
      await navigator.clipboard.writeText(example);
      setNotice('Đã sao chép ví dụ.');
    } catch {
      setNotice('Chưa sao chép được. Hãy chọn ví dụ để sao chép trực tiếp.');
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      aria-labelledby="supported-template-title"
    >
      <DialogTitle id="supported-template-title">Thông tin BHOME hỗ trợ</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography sx={{ fontWeight: 600 }}>
            {kind === 'Main' ? 'Hợp đồng chính thức' : 'Hợp đồng giữ chỗ'}
          </Typography>
          <Typography variant="body2">
            Dùng nhãn rõ ràng và vùng trống trong file Word. Đặt thông tin mỗi bên dưới đúng tiêu đề
            BÊN CHO THUÊ hoặc BÊN THUÊ; mỗi bên có vùng ký riêng. BHOME có thể tự động điền khi hợp
            đồng có dữ liệu phù hợp.
          </Typography>
          {loading && <LinearProgress aria-label="Đang tải thông tin hỗ trợ" />}
          {error && (
            <Alert severity="error" action={<Button onClick={onRetry}>Thử lại</Button>}>
              {error}
            </Alert>
          )}
          {!loading && !error && !fields?.length && (
            <Typography>
              Chưa có danh sách thông tin hỗ trợ. <Button onClick={onRetry}>Tải lại</Button>
            </Typography>
          )}
          {fields &&
            [true, false].map((required) => (
              <Box key={String(required)} component="section">
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  {required ? 'Thông tin bắt buộc' : 'Thông tin có thể bổ sung'}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                  {required
                    ? 'Mẫu cần đáp ứng các mục này trước khi xác nhận. Một số mục có thể dùng nội dung cố định theo hướng dẫn.'
                    : 'Không bắt buộc xuất hiện trong mẫu. Nếu sử dụng, dữ liệu khi tạo hợp đồng vẫn phải đáp ứng điều kiện tương ứng.'}
                </Typography>
                {fields
                  .filter((f) => f.requiredInDocument === required)
                  .map((field, index) => (
                    <Box
                      key={`${field.group}-${field.name}-${index}`}
                      sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {field.name}{' '}
                        <Box component="span" sx={{ fontWeight: 400, color: 'text.secondary' }}>
                          · {field.group}
                        </Box>
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {field.requiredWhenReferenced
                          ? 'Cần dữ liệu hợp đồng khi sử dụng'
                          : field.displayWhenNonempty
                            ? 'Danh sách có dữ liệu cần được hiển thị'
                            : field.group === 'Chữ ký'
                              ? 'Vùng ký riêng, đúng vai trò'
                              : 'Được phép thiếu dữ liệu theo chính sách'}
                      </Typography>
                      <Stack
                        direction="row"
                        spacing={1}
                        useFlexGap
                        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                      >
                        <Typography
                          variant="body2"
                          sx={{ whiteSpace: 'pre-wrap', userSelect: 'text' }}
                        >
                          {field.example}
                        </Typography>
                        {field.example && (
                          <Button
                            size="small"
                            aria-label={`Sao chép ví dụ ${field.name}`}
                            onClick={() => void copy(field.example)}
                          >
                            Sao chép
                          </Button>
                        )}
                      </Stack>
                    </Box>
                  ))}
              </Box>
            ))}
          <Box component="section">
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              Nội dung tự soạn
            </Typography>
            <Typography variant="body2">
              Bạn có thể giữ điều khoản, nội quy và thỏa thuận riêng trong Word theo quy tắc kiểm
              tra hiện tại. Giá, tiền cọc và điều kiện ghi sẵn cần phù hợp với hợp đồng thực tế.
              BHOME không xác nhận tính pháp lý của mọi câu chữ.
            </Typography>
            <Typography variant="body2" sx={{ mt: 1 }}>
              Một số thông tin chưa hỗ trợ tự động điền: người bảo lãnh, thời điểm bàn giao thực tế,
              ngày thanh toán thực tế. Đây là các ví dụ, không phải danh sách đầy đủ.
            </Typography>
          </Box>
          <Typography variant="body2" color="text.secondary">
            {templateScopeNote}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {kind === 'Main'
              ? 'Đơn vị điện, nước trên mẫu cần phù hợp cách tính tại cơ sở; BHOME không tự quy đổi.'
              : 'Hạn giữ chỗ khác thời hạn thuê và ngày thanh toán thực tế; không dùng các thông tin này thay cho nhau.'}
          </Typography>
          {notice && (
            <Typography role="status" variant="body2">
              {notice}
            </Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Đóng hướng dẫn</Button>
      </DialogActions>
    </Dialog>
  );
}
