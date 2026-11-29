import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  LinearProgress,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../../../packages/client-core/src/auth';
import { financeError } from '../../../../../packages/client-core/src/finance';
import { useFinanceApi } from '../expenses/useFinanceApi';
import { financeMonthPeriod } from './monthPeriods';
import { managementMoney } from './managementMoney';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ReceiptText,
  Wallet,
  ChartNoAxesCombined,
} from 'lucide-react';
import { Link } from 'react-router';
import { PageHeader } from '../../components/common/PortalUI';
import { FinanceMetricBars } from './FinanceMetricBars';
import { displayContractDate } from '../../../../../packages/client-core/src/contracts';
import { isMockMode } from '../../services/config';

type FinanceTask = {
  label: string;
  description: string;
  to: string;
};

type FinanceWorkArea = {
  id: string;
  title: string;
  description: string;
  primaryAction: FinanceTask;
  tasks: FinanceTask[];
};

const workflow = [
  { label: 'Kiểm tra giá & phí', description: 'Đúng phạm vi và ngày hiệu lực' },
  { label: 'Kiểm tra chỉ số', description: 'Xem số đo Staff đã xác nhận' },
  { label: 'Lập và phát hành', description: 'Rà soát hóa đơn trước khi chốt' },
  { label: 'Đối soát thanh toán', description: 'Giao dịch và số dư còn phải thu' },
] as const;

const workAreas: FinanceWorkArea[] = [
  {
    id: 'billing',
    title: 'Lập hóa đơn',
    description: 'Chuẩn bị dữ liệu và hóa đơn cho từng kỳ thu tiền.',
    primaryAction: {
      label: 'Mở danh sách hóa đơn',
      description: 'Tạo, rà soát và phát hành theo quyền Owner',
      to: '/invoices',
    },
    tasks: [
      {
        label: 'Giá & biểu phí',
        description: 'Kiểm tra chính sách và thời điểm áp dụng',
        to: '/pricing',
      },
      {
        label: 'Chỉ số điện nước',
        description: 'Theo dõi nhiệm vụ và chỉ số đã xác nhận',
        to: '/meters',
      },
      {
        label: 'Lịch lập hóa đơn',
        description: 'Thiết lập, theo dõi lịch và kết quả chạy',
        to: '/billing-automation',
      },
      {
        label: 'Điều chỉnh hóa đơn',
        description: 'Xem và xử lý yêu cầu điều chỉnh',
        to: '/invoice-adjustments',
      },
    ],
  },
  {
    id: 'collections',
    title: 'Thu tiền & công nợ',
    description: 'Từ giao dịch ngân hàng đến số tiền còn phải thu.',
    primaryAction: {
      label: 'Đối soát thanh toán',
      description: 'Xác minh và phân bổ giao dịch đã nhận',
      to: '/payments',
    },
    tasks: [
      {
        label: 'Công nợ',
        description: 'Tìm hóa đơn chưa thanh toán hoặc quá hạn',
        to: '/debts',
      },
      {
        label: 'Yêu cầu hoàn tiền',
        description:
          'Xem đơn khách thuê gửi, duyệt hoặc từ chối và ghi nhận chứng từ chuyển khoản hoàn',
        to: '/tenant-refund-requests',
      },
    ],
  },
  {
    id: 'results',
    title: 'Chi phí & báo cáo',
    description: 'Theo dõi khoản chi, kết quả và giả định kế hoạch.',
    primaryAction: {
      label: 'Xem báo cáo',
      description: 'Đọc kết quả kinh doanh đã tổng hợp',
      to: '/reports',
    },
    tasks: [
      {
        label: 'Chi phí & đầu tư',
        description: 'Ghi nhận và quản lý các khoản chi thực tế',
        to: '/expenses',
      },
      {
        label: 'Thuế & chứng từ',
        description: 'Chủ thể kinh doanh, kỳ nghĩa vụ và hồ sơ Owner ghi nhận',
        to: '/finance/tax-records',
      },
      {
        label: 'Kịch bản What-if',
        description: 'Thử giả định, không thay đổi sổ tài chính thực',
        to: '/what-if',
      },
    ],
  },
];

