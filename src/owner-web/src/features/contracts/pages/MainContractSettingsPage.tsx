import { Alert, Box, Stack, Tab, Tabs } from '@mui/material';
import { Navigate, useLocation, useSearchParams } from 'react-router';
import { PageHeader } from '../../../components/common/PortalUI';
import ContractTemplatesPage from '../../contract-templates/ContractTemplatesPage';
import { MainDraftSettingsPanel } from '../components/drafts/MainDraftSettingsPanel';
import HoldingSettingsPage from './HoldingSettingsPage';
import { isMockMode } from '../../../services/config';

const tabs = [
  { value: 'lessor', label: 'Bên cho thuê' },
  { value: 'holding', label: 'Giữ chỗ' },
  { value: 'main', label: 'Thuê chính thức' },
  { value: 'templates', label: 'Mẫu hợp đồng' },
] as const;

type SettingsTab = (typeof tabs)[number]['value'];

export function LegacyContractSettingsRedirect({ tab }: { tab: SettingsTab }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set('tab', tab);
  return (
    <Navigate
      replace
      to={{ pathname: '/contracts/settings', search: params.toString(), hash: location.hash }}
    />
  );
}

export default function MainContractSettingsPage() {
  const [params, setParams] = useSearchParams();
  const tab = tabs.find((item) => item.value === params.get('tab'))?.value ?? 'lessor';
  return (
    <Stack spacing={2.5} sx={{ maxWidth: 1180, mx: 'auto', minWidth: 0 }}>
      <PageHeader
        title="Cấu hình hợp đồng"
        subtitle="Áp dụng cho toàn bộ cơ sở thuộc chuỗi nhà trọ."
      />
      <Tabs
        value={tab}
        variant="scrollable"
        scrollButtons="auto"
        aria-label="Cấu hình hợp đồng"
        sx={{ borderBottom: 1, borderColor: 'divider' }}
        onChange={(_, next: SettingsTab) => {
          setParams((current) => {
            const updated = new URLSearchParams(current);
            updated.set('tab', next);
            return updated;
          });
        }}
      >
        {tabs.map((item) => (
          <Tab
            key={item.value}
            value={item.value}
            label={item.label}
            id={`contract-tab-${item.value}`}
            aria-controls={`contract-panel-${item.value}`}
          />
        ))}
      </Tabs>
      <Box
        role="tabpanel"
        id={`contract-panel-${tab}`}
        aria-labelledby={`contract-tab-${tab}`}
        key={tab}
      >
        {isMockMode ? (
          <Alert severity="info">Cấu hình hợp đồng chỉ hoạt động ở chế độ API.</Alert>
        ) : (
          <>
            {tab === 'lessor' && <MainDraftSettingsPanel section="lessor" />}
            {tab === 'holding' && <HoldingSettingsPage embedded />}
            {tab === 'main' && <MainDraftSettingsPanel section="main" />}
            {tab === 'templates' && <ContractTemplatesPage embedded />}
          </>
        )}
      </Box>
    </Stack>
  );
}
