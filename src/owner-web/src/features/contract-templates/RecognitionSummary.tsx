import { Alert, Box, Stack, Typography } from '@mui/material';
import type { RecognitionItem } from './templateApi';

export function RecognitionSummary({ items }: { items: RecognitionItem[] }) {
  const unique = items.filter(
    (item, index) =>
      items.findIndex(
        (candidate) =>
          candidate.name === item.name &&
          candidate.group === item.group &&
          candidate.state === item.state &&
          candidate.severity === item.severity &&
          candidate.originalText === item.originalText &&
          candidate.resolution === item.resolution &&
          candidate.location === item.location &&
          candidate.explanation === item.explanation &&
          candidate.severity === item.severity &&
          candidate.blocking === item.blocking,
      ) === index,
  );
  const isError = (item: RecognitionItem) => item.blocking || item.severity === 'Error';
  const informational = unique.filter((x) => !isError(x) && x.severity !== 'Warning');
  const groups = [
    { title: 'Thông tin cần kiểm tra', entries: unique.filter(isError) },
    { title: 'Cảnh báo', entries: unique.filter((x) => !isError(x) && x.severity === 'Warning') },
    {
      title: 'Thông tin đã nhận diện',
      entries: informational.filter(
        (x) => x.state === 'Detected' || x.state === 'CompositeCoverage',
      ),
    },
    {
      title: 'Nội dung cố định được giữ nguyên',
      entries: informational.filter((x) => x.state === 'StaticContent'),
    },
    {
      title: 'Thông tin không bắt buộc',
      entries: informational.filter((x) =>
        ['OptionalMissing', 'ConditionalNotApplicable'].includes(x.state),
      ),
    },
    {
      title: 'Thông tin bổ sung',
      entries: informational.filter(
        (x) =>
          x.severity === 'Information' &&
          ![
            'Detected',
            'CompositeCoverage',
            'StaticContent',
            'OptionalMissing',
            'ConditionalNotApplicable',
          ].includes(x.state),
      ),
    },
  ];
  return (
    <Stack spacing={2} aria-label="Kết quả nhận diện mẫu hợp đồng">
      {groups
        .filter((group) => group.entries.length > 0)
        .map((group) => (
          <Box
            component="details"
            open={group.entries.some((x) => isError(x) || x.severity === 'Warning')}
            key={group.title}
          >
            <Box component="summary" sx={{ cursor: 'pointer', mb: 1 }}>
              <Typography component="span" variant="subtitle1" sx={{ fontWeight: 600 }}>
                {group.title} ({group.entries.length})
              </Typography>
            </Box>
            {group.entries.some((x) => isError(x) || x.severity === 'Warning') ? (
              <Alert severity={group.entries.some(isError) ? 'error' : 'warning'}>
                <Stack component="ul" spacing={1} sx={{ m: 0, pl: 2 }}>
                  {group.entries.map((item, index) => (
                    <Box component="li" key={index}>
                      <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                        {item.name} · {isError(item) ? 'Lỗi' : 'Cảnh báo'}
                      </Typography>
                      <Typography variant="body2">
                        {item.location && `${item.location}: `}
                        {item.explanation}
                      </Typography>
                      {item.originalText && (
                        <Typography
                          component="blockquote"
                          variant="body2"
                          sx={{ m: 0, my: 0.5, overflowWrap: 'anywhere' }}
                        >
                          “{item.originalText}”
                        </Typography>
                      )}
                      {item.resolution && (
                        <Typography variant="body2">{item.resolution}</Typography>
                      )}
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
                    {item.severity === 'Information' && (
                      <Typography variant="body2" color="info.main">
                        {item.explanation}
                      </Typography>
                    )}
                  </Box>
                ))}
              </Stack>
            )}
          </Box>
        ))}
    </Stack>
  );
}