function FinanceTaskLink({ task }: { task: FinanceTask }) {
  return (
    <Box
      component={Link}
      to={task.to}
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1.5,
        minWidth: 0,
        minHeight: 44,
        px: 1,
        py: 0.75,
        borderTop: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        color: 'text.primary',
        textDecoration: 'none',
        '&:hover': { bgcolor: 'action.hover' },
        '&:focus-visible': {
          outline: '2px solid',
          outlineColor: 'primary.main',
          outlineOffset: -2,
        },
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 700, lineHeight: 1.4 }}>
          {task.label}
        </Typography>
      </Box>
      <ChevronRight size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
    </Box>
  );
}

function FinanceArea({ area, featured = false }: { area: FinanceWorkArea; featured?: boolean }) {
  const AreaIcon =
    area.id === 'billing' ? ReceiptText : area.id === 'collections' ? Wallet : ChartNoAxesCombined;
  return (
    <Paper
      component="section"
      aria-labelledby={'finance-area-' + area.id}
      variant="outlined"
      sx={{
        minWidth: 0,
        borderRadius: 2,
        p: { xs: 1.75, md: 2.25 },
      }}
    >
      <Stack
        direction={{ xs: 'column', sm: featured ? 'row' : 'column' }}
        sx={{
          alignItems: { xs: 'stretch', sm: featured ? 'flex-start' : 'stretch' },
          justifyContent: 'space-between',
          gap: 1.5,
          mb: 1.5,
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Box
            sx={{
              display: 'inline-flex',
              p: 1,
              mb: 1,
              borderRadius: 2,
              bgcolor: 'primary.light',
              color: 'primary.main',
            }}
          >
            <AreaIcon size={22} aria-hidden="true" />
          </Box>
          <Typography
            id={'finance-area-' + area.id}
            component="h2"
            variant="h6"
            sx={{ fontWeight: 750, fontSize: { xs: 18, md: 20 }, lineHeight: 1.35 }}
          >
            {area.title}
          </Typography>
        </Box>
        {featured && (
          <Button
            component={Link}
            to={area.primaryAction.to}
            variant="contained"
            endIcon={<ArrowRight size={17} aria-hidden="true" />}
            sx={{
              flexShrink: 0,
              minHeight: { xs: 44, md: 40 },
              alignSelf: { xs: 'stretch', sm: 'flex-start' },
              textTransform: 'none',
            }}
          >
            {area.primaryAction.label}
          </Button>
        )}
      </Stack>
      <Box component="nav" aria-label={'Các công việc: ' + area.title} sx={{ minWidth: 0 }}>
        {!featured && <FinanceTaskLink task={area.primaryAction} />}
        {area.tasks.map((task) => (
          <FinanceTaskLink task={task} key={task.to} />
        ))}
      </Box>
    </Paper>
  );
}

export default function FinanceHomePage() {
  const [billing, collections, results] = workAreas;
  return (
    <>
      <PageHeader title="Tài chính & Hóa đơn" />
      {!isMockMode && <FinanceSnapshot />}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(3, minmax(0, 1fr))' },
          alignItems: 'stretch',
          gap: 2,
          mb: 2,
        }}
      >
        <FinanceArea area={billing!} />
        <FinanceArea area={collections!} />
        <FinanceArea area={results!} />
      </Box>
      <Accordion
        variant="outlined"
        disableGutters
        slotProps={{ transition: { unmountOnExit: true } }}
      >
        <AccordionSummary expandIcon={<ChevronDown size={18} />}>
          <Typography variant="subtitle2" sx={{ fontWeight: 750 }}>
            Quy trình thu tiền thường gặp
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: {
                xs: 'minmax(0, 1fr)',
                sm: 'repeat(2, minmax(0, 1fr))',
                lg: 'repeat(4, minmax(0, 1fr))',
              },
              gap: { xs: 1.5, lg: 2 },
            }}
          >
            {workflow.map((step, i) => (
              <Stack direction="row" key={step.label} sx={{ gap: 1.25, alignItems: 'flex-start' }}>
                <Box
                  sx={{
                    width: 34,
                    height: 34,
                    display: 'grid',
                    placeItems: 'center',
                    borderRadius: '50%',
                    color: 'primary.main',
                    bgcolor: 'primary.light',
                    fontWeight: 750,
                    flexShrink: 0,
                  }}
                  aria-label={'Giai đoạn ' + (i + 1)}
                >
                  {i + 1}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700, lineHeight: 1.45 }}>
                    {step.label}
                  </Typography>
                </Box>
              </Stack>
            ))}
          </Box>
        </AccordionDetails>
      </Accordion>
    </>
  );
}

