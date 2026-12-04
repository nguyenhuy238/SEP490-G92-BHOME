import { Alert, Box, Stack, Typography } from '@mui/material';
import type { RecognitionItem } from './templateApi';

export function RecognitionSummary({ items }: { items: RecognitionItem[] }) {
  const groups = [
    { title: 'Thông tin cần kiểm tra', entries: items.filter((x) => x.blocking) },
    {
      title: 'Thông tin đã nhận diện',
      entries: items.filter((x) => x.state === 'Detected' && !x.blocking),
    },
    {
      title: 'Nội dung cố định được giữ nguyên',
      entries: items.filter((x) => x.state === 'StaticContent'),
    },
    {
      title: 'Thông tin không bắt buộc',
      entries: items.filter((x) =>
        ['OptionalMissing', 'ConditionalNotApplicable'].includes(x.state),
      ),
    },
  ];
  return (
    <Stack spacing={2} aria-label="Kết quả nhận diện mẫu hợp đồng">
      {groups
        .filter((group) => group.entries.length > 0)
        .map((group) => (
          <Box component="details" open={group.entries.some((x) => x.blocking)} key={group.title}>
            <Box component="summary" sx={{ cursor: 'pointer', mb: 1 }}>
              <Typography component="span" variant="subtitle1" sx={{ fontWeight: 600 }}>
                {group.title} ({group.entries.length})
              </Typography>
            </Box>
            {group.entries.some((x) => x.blocking) ? (
              <Alert severity="warning">
                <Stack component="ul" spacing={1} sx={{ m: 0, pl: 2 }}>
                  {group.entries.map((item, index) => (
                    <Box component="li" key={index}>
                      <Typography sx={{ fontWeight: 600 }}>{item.name}</Typography>
                      <Typography variant="body2">
                        {item.location && `${item.location}: `}
                        {item.explanation}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              </Alert>
            ) : (
              <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 2.5 }}>
                {group.entries.map((item, index) => (
                  <Box component="li" key={index}>
                    <Typography variant="body2">
                      {item.name}
                      {item.location ? ` · ${item.location}` : ''}
                    </Typography>
                  </Box>
                ))}
              </Stack>
            )}
          </Box>
        ))}
    </Stack>
  );
}
