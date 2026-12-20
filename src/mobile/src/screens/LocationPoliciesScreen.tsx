import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { Box, ui } from '../components/WorkspaceKit';
import { useWorkspaceHeaderRefresh } from '../components/WorkspaceHeaderContext';
import { QueryState } from '../components/WorkspaceQueryState';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';
import { useWorkspaceQuery } from '../features/workspace/useWorkspaceQuery';
import { parseLocationPolicyContent } from '../features/workspace/locationPolicyContent';
import { colors, staffColors } from '../theme/theme';
import { fontStyle } from '../theme/typography';

interface CurrentPolicy {
  id: string;
  title: string;
  content: string;
  effectiveFrom: string;
  recordedAt?: string | null;
  version: number;
}

interface TenantLocationPolicy {
  locationId: string;
  locationName: string;
  roomNumbers: string[];
  policy: CurrentPolicy | null;
}

function PolicyCard({
  locationName,
  roomNumbers,
  policy,
}: Omit<TenantLocationPolicy, 'locationId'>) {
  const date =
    policy?.recordedAt && Number.isFinite(Date.parse(policy.recordedAt))
      ? new Date(policy.recordedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
      : null;
  const sections = React.useMemo(
    () => parseLocationPolicyContent(policy?.content ?? ''),
    [policy?.content],
  );
  return (
    <View style={styles.locationGroup}>
      <Box style={styles.metadata}>
        <Text variant="titleMedium" style={styles.locationName}>
          {locationName}
        </Text>
        {roomNumbers.length > 0 && (
          <Text style={styles.secondary}>Phòng: {roomNumbers.join(', ')}</Text>
        )}
        {policy ? (
          <>
            <Text accessibilityRole="header" selectable style={styles.policyTitle}>
              {policy.title}
            </Text>
            <View style={styles.metadataRow}>
              <View style={styles.versionBadge}>
                <Text style={styles.versionText}>Phiên bản {policy.version}</Text>
              </View>
              <Text style={styles.secondary}>Nội quy hiện hành</Text>
            </View>
            {date && <Text style={styles.secondary}>Cập nhật: {date}</Text>}
          </>
        ) : (
          <Text style={ui.muted}>Cơ sở chưa có nội quy đang hiệu lực.</Text>
        )}
      </Box>
      {sections.map((section, sectionIndex) => (
        <Box key={sectionIndex} style={styles.sectionCard}>
          <View testID="policy-section" style={styles.sectionContent}>
            {section.heading && (
              <View style={styles.sectionHeading}>
                <View style={styles.accent} />
                <Text accessibilityRole="header" selectable style={styles.sectionTitle}>
                  {section.heading}
                </Text>
              </View>
            )}
            {section.blocks.map((block, blockIndex) =>
              block.kind === 'item' ? (
                <View key={blockIndex} testID="policy-clause" style={styles.clause}>
                  <Text selectable style={styles.marker}>
                    {block.marker}
                  </Text>
                  <Text selectable style={[styles.body, styles.clauseText]}>
                    {block.text}
                  </Text>
                </View>
              ) : (
                <Text key={blockIndex} selectable style={styles.body}>
                  {block.text}
                </Text>
              ),
            )}
          </View>
        </Box>
      ))}
    </View>
  );
}

export function LocationPoliciesScreen({ initialLocationId }: { initialLocationId?: string } = {}) {
  const { preview } = useWorkspace();
  if (preview)
    return (
      <Box>
        <Text>Đăng nhập để xem nội quy thực tế của cơ sở.</Text>
      </Box>
    );
  return <LiveLocationPoliciesScreen initialLocationId={initialLocationId} />;
}

function LiveLocationPoliciesScreen({ initialLocationId }: { initialLocationId?: string }) {
  const {
    role,
    staffLocationId,
    staffLocations,
    staffLocationsLoading,
    staffLocationsError,
    reloadStaffLocations,
  } = useWorkspace();
  const staffLocation = staffLocations?.find((l) => l.id === staffLocationId);
  const tenant = useWorkspaceQuery<TenantLocationPolicy[]>(
    role === 'Tenant' ? '/api/v1/tenant/location-policies' : null,
    { notifyError: false },
  );
  const staff = useWorkspaceQuery<CurrentPolicy | null>(
    role === 'Staff' && staffLocation && !staffLocationsLoading && !staffLocationsError
      ? `/api/v1/staff/locations/${encodeURIComponent(staffLocation.id)}/current-operating-policy`
      : null,
    { notifyError: false },
  );

  const query = role === 'Staff' ? staff : tenant;
  const tenantLocations = tenant.data?.filter(
    (location) => !initialLocationId || location.locationId === initialLocationId,
  );
  const needsLocation =
    role === 'Staff' && (staffLocationsLoading || !!staffLocationsError || !staffLocation);
  useWorkspaceHeaderRefresh(
    needsLocation ? reloadStaffLocations : query.reload,
    needsLocation ? staffLocationsLoading : query.loading,
    { title: 'Nội quy & chính sách' },
  );

  if (role === 'Staff' && (staffLocationsLoading || staffLocationsError || !staffLocation))
    return (
      <Box>
        <QueryState
          loading={staffLocationsLoading}
          error={staffLocationsError}
          reload={reloadStaffLocations}
          loadingLabel="Đang tải cơ sở…"
        />
        {!staffLocationsLoading && !staffLocationsError && (
          <Text>Chưa có cơ sở được phân công.</Text>
        )}
      </Box>
    );
  return (
    <>
      <QueryState {...query} loadingLabel="Đang tải nội quy cơ sở…" />
      {!query.loading && !query.error && role === 'Staff' && staffLocation && (
        <PolicyCard locationName={staffLocation.label} roomNumbers={[]} policy={staff.data} />
      )}
      {!query.loading && !query.error && role === 'Tenant' && tenantLocations?.length === 0 && (
        <Box>
          <Text>
            {initialLocationId
              ? 'Cơ sở không còn khả dụng hoặc bạn không còn quyền truy cập.'
              : 'Bạn chưa có cơ sở thuê phù hợp để xem nội quy.'}
          </Text>
        </Box>
      )}
      {role === 'Tenant' &&
        tenantLocations?.map((location) => <PolicyCard key={location.locationId} {...location} />)}
      {role === 'Tenant' && tenantLocations?.some((location) => !!location.policy) && (
        <Text style={styles.notice}>
          Nội quy hiện hành không thay thế điều khoản đã thỏa thuận trong hợp đồng.
        </Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  locationGroup: { gap: 12 },
  metadata: { gap: 6, borderRadius: 16, borderColor: colors.border },
  locationName: { ...fontStyle('medium', 14, 20), color: staffColors.navy },
  policyTitle: { ...fontStyle('bold', 17, 24), color: staffColors.navy },
  metadataRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  versionBadge: {
    backgroundColor: staffColors.blueSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  versionText: { ...fontStyle('semibold', 12, 18), color: staffColors.blue },
  secondary: { ...fontStyle('regular', 13, 20), color: colors.muted },
  sectionCard: { borderRadius: 16, borderColor: colors.border },
  sectionContent: { gap: 12 },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  accent: { width: 4, borderRadius: 2, backgroundColor: staffColors.blue },
  sectionTitle: { ...fontStyle('semibold', 16, 23), color: staffColors.navy, flex: 1, minWidth: 0 },
  body: { ...fontStyle('regular', 15, 24), color: staffColors.navy },
  clause: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  marker: { ...fontStyle('semibold', 15, 24), color: staffColors.blue, minWidth: 22 },
  clauseText: { flex: 1, minWidth: 0 },
  notice: { ...fontStyle('regular', 12, 18), color: colors.muted, paddingHorizontal: 4 },
});