function FinanceSnapshot() {
  const api = useFinanceApi();
  const { session } = useAuth();
  const filter = financeMonthPeriod(0);
  const report = useQuery({
    queryKey: ['financial-report', session?.userId, filter],
    queryFn: ({ signal }) => api.report(filter, signal),
  });
  if (report.isPending) return <LinearProgress sx={{ mb: 2 }} />;
  if (report.isError)
    return (
      <Alert
        severity="error"
        sx={{ mb: 2 }}
        action={<Button onClick={() => void report.refetch()}>Thử lại</Button>}
      >
        {financeError(report.error)}
      </Alert>
    );
  const total = report.data.total;
  const management = total.management;
  return (
    <Stack spacing={1.5} sx={{ mb: 2 }}>
      <Stack
        direction="row"
        sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}
      >
        <Box>
          <Typography variant="h6">Tài chính tháng này</Typography>
          <Typography variant="caption" color="text.secondary">
            {displayContractDate(report.data.filter.from)} –{' '}
            {displayContractDate(report.data.filter.to)}
          </Typography>
        </Box>
        <Button component={Link} to="/reports" endIcon={<ArrowRight size={16} />}>
          Báo cáo
        </Button>
      </Stack>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <FinanceMetricBars
          label="Tài chính tháng này (VND)"
          items={[
            {
              label: 'Tiền kinh doanh thực thu',
              amount: management?.actualBusinessCollections,
              tone: 'success',
            },
            {
              label: 'Công nợ hiện tại',
              amount: management?.currentOutstanding,
              tone: 'warning',
            },
            { label: 'Chi phí vận hành', amount: total.operatingExpenses, tone: 'warning' },
            {
              label: 'Lợi nhuận vận hành',
              amount: total.operatingProfit,
              tone: 'success',
            },
          ]}
        />
      </Paper>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="subtitle1" sx={{ mb: 1, fontWeight: 700 }}>
          Cần theo dõi
        </Typography>
        <Box
          sx={{
            display: 'grid',
            gap: 1,
            gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,minmax(0,1fr))' },
          }}
        >
          {[
            {
              label: 'Hóa đơn quá hạn',
              amount: management?.overdueInvoiceOutstanding,
              to: '/debts',
              action: 'Xem công nợ',
            },
            {
              label: 'Chi phí chưa thanh toán',
              amount: management?.operatingUnpaidConfirmed,
              to: '/expenses',
              action: 'Xem khoản chi',
            },
          ].map(({ label, amount, to, action }) => (
            <Box
              key={label}
              sx={{ bgcolor: 'action.hover', p: 1.5, borderRadius: 1.5, minWidth: 0 }}
            >
              <Typography color="text.secondary" variant="body2">
                {label}
              </Typography>
              <Typography
                variant="h6"
                sx={{
                  overflowWrap: 'anywhere',
                  color: amount != null && Number(amount) > 0 ? 'warning.dark' : 'text.primary',
                }}
              >
                {managementMoney(amount)}
              </Typography>
              <Button component={Link} to={to} size="small" endIcon={<ChevronRight size={16} />}>
                {action}
              </Button>
            </Box>
          ))}
        </Box>
        {management?.cashFlowUnavailableReason && (
          <Alert severity="info">Cần đối chiếu thanh toán hoặc hoàn tiền.</Alert>
        )}
      </Paper>
    </Stack>
  );
}
