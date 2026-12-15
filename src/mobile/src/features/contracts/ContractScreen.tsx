import { ContractTerms } from './main/ContractTerms';
import { ContractNotice } from './ContractNotice';
import { RentalContractFlow } from './main/RentalContractFlow';
import { isTenantActiveContract, TenantActiveContract } from './main/TenantActiveContract';
import { HoldingContractFlow } from './holding/HoldingContractFlow';
import { conciseMessage, showError } from '../../lib/toast';
import { useFeedbackState } from '../../lib/useFeedbackState';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, router } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Checkbox, Text } from 'react-native-paper';
import { randomUUID } from '../../lib/randomUUID';
import {
  contractClient,
  contractError,
  contractStates,
  displayContractDate,
  formatContractMoney,
  guid,
  mutationKeys,
  text,
  type ContractPage,
  type TerminationReview,
} from '../../../../../packages/client-core/src/contracts';
import { useContractDetail } from '../../../../../packages/client-core/src/useContractDetail';
import { formatInstant } from '../../../../../packages/client-core/src/localization';
import { useSession } from '../../lib/SessionProvider';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { useWorkspaceQuery } from '../workspace/useWorkspaceQuery';
import { Action, Box, Heading, Pill, Row, ui } from '../../components/WorkspaceKit';
import { ChoiceField } from '../../components/WorkflowControls';
import { ContractActionForm } from './ContractActionForm';
import {
  ContractSigningPanel,
  signatureLine,
  useSigningMethods,
} from './signing/ContractSigningPanel';
import { ContractDraftForm } from './holding/ContractDraftForm';
import { MainDraftScreen } from './main/MainDraftScreen';
import { MainDraftStart } from './main/MainDraftStart';
import { CameraCapture } from '../../components/CameraCapture';
import { ContractEvidence } from './ContractEvidence';
import { ContractWorkflowPanel } from './ContractWorkflowPanel';
import { ContractHandoverPanel } from './handover/ContractHandoverPanel';
import { MoveInDraftHandoverPanel } from './handover/MoveInDraftHandoverPanel';
import { OwnerMoveInReview } from './handover/OwnerMoveInReview';
import { ContractLifecyclePanel } from './ContractLifecyclePanel';
import { ContractExpiryPanel } from './ContractExpiryPanel';
import { ContractProgress } from './ContractProgress';
import {
  contractSections,
  contractActionSection,
  groupContracts,
  ownerMoveOutAction,
  type ContractSection,
} from './contractSections';
import { StaffContractsList } from './StaffContractsList';
import { defaultStaffContractListView, isMainOnboardingDraft } from './staffContractList';
import { useWorkspaceHeaderRefresh } from '../../components/WorkspaceHeaderContext';
import { mobileContractActions } from './contractSections';
import { OwnerMainContractFlow } from '../owner/OwnerMainContractFlow';
import { OwnerWebNotice } from '../../components/OwnerWebNotice';
import { ContractLoading } from './ContractLoading';
import {
  useTenantCurrentRental,
  useTenantRentalRefresh,
} from '../tenant/room/TenantCurrentRentalContext';

export function ContractScreen({
  prepare = false,
  tenantHandoverOnly = false,
}: {
  prepare?: boolean;
  tenantHandoverOnly?: boolean;
}) {
  const { api: transport, session } = useSession();
  const { role, go } = useWorkspace();
  const verifiedRental = useTenantCurrentRental();
  const [staffListView, setStaffListView] = useState({ ...defaultStaffContractListView });
  const params = useLocalSearchParams<{
    contractId?: string;
    section?: string;
    mainDraftId?: string;
    roomId?: string;
    representativeResidentId?: string;
    residentIds?: string;
    kind?: string;
    origin?: string;
    locationId?: string;
  }>();
  const [mainDraftId, setMainDraftId] = useState('');
  const [createHolding, setCreateHolding] = useState(params.kind === 'Holding');
  const [selected, setSelected] = useState(''),
    [create, setCreate] = useState(prepare);
  const [page, setPage] = useState(1),
    [filter, setFilter] = useState(''),
    [revision, setRevision] = useState(0);
  const [locationId, setLocationId] = useState(role === 'Owner' ? (params.locationId ?? '') : '');
  const locations = useWorkspaceQuery<{ id: string; label: string }[]>(
    role === 'Owner' && session?.roles.includes('Owner') ? '/api/v1/capture/locations' : null,
  );
  const [listing, setListing] = useState<{
    data: ContractPage | null;
    error: string;
    loading: boolean;
  }>({ data: null, error: '', loading: true });
  const client = useMemo(
    () =>
      transport ? contractClient((path, init, type) => transport.request(path, init, type)) : null,
    [transport],
  );
  useEffect(() => {
    if (!client || role === 'Staff' || tenantHandoverOnly) return;
    const controller = new AbortController();
    async function load() {
      setListing({ data: null, error: '', loading: true });
      try {
        const data = await client!.list(
          page,
          filter,
          role === 'Owner' ? locationId : '',
          controller.signal,
        );
        if (!controller.signal.aborted) setListing({ data, error: '', loading: false });
      } catch (e) {
        if (!controller.signal.aborted) {
          const message = conciseMessage(contractError(e));
          setListing({ data: null, error: message, loading: false });
          showError(message);
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [client, page, filter, revision, role, tenantHandoverOnly, locationId]);
  let deepId = '';
  if (params.contractId) {
    try {
      deepId = guid(params.contractId);
    } catch {
      /* Do not send untrusted route text to an API path. */
    }
  }
  const id = deepId || (role === 'Owner' ? '' : selected);
  const handoverOnly =
    role === 'Staff' &&
    !!deepId &&
    (params.origin === 'staff-handovers' || params.section === 'handover');
  const draftReference = params.mainDraftId || (role !== 'Owner' && !deepId ? mainDraftId : '');
  let invalidOwnerRoute = role === 'Owner' && !!params.contractId && !deepId;
  if (role === 'Owner' && params.mainDraftId) {
    try {
      const draft = guid(params.mainDraftId);
      if (deepId && draft !== deepId) invalidOwnerRoute = true;
    } catch {
      invalidOwnerRoute = true;
    }
  }
  function openContract(contract: { id: string; kind: string; onboardingDraft?: boolean }) {
    if (role === 'Owner') {
      setCreate(false);
      setMainDraftId('');
      setSelected('');
      router.setParams({
        contractId: contract.id,
        mainDraftId: '',
        roomId: '',
      });
    } else if (isMainOnboardingDraft(contract)) {
      setSelected('');
      setMainDraftId(contract.id);
      router.setParams({ contractId: '', mainDraftId: contract.id, roomId: '', kind: '' });
    } else {
      setMainDraftId('');
      setSelected(contract.id);
      router.setParams({ contractId: contract.id, mainDraftId: '', roomId: '', kind: '' });
    }
  }
  const previousContracts = useRef<string[]>([]);
  const returnToList = useCallback(() => {
    if (role === 'Staff' && params.origin === 'staff-handovers') {
      go('staff-handovers', { tab: 'MoveIn' });
      return;
    }
    previousContracts.current = [];
    setSelected('');
    setMainDraftId('');
    router.setParams({ contractId: '', mainDraftId: '' });
    setRevision((v) => v + 1);
  }, [go, params.origin, role]);
  const backFromContract = useCallback(() => {
    const previous = previousContracts.current.pop();
    if (previous) {
      router.setParams({ contractId: previous, mainDraftId: '', roomId: '' });
      return setSelected(previous === deepId ? '' : previous);
    }
    if (role === 'Staff' && params.origin === 'staff-handovers') return returnToList();
    if (deepId && !selected && router.canGoBack()) return router.back();
    returnToList();
  }, [deepId, selected, returnToList, role, params.origin]);
  function released(next: string) {
    setCreateHolding(false);
    setCreate(false);
    setMainDraftId('');
    setSelected(next);
    setRevision((v) => v + 1);
    router.setParams({ mainDraftId: '', roomId: '', contractId: next, kind: '' });
  }
  if (!client || !session || !role) return <Text>Cần đăng nhập để xem hợp đồng.</Text>;
  if (tenantHandoverOnly) {
    if (role !== 'Tenant' || !verifiedRental) return <Text>Chưa có hợp đồng thuê hiện tại.</Text>;
    const back = () => (router.canGoBack() ? router.back() : go('tenant-home'));
    return (
      <LiveContractDetail
        key={`tenant-handovers:${verifiedRental.id}`}
        api={client}
        id={verifiedRental.id}
        role={role}
        actorId={session.userId}
        tenantHandoverOnly
        initialSection="handover"
        onNext={() => undefined}
        onBack={back}
        onList={back}
      />
    );
  }
  if (invalidOwnerRoute)
    return <Text>Tham chiếu hợp đồng không hợp lệ. Hãy mở lại từ danh sách hợp đồng.</Text>;
  if (
    role === 'Owner' &&
    (prepare || params.kind === 'Holding' || params.roomId || params.mainDraftId)
  )
    return <OwnerWebNotice task="Soạn và chuẩn bị hồ sơ hợp đồng" />;
  if (createHolding && !deepId && !draftReference && ['Owner', 'Staff'].includes(role))
    return (
      <ContractDraftForm
        api={client}
        initialRoomId={params.roomId}
        onCancel={() => {
          if (role === 'Staff') return go('staff-home');
          setCreateHolding(false);
          setCreate(false);
          router.setParams({ kind: '' });
        }}
        onCreated={(next) => {
          setCreateHolding(false);
          released(next);
        }}
      />
    );
  if (
    (draftReference || ((create || role === 'Owner') && params.roomId)) &&
    ['Owner', 'Staff'].includes(role)
  ) {
    let references: {
      initialId?: string;
      roomId: string;
      representativeResidentId: string;
      residentIds: string[];
    } | null = null;
    try {
      const existing = draftReference;
      const residents: unknown = JSON.parse(params.residentIds ?? '[]');
      if (!Array.isArray(residents)) throw new Error('invalid');
      references = {
        initialId: existing ? guid(existing) : undefined,
        roomId: params.roomId ? guid(params.roomId) : '',
        representativeResidentId: params.representativeResidentId
          ? guid(params.representativeResidentId)
          : '',
        residentIds: residents.map((value) => guid(String(value))),
      };
      if (
        role === 'Owner' &&
        !existing &&
        (!references.roomId ||
          !references.representativeResidentId ||
          !references.residentIds.includes(references.representativeResidentId) ||
          new Set(references.residentIds).size !== references.residentIds.length)
      )
        throw new Error('invalid');
    } catch {
      /* Invalid route references do not reach the API. */
    }
    if (!references)
      return (
        <Text>Tham chiếu hồ sơ không hợp lệ. Hãy mở lại từ tiếp nhận hoặc danh sách hợp đồng.</Text>
      );
    return (
      <MainDraftScreen
        {...references}
        onReleased={released}
        onCancel={() => {
          if (role === 'Staff') return go('staff-home');
          setCreate(false);
          setMainDraftId('');
          router.setParams({
            mainDraftId: '',
            roomId: '',
            ...(role === 'Owner' ? { contractId: '' } : {}),
          });
        }}
        onList={() => {
          setCreate(false);
          setMainDraftId('');
          setRevision((v) => v + 1);
          router.setParams({
            mainDraftId: '',
            roomId: '',
            ...(role === 'Owner' ? { contractId: '' } : {}),
          });
        }}
      />
    );
  }
  if (
    create &&
    !deepId &&
    ['Staff', 'Owner'].includes(role) &&
    (role !== 'Owner' || (!mainDraftId && !deepId) || mainDraftId === deepId)
  )
    return (
      <MainDraftStart
        owner={role === 'Owner'}
        onSaved={role === 'Owner' ? setMainDraftId : undefined}
        onReleased={released}
        api={client}
        onCancel={() => {
          if (role === 'Staff') return go('staff-home');
          setCreate(false);
          if (role === 'Owner') {
            setMainDraftId('');
            router.setParams({ contractId: '', mainDraftId: '', roomId: '' });
          }
        }}
        onList={() => {
          setCreate(false);
          setRevision((v) => v + 1);
          router.setParams({
            mainDraftId: '',
            roomId: '',
            ...(role === 'Owner' ? { contractId: '' } : {}),
          });
        }}
      />
    );
  if (id)
    return (
      <LiveContractDetail
        key={handoverOnly ? `handover:${id}` : id}
        api={client}
        id={id}
        role={role}
        actorId={session.userId}
        handoverOnly={handoverOnly}
        initialSection={
          handoverOnly
            ? 'handover'
            : ['Tenant', 'Owner', 'Staff'].includes(role) &&
                contractSections.some((item) => item.id === params.section)
              ? (params.section as ContractSection)
              : 'overview'
        }
        onNext={(next) => {
          if (next && next !== id) previousContracts.current.push(id);
          setSelected(next);
          if (role === 'Owner') {
            setCreate(false);
            setMainDraftId('');
            router.setParams({ contractId: next, mainDraftId: '', roomId: '' });
          }
        }}
        onBack={backFromContract}
        onList={returnToList}
        onComplete={role === 'Staff' ? () => go('staff-home') : undefined}
      />
    );
  if (role === 'Staff')
    return (
      <StaffContractsList
        api={client}
        viewState={staffListView}
        onViewStateChange={setStaffListView}
        onOpen={(contract) => setSelected(contract.id)}
        onInspection={() => go('staff-handovers')}
      />
    );
  return (
    <>
      <Heading
        title="Hợp đồng & Vòng đời"
        detail="Theo dõi hợp đồng trong phạm vi tài khoản của bạn."
      />
      {['Owner', 'Tenant'].includes(role) && !locationId && (
        <ContractExpiryPanel
          api={client}
          onOpen={(contractId) => {
            if (role === 'Owner')
              router.setParams({ contractId, section: 'lifecycle', mainDraftId: '', roomId: '' });
            else setSelected(contractId);
          }}
        />
      )}
      {role === 'Owner' && (
        <>
          <ChoiceField
            label="Cơ sở"
            value={locationId}
            options={[
              { id: '', label: 'Tất cả cơ sở' },
              ...(Array.isArray(locations.data) ? locations.data : []),
            ]}
            onChange={(value) => {
              setLocationId(value);
              setPage(1);
            }}
          />
          {!!locations.error && (
            <Action secondary onPress={locations.reload}>
              Tải lại danh sách cơ sở
            </Action>
          )}
        </>
      )}
      <ChoiceField
        label="Trạng thái hợp đồng"
        value={filter}
        options={[
          { id: '', label: 'Tất cả trạng thái' },
          ...contractStates.map((s) => ({ id: s, label: text(s) })),
        ]}
        onChange={(v) => {
          setFilter(v);
          setPage(1);
        }}
      />
      <Row>
        <Button disabled={listing.loading} onPress={() => setRevision((v) => v + 1)}>
          Tải lại
        </Button>
      </Row>
      {listing.loading && <ActivityIndicator accessibilityLabel="Đang tải hợp đồng" />}
      {!!listing.error && <ContractNotice message={listing.error} />}
      {!listing.loading && !listing.error && !listing.data?.items.length && (
        <Box>
          <Text>Chưa có hợp đồng phù hợp trong phạm vi tài khoản.</Text>
        </Box>
      )}
      {groupContracts(listing.data?.items ?? []).map((group) => (
        <View key={group.id} style={{ gap: 12 }}>
          <Heading title={group.title} detail={`${group.items.length} hợp đồng trên trang`} />
          {group.items.map((c) => (
            <Box key={c.id}>
              <Heading title={`Phòng ${c.roomNumber}`} detail={c.locationName} />
              <Pill>{text(c.status)}</Pill>
              <Text>
                {text(c.kind)} · {displayContractDate(c.startDate)} –{' '}
                {displayContractDate(c.endDate)}
              </Text>
              <Text style={ui.money}>{formatContractMoney(c.monthlyRent)} / tháng</Text>
              <Action onPress={() => openContract(c)}>Xem hợp đồng</Action>
            </Box>
          ))}
        </View>
      ))}
      {!!listing.data && (
        <Row spread>
          <Button disabled={listing.loading || page <= 1} onPress={() => setPage((v) => v - 1)}>
            Trước
          </Button>
          <Text>
            Trang {page} · {listing.data.totalCount} hợp đồng
          </Text>
          <Button
            disabled={listing.loading || page * 20 >= listing.data.totalCount}
            onPress={() => setPage((v) => v + 1)}
          >
            Sau
          </Button>
        </Row>
      )}
    </>
  );
}

function LiveContractDetail({
  api,
  id,
  role,
  actorId,
  onNext,
  onList,
  onBack,
  handoverOnly = false,
  tenantHandoverOnly = false,
  onComplete,
  initialSection = 'overview',
}: {
  api: ReturnType<typeof contractClient>;
  id: string;
  role: string;
  actorId: string;
  onNext: (id: string) => void;
  onList: () => void;
  onBack: () => void;
  handoverOnly?: boolean;
  tenantHandoverOnly?: boolean;
  onComplete?: () => void;
  initialSection?: ContractSection;
}) {
  const [section, setSection] = useState<ContractSection>(initialSection);
  // Move-in inspection does not depend on a move-out request. A contract
  // without one correctly returns 404, so do not fetch it for this section.
  const tenantOverview =
    role === 'Tenant' && !tenantHandoverOnly && ['overview', 'signing'].includes(section);
  const detail = useContractDetail(api, id, role, 5000, section !== 'handover', tenantOverview);
  const currentContract = detail.data?.contract;
  const refreshRental = useTenantRentalRefresh();
  useEffect(() => {
    // Only a server-confirmed termination can prompt the root access gate to
    // recheck all active contracts. A paid invoice alone cannot revoke access.
    if (role === 'Tenant' && currentContract?.status === 'Terminated') refreshRental?.();
  }, [role, currentContract?.status, refreshRental]);
  const simpleTenantDetail = tenantOverview && isTenantActiveContract(currentContract, role);
  const [handoverRevision, setHandoverRevision] = useState(0);
  const reload = detail.reload;
  const refreshDetail = useCallback(() => {
    reload();
    setHandoverRevision((value) => value + 1);
  }, [reload]);
  const staffDraft =
    role === 'Staff' && !!currentContract && isMainOnboardingDraft(currentContract);
  const completedFlow =
    currentContract?.status === 'Active' &&
    ['Main', 'Holding'].includes(currentContract.kind) &&
    ['overview', 'signing'].includes(section);
  useWorkspaceHeaderRefresh(refreshDetail, detail.loading, {
    onBack: (staffDraft || completedFlow) && onComplete ? onComplete : onBack,
    title: tenantHandoverOnly
      ? 'Bàn giao / Chấm dứt hợp đồng'
      : handoverOnly
        ? 'Bàn giao phòng'
        : simpleTenantDetail
          ? 'Hợp đồng của tôi'
          : detail.data?.contract.kind === 'Holding'
            ? 'Hợp đồng giữ chỗ'
            : 'Hợp đồng',
  });
  // Staff can prepare contracts but the signing-methods endpoint is scoped to
  // Owner/Tenant. Do not call it from Staff's handover or contract screens.
  const signingMethods = useSigningMethods(
    api,
    role === 'Owner' || (role === 'Tenant' && !!currentContract && !simpleTenantDetail),
  );
  const [selectedAction, setSelectedAction] = useState('');
  const [returnSubmitted, setReturnSubmitted] = useState<string | null>(null);
  const [decisionSubmitted, setDecisionSubmitted] = useState<number | null>(null);
  const review = useWorkspaceQuery<TerminationReview>(
    role === 'Owner' &&
      section === 'lifecycle' &&
      detail.data?.moveOut &&
      ['Requested', 'Rejected'].includes(detail.data.moveOut.status)
      ? '/api/v1/contracts/' + id + '/move-out/review'
      : null,
  );
  const [terminationRequested, setTerminationRequested] = useState(false);
  const [paidMoveOut, setPaidMoveOut] = useState<string | null>(null);
  const onMoveOutPaymentStatus = useCallback(
    (paid: boolean) => setPaidMoveOut(paid ? id : null),
    [id],
  );
  const [keys] = useState(() => mutationKeys(randomUUID));
  const [evidence, setEvidence] = useState<string[]>([]);
  const [evidenceText, setEvidenceText] = useState(''),
    [uploading, setUploading] = useState(false),
    [uploadChecked, setUploadChecked] = useState(false);
  const uploadLock = useRef(false);
  const [notice, setNotice] = useFeedbackState('success');
  if (detail.loading)
    return (
      <ContractLoading
        label={handoverOnly ? 'Đang tải nhiệm vụ bàn giao…' : 'Đang tải chi tiết hợp đồng…'}
      />
    );
  if (detail.error)
    return (
      <Box>
        <ContractNotice message={detail.error} />
        <Action onPress={detail.reload}>
          {handoverOnly ? 'Tải lại nhiệm vụ' : 'Tải lại hợp đồng'}
        </Action>
      </Box>
    );
  if (!detail.data) return null;
  const { contract: c, moveOut: m, readiness: r, history } = detail.data;
  if (simpleTenantDetail)
    return (
      <>
        {!!detail.refreshError && <ContractNotice message={conciseMessage(detail.refreshError)} />}
        <TenantActiveContract api={api} contract={c} refreshRevision={handoverRevision} />
      </>
    );
  // Task entry points render only the inspection workspace, never the
  // contract navigation or unrelated contract actions.
  if (handoverOnly) {
    if (
      c.kind !== 'Main' ||
      ![
        'Draft',
        'PendingSigning',
        'PendingActivation',
        'Active',
        'Terminated',
        'Superseded',
      ].includes(c.status)
    )
      return (
        <Box>
          <ContractNotice message="Hợp đồng này không có nhiệm vụ bàn giao hợp lệ." />
        </Box>
      );
    return (
      <>
        {!!detail.refreshError && <ContractNotice message={conciseMessage(detail.refreshError)} />}
        <MoveInDraftHandoverPanel
          api={api}
          contract={c}
          role={role}
          onBack={onBack}
          onUpdated={detail.reload}
          legacyFallback={
            ['Active', 'Terminated', 'Superseded'].includes(c.status) ? (
              <ContractHandoverPanel api={api} contract={c} role={role} />
            ) : undefined
          }
        />
      </>
    );
  }
  const personalOnly =
    !!m &&
    ['personal_termination_scheduled', 'personal_termination_completed'].includes(m.pendingReason);
  const tenantAwaitingMoveOutApproval =
    role === 'Tenant' &&
    !!m &&
    (['Requested', 'AwaitingConsent', 'Rejected'].includes(m.status) ||
      personalOnly ||
      !!m.isForced);
  if (isMainOnboardingDraft(c) && ['Owner', 'Staff'].includes(role))
    return (
      <MainDraftScreen
        reviewOnly={role === 'Owner'}
        persistRoute
        initialId={c.id}
        onReleased={(next) => {
          router.setParams({ mainDraftId: '', roomId: '', contractId: next });
          onNext(next);
          detail.reload();
        }}
        roomId={c.roomId}
        representativeResidentId={c.representativeResidentId}
        residentIds={c.residentIds}
        onCancel={() => {
          if (staffDraft && onComplete) return onComplete();
          router.setParams({ contractId: '', mainDraftId: '' });
          onNext('');
        }}
        onList={() => {
          router.setParams({ contractId: '', mainDraftId: '' });
          onNext('');
        }}
      />
    );
  const rental =
    role !== 'Owner' &&
    c.kind === 'Main' &&
    ['Draft', 'PendingSigning', 'PendingActivation', 'Active'].includes(c.status);
  const holding =
    c.kind === 'Holding' &&
    ['Owner', 'Staff'].includes(role) &&
    ['Draft', 'PendingSigning', 'PendingActivation', 'Active'].includes(c.status);
  const hideSectionTabs =
    rental &&
    role === 'Staff' &&
    c.initialPaymentRequired &&
    ['overview', 'signing'].includes(section);
  const availableEvidence = [...new Set([...(m?.evidenceIds ?? []), ...evidence])];
  const returnIdentity = m ? m.id + ':' + m.version : 'new';
  const returnAction =
    !detail.refreshError && returnSubmitted !== returnIdentity
      ? ownerMoveOutAction(c, m, role)
      : undefined;
  const actions = mobileContractActions(c, m, role, actorId, signingMethods?.methods).filter(
    (item) =>
      (item.operation !== 'forced-move-out' ||
        (!detail.refreshError && returnSubmitted !== returnIdentity)) &&
      (!['move-out/approve', 'move-out/reject'].includes(item.operation) ||
        (decisionSubmitted !== review.data?.version &&
          !detail.refreshError &&
          !review.fetching &&
          !review.error &&
          review.data?.status === 'Requested' &&
          review.data.version === m?.version)) &&
      (!holding ||
        ![
          'holding-approval',
          'holding-activation',
          'deposit-verifications',
          'signing',
          'signing/sync',
          'signing/recover',
        ].includes(item.operation)) &&
      (c.kind !== 'Holding' ||
        item.operation !== 'deposit-verifications' ||
        (!!c.approvedAt && !!r && !r.blockers.includes('verified_signature_evidence_required'))),
  );
  const action =
    selectedAction === returnAction?.operation
      ? returnAction
      : actions.find((a) => a.operation === selectedAction);
  const terminationAction = actions.find((a) => a.operation === 'termination-requests');
  const sectionActions = actions.filter(
    (a) =>
      a !== terminationAction &&
      contractActionSection(a.operation) === section &&
      (!tenantHandoverOnly || !['renewals', 'renewal-cancellation'].includes(a.operation)),
  );
  const ownerMain =
    role === 'Owner' &&
    c.kind === 'Main' &&
    !c.onboardingDraft &&
    ['Draft', 'PendingSigning', 'PendingActivation', 'Active'].includes(c.status) &&
    ['overview', 'signing'].includes(section);
  return (
    <>
      {!tenantHandoverOnly && !rental && !holding && !ownerMain && (
        <Heading
          title={`Phòng ${c.roomNumber || c.roomId}`}
          detail={`${text(c.kind)} · ${c.locationName ?? ''}`}
        />
      )}
      {!rental && c.isDevelopmentDemo && (
        <Text style={ui.red}>HỢP ĐỒNG DEMO · Dữ liệu minh họa, không dùng làm hợp đồng thật.</Text>
      )}
      {!tenantHandoverOnly &&
        !holding &&
        !(role === 'Staff' && rental) &&
        !(role === 'Staff' && c.status === 'Converted') && (
          <Pill tone={c.status === 'Active' ? 'green' : 'amber'}>{text(c.status)}</Pill>
        )}
      {!!detail.refreshError && (
        <ContractNotice
          message={`Chưa cập nhật được trạng thái mới. Nội dung trước đó vẫn được giữ lại. ${conciseMessage(detail.refreshError)}`}
        />
      )}
      {tenantHandoverOnly ? (
        <View style={holdingTabs.styles.container}>
          {(
            [
              ['handover', 'Bàn giao'],
              ['lifecycle', 'Chấm dứt hợp đồng'],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              compact
              mode="text"
              style={[holdingTabs.styles.tab, section === key && holdingTabs.styles.activeTab]}
              labelStyle={[
                holdingTabs.styles.label,
                section === key && holdingTabs.styles.activeLabel,
              ]}
              contentStyle={{ minHeight: 42 }}
              accessibilityState={{ selected: section === key }}
              onPress={() => {
                setSection(key);
                setSelectedAction('');
              }}
            >
              {label}
            </Button>
          ))}
        </View>
      ) : (
        !hideSectionTabs &&
        (c.kind === 'Holding' ? (
          <View style={holdingTabs.styles.container}>
            {(
              [
                ['overview', 'Tổng quan'],
                ['signing', 'Ký hợp đồng'],
                ['history', 'Lịch sử'],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                compact
                style={[holdingTabs.styles.tab, section === key && holdingTabs.styles.activeTab]}
                labelStyle={[
                  holdingTabs.styles.label,
                  section === key && holdingTabs.styles.activeLabel,
                ]}
                contentStyle={{ minHeight: 42 }}
                mode="text"
                accessibilityState={{ selected: section === key }}
                onPress={() => {
                  setSection(key);
                  setSelectedAction('');
                }}
              >
                {label}
              </Button>
            ))}
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8 }}
          >
            {contractSections
              .filter(
                (item) => c.kind !== 'Holding' || !['handover', 'lifecycle'].includes(item.id),
              )
              .map((item) => (
                <Button
                  key={item.id}
                  mode={section === item.id ? 'contained' : 'outlined'}
                  contentStyle={{ minHeight: 44 }}
                  disabled={uploading}
                  accessibilityState={{ selected: section === item.id }}
                  onPress={() => {
                    setSection(item.id);
                    setSelectedAction('');
                  }}
                >
                  {item.label}
                </Button>
              ))}
          </ScrollView>
        ))
      )}
      {rental && (section === 'overview' || section === 'signing') && (
        <RentalContractFlow
          key={`${c.id}:${section}`}
          api={api}
          contract={c}
          readiness={r}
          role={role}
          actorId={actorId}
          onChanged={detail.reload}
          onList={onList}
          onComplete={onComplete}
        />
      )}
      {ownerMain && (
        <OwnerMainContractFlow
          api={api}
          contract={c}
          readiness={r}
          actorId={actorId}
          onChanged={detail.reload}
        />
      )}
      {returnAction && ['overview', 'lifecycle'].includes(section) && !selectedAction && (
        <Action secondary onPress={() => setSelectedAction(returnAction.operation)}>
          Trả phòng
        </Action>
      )}
      {holding && (section === 'overview' || section === 'signing') && (
        <HoldingContractFlow
          key={c.id}
          api={api}
          contract={c}
          readiness={r}
          role={role}
          actorId={actorId}
          onChanged={detail.reload}
          onList={onList}
          onComplete={onComplete}
        />
      )}
      {section === 'overview' && !rental && !holding && !ownerMain && c.kind !== 'Holding' && (
        <ContractProgress contract={c} readiness={r} />
      )}
      {!!notice && <Text style={ui.blue}>{notice}</Text>}
      {section === 'overview' && !rental && !holding && !ownerMain && (
        <>
          <Box>
            <Heading title={c.kind === 'Holding' ? 'Thông tin giữ chỗ' : 'Kỳ thuê & Người ở'} />
            <Text>
              Phòng {c.roomNumber || c.roomId}
              {c.locationName ? ` · ${c.locationName}` : ''}
            </Text>
            {c.kind !== 'Holding' && (
              <>
                <Text>
                  {displayContractDate(c.startDate)} – {displayContractDate(c.endDate)}
                </Text>
                <Text>Tiền thuê: {formatContractMoney(c.monthlyRent)} / tháng</Text>
              </>
            )}
            {c.actualEndDate && (
              <Text>Ngày kết thúc thực tế: {displayContractDate(c.actualEndDate)}</Text>
            )}
            <Text>
              {c.kind === 'Holding' ? 'Tiền giữ chỗ' : 'Cọc yêu cầu'}:{' '}
              {formatContractMoney(c.requiredDeposit)}
            </Text>
            {c.kind === 'Holding' && (
              <>
                {c.holdingDays != null && (
                  <Text>Thời gian giữ phòng: {c.holdingDays} ngày kể từ khi kích hoạt</Text>
                )}
                {(c.holdingDays == null || c.status !== 'PendingActivation') && (
                  <Text>
                    {c.holdingDays != null && !c.activatedAt ? 'Hạn hoàn tất ký' : 'Hạn giữ chỗ'}:{' '}
                    {c.holdingExpiresAt ? formatInstant(c.holdingExpiresAt) : '—'}
                  </Text>
                )}
                <Text>Owner: {c.approvedAt ? 'Đã duyệt' : 'Chờ duyệt'}</Text>
                <Text>
                  Giá thuê được máy chủ xác định theo chính sách phòng. Hệ thống tự động giữ phòng
                  khi đủ chữ ký, thanh toán và các điều kiện hợp đồng.
                </Text>
              </>
            )}
            {c.kind !== 'Holding' && (
              <Text>Cọc giữ chỗ áp dụng: {formatContractMoney(c.appliedHoldingDeposit)}</Text>
            )}
            <Text>
              {c.residentIds.length} người ở · Đại diện:{' '}
              {c.occupants?.find((o) => o.representative)?.label || c.representativeResidentId}
            </Text>
            {!!c.occupants?.length && <Text>{c.occupants.map((o) => o.label).join(', ')}</Text>}
            {c.previousContractId && (
              <Button onPress={() => onNext(c.previousContractId!)}>Xem hợp đồng trước</Button>
            )}
          </Box>
          <Box>
            <Heading title="Điều khoản đưa đi ký" />
            <ContractTerms terms={c.terms} />
          </Box>
        </>
      )}
      {section === 'signing' && !rental && !holding && !ownerMain && (
        <Box>
          <Heading title="Chữ ký và bằng chứng" />
          {[
            { id: c.ownerSignerId, label: 'Chủ trọ' },
            { id: c.tenantUserId, label: 'Khách thuê' },
          ].map((s) => (
            <View key={s.id} style={ui.soft}>
              <Text variant="titleSmall">
                {s.label}
                {s.id === actorId ? ' (bạn)' : ''}
              </Text>
              {c.signatures
                .filter((x) => x.signerUserId === s.id)
                .map((s) => (
                  <Text key={s.id}>{signatureLine(s, text)}</Text>
                ))}
              {!c.signatures.some((x) => x.signerUserId === s.id) && (
                <Text>Chưa có yêu cầu ký</Text>
              )}
            </View>
          ))}
          {['Owner', 'Tenant'].includes(role) &&
            c.signatures.some((s) => ['Signed', 'Simulated'].includes(s.status)) && (
              <ContractEvidence api={api} contractId={id} contractKind={c.kind} pdf />
            )}
        </Box>
      )}
      {section === 'signing' &&
        !rental &&
        !holding &&
        !ownerMain &&
        c.signingMode !== 'INTERNAL_OTP_DRAWN' && (
          <ContractSigningPanel
            api={api}
            contract={c}
            actorId={actorId}
            methods={signingMethods}
            onChanged={detail.reload}
          />
        )}
      {((section === 'signing' && !rental && !holding && !ownerMain) || section === 'history') && (
        <ContractWorkflowPanel
          api={api}
          contract={c}
          role={role}
          section={section === 'history' ? 'history' : 'documents'}
          readiness={r}
          onChanged={detail.reload}
        />
      )}
      {section === 'handover' &&
        c.kind === 'Main' &&
        [
          'Draft',
          'PendingSigning',
          'PendingActivation',
          'Active',
          'Terminated',
          'Superseded',
        ].includes(c.status) &&
        (role === 'Owner' ? (
          <OwnerMoveInReview
            api={api}
            contract={c}
            onChanged={detail.reload}
            legacyFallback={
              ['Active', 'Terminated', 'Superseded'].includes(c.status) ? (
                <ContractHandoverPanel api={api} contract={c} role={role} />
              ) : undefined
            }
          />
        ) : (
          <MoveInDraftHandoverPanel
            api={api}
            contract={c}
            role={role}
            onUpdated={detail.reload}
            legacyFallback={
              ['Active', 'Terminated', 'Superseded'].includes(c.status) ? (
                <ContractHandoverPanel api={api} contract={c} role={role} />
              ) : undefined
            }
          />
        ))}
      {section === 'handover' && tenantHandoverOnly && c.kind === 'Renewal' && (
        <ContractHandoverPanel api={api} contract={c} role={role} />
      )}
      {section === 'handover' &&
        !(tenantHandoverOnly && c.kind === 'Renewal') &&
        (c.kind !== 'Main' ||
          ![
            'Draft',
            'PendingSigning',
            'PendingActivation',
            'Active',
            'Terminated',
            'Superseded',
          ].includes(c.status)) && (
          <Box>
            <Heading title="Bàn giao nhận phòng" />
            <Text>Biên bản bàn giao chỉ áp dụng cho hợp đồng thuê chính đủ điều kiện.</Text>
          </Box>
        )}
      {section === 'signing' && !rental && !holding && role === 'Staff' && (
        <Text style={ui.muted}>
          Nhân viên chuẩn bị và theo dõi hồ sơ. Chủ trọ/khách thuê thực hiện ký; chủ trọ xác minh
          cọc và kích hoạt.
        </Text>
      )}
      {section === 'signing' && !rental && !holding && !ownerMain && r && (
        <Box>
          <Heading title="Điều kiện kích hoạt" />
          <Text>Cọc đã xác minh: {formatContractMoney(r.verifiedDeposit)}</Text>
          <Text>Cọc còn thiếu: {formatContractMoney(r.remainingDeposit)}</Text>
          {r.ready ? (
            <Pill tone="green">Đủ điều kiện để chủ trọ kích hoạt</Pill>
          ) : (
            r.blockers.map((b) => (
              <Text key={b} style={ui.red}>
                • {text(b)}
              </Text>
            ))
          )}
        </Box>
      )}
      {section === 'lifecycle' && terminationAction && !terminationRequested && (
        <ContractActionForm
          key={terminationAction.operation}
          api={api}
          action={terminationAction}
          contract={c}
          keys={keys}
          onSuccess={() => {
            setTerminationRequested(true);
            detail.reload();
          }}
        />
      )}
      {section === 'lifecycle' && !m && terminationRequested && (
        <Box>
          <Heading title="Đã gửi yêu cầu chấm dứt trước hạn" />
          <Text>Yêu cầu của bạn đang chờ chủ trọ duyệt.</Text>
        </Box>
      )}
      {section === 'lifecycle' && !m && !terminationAction && !terminationRequested && (
        <Box>
          <Heading title={tenantHandoverOnly ? 'Chấm dứt hợp đồng' : 'Gia hạn & trả phòng'} />
          <Text>
            Chưa có yêu cầu chấm dứt hợp đồng. Các thao tác khả dụng hiển thị theo trạng thái và
            quyền tài khoản.
          </Text>
        </Box>
      )}
      {section === 'lifecycle' && m && (
        <Box>
          <Heading
            title={m.isForced ? 'Trả phòng bắt buộc' : 'Chấm dứt hợp đồng'}
            detail={
              m.pendingReason === 'personal_termination_scheduled'
                ? 'Đã duyệt · Chờ ngày chấm dứt'
                : role === 'Tenant' && paidMoveOut === id
                  ? 'Đã thanh toán'
                  : text(m.status)
            }
          />
          <Text>Ngày chấm dứt dự kiến: {displayContractDate(m.proposedDate)}</Text>
          {!!m.reason?.trim() && <Text>Lý do: {m.reason}</Text>}
          {m.pendingReason === 'personal_termination_scheduled' && (
            <Text>
              Hợp đồng sẽ tự chấm dứt vào ngày đã duyệt. Các hợp đồng khác trong phòng vẫn tiếp tục.
            </Text>
          )}
          {m.isForced && role !== 'Tenant' && (
            <Text>
              {m.status === 'Requested'
                ? 'Yêu cầu trả phòng bắt buộc đang chờ Owner phê duyệt.'
                : m.status === 'Rejected'
                  ? 'Yêu cầu trả phòng bắt buộc đã bị từ chối.'
                  : 'Staff kiểm tra trả phòng; Owner xử lý quyết toán và hoàn tất hồ sơ mà không cần người thuê phản hồi.'}
            </Text>
          )}
          {role !== 'Tenant' && m.inspectionScheduledAt && (
            <Text>Lịch kiểm tra: {formatInstant(m.inspectionScheduledAt)} (giờ Việt Nam)</Text>
          )}
          {role !== 'Tenant' && !!m.pendingReason && (
            <Text style={ui.red}>{text(m.pendingReason)}</Text>
          )}
          {role !== 'Tenant' && !!m.inspectionNotes && (
            <Text>Kết quả kiểm tra: {m.inspectionNotes}</Text>
          )}
          {role !== 'Tenant' && m.inspectedAt && (
            <Text>Ghi nhận lúc: {formatInstant(m.inspectedAt)}</Text>
          )}
          {role !== 'Tenant' && m.electricityReadingId && (
            <Text selectable>Mã chỉ số điện: {m.electricityReadingId}</Text>
          )}
          {role !== 'Tenant' && m.waterReadingId && (
            <Text selectable>Mã chỉ số nước: {m.waterReadingId}</Text>
          )}
          {role !== 'Tenant' &&
            (m.evidenceIds ?? []).map((e, i) => (
              <ContractEvidence key={e} api={api} contractId={id} evidenceId={e} number={i + 1} />
            ))}
        </Box>
      )}
      {section === 'lifecycle' &&
        role === 'Owner' &&
        m &&
        ['Requested', 'Rejected'].includes(m.status) && (
          <Box>
            <Heading title="Xét duyệt yêu cầu kết thúc hợp đồng" />
            {review.loading || review.fetching ? <Text>Đang tải yêu cầu từ máy chủ…</Text> : null}
            {!!review.error && <ContractNotice message={review.error} />}
            {review.data && !review.error && (
              <>
                <Text>Người thuê: {review.data.tenantName || 'Chưa có thông tin'}</Text>
                <Text>Ngày bàn giao: {displayContractDate(review.data.proposedDate)}</Text>
                <Text>Lý do: {review.data.reason}</Text>
                {!!review.data.rejectionReason && (
                  <Text>Lý do từ chối: {review.data.rejectionReason}</Text>
                )}
                {!!review.data.decidedBy && <Text>Người quyết định: {review.data.decidedBy}</Text>}
                {review.data.version !== m.version && (
                  <Text>Yêu cầu đã thay đổi. Hãy tải lại trước khi quyết định.</Text>
                )}
              </>
            )}
            <Action
              secondary
              onPress={() => {
                review.reload();
                detail.reload();
              }}
            >
              Tải lại yêu cầu kết thúc
            </Action>
          </Box>
        )}
      {section === 'lifecycle' && role === 'Staff' && m?.status === 'Approved' && !personalOnly && (
        <Box>
          <Heading
            title="Ảnh hiện trạng trả phòng"
            detail="Tối đa 5 ảnh PNG/JPEG, mỗi ảnh tối đa 5 MB"
          />
          <Text>
            Ảnh chỉ ghi nhận hiện trạng phòng và tài sản. Không chụp CCCD hoặc giấy tờ cá nhân.
          </Text>
          <Checkbox.Item
            mode="android"
            label="Tôi đã kiểm tra ảnh không có giấy tờ cá nhân"
            status={uploadChecked ? 'checked' : 'unchecked'}
            onPress={() => setUploadChecked((v) => !v)}
          />
          <CameraCapture
            label="Chụp và tải ảnh hiện trạng"
            reviewActionLabel="Tải ảnh trả phòng"
            reviewNotice="Ảnh được lưu riêng tư làm bằng chứng trả phòng; ảnh tạm trên thiết bị được xóa sau khi tải hoặc rời màn hình. Không chụp giấy tờ cá nhân."
            disabled={uploading || !uploadChecked || evidence.length >= 5}
            reviewBeforeSubmit
            onCapture={async (bytes) => {
              if (uploadLock.current) return;
              uploadLock.current = true;
              setUploading(true);
              setEvidenceText('');
              try {
                if (bytes.byteLength > 5 * 1024 * 1024) throw new Error('Ảnh vượt quá 5 MB.');
                const result = await api.upload(id, bytes, 'image/jpeg');
                setEvidence((ids) => [...ids, result.id]);
                setEvidenceText('Đã tải ảnh. Hãy chọn ảnh này khi lưu biên bản.');
              } catch (e) {
                setEvidenceText(
                  e instanceof Error && e.message === 'Ảnh vượt quá 5 MB.'
                    ? e.message
                    : contractError(e),
                );
              } finally {
                uploadLock.current = false;
                setUploading(false);
                setUploadChecked(false);
              }
            }}
          />
          <Text>{availableEvidence.length} ảnh hiện trạng khả dụng cho bạn</Text>
          {!!evidenceText && <Text>{evidenceText}</Text>}
          {evidence
            .filter((e) => !(m.evidenceIds ?? []).includes(e))
            .map((e, i) => (
              <ContractEvidence key={e} api={api} contractId={id} evidenceId={e} number={i + 1} />
            ))}
          <Button onPress={() => router.push('/capture')}>
            Mở tác vụ điện / nước để ghi chỉ số chốt
          </Button>
          <Text variant="bodySmall">
            Chủ trọ tạo tác vụ Final đúng hợp đồng. Sau khi xác nhận chỉ số, sao chép mã reading vào
            biên bản.
          </Text>
        </Box>
      )}
      {section === 'lifecycle' &&
        !personalOnly &&
        !tenantAwaitingMoveOutApproval &&
        !!history.length && (
          <Box>
            <Heading title="Lịch sử xem xét quyết toán" />
            {history.map((h) => (
              <View key={h.id} style={ui.soft}>
                <Text>
                  {formatInstant(h.reviewedAt)} · {h.settled ? 'Đã xác minh' : 'Còn chờ đối chiếu'}
                </Text>
                <Text>{h.decision}</Text>
              </View>
            ))}
          </Box>
        )}
      {section === 'lifecycle' &&
        m &&
        !personalOnly &&
        !tenantAwaitingMoveOutApproval &&
        !(role === 'Owner' && ['Requested', 'Rejected', 'AwaitingConsent'].includes(m.status)) && (
          <ContractLifecyclePanel
            api={api}
            id={id}
            role={role}
            moveOut={m}
            initialPaymentRequired={c.initialPaymentRequired}
            onPaymentStatusChanged={onMoveOutPaymentStatus}
            onChanged={() => {
              setEvidence([]);
              detail.reload();
            }}
          />
        )}
      {!ownerMain && !(rental && section === 'signing') && sectionActions.length > 0 && (
        <Box>
          <Heading title="Thao tác theo trạng thái" />
          {sectionActions.map((a) => (
            <Action
              key={a.operation}
              disabled={
                uploading || (['activate', 'holding-activation'].includes(a.operation) && !r?.ready)
              }
              secondary={!['activate', 'holding-activation'].includes(a.operation)}
              onPress={() => {
                setSelectedAction(a.operation);
                setNotice('');
              }}
            >
              {a.label}
            </Action>
          ))}
        </Box>
      )}
      {action && (
        <ContractActionForm
          key={
            action.operation +
            (['move-out/approve', 'move-out/reject'].includes(action.operation)
              ? ':' + review.data?.version
              : '')
          }
          api={api}
          action={action}
          contract={c}
          keys={keys}
          expectedVersion={review.data?.version}
          terminationReview={review.data}
          onConflict={() => {
            detail.reload();
            review.reload();
          }}
          onCancel={() => {
            setSelectedAction('');
            detail.reload();
          }}
          onSuccess={(next) => {
            const forcedRequest = ['owner-move-out', 'forced-move-out'].includes(action.operation);
            if (forcedRequest) {
              setReturnSubmitted(returnIdentity);
              setSection('lifecycle');
            }
            if (['move-out/approve', 'move-out/reject'].includes(action.operation)) {
              setDecisionSubmitted(review.data?.version ?? null);
              review.reload();
            }
            setSelectedAction('');
            setNotice(
              forcedRequest
                ? 'Đã gửi yêu cầu trả phòng bắt buộc. Chờ phê duyệt.'
                : 'Máy chủ đã ghi nhận thao tác. Trạng thái đang được đồng bộ tự động.',
            );
            detail.reload();
            if (next) onNext(next);
          }}
        />
      )}
    </>
  );
}

const holdingTabs = {
  styles: StyleSheet.create({
    container: {
      flexDirection: 'row',
      gap: 4,
      backgroundColor: '#E9EFF6',
      borderRadius: 12,
      padding: 4,
    },
    tab: { flex: 1, minWidth: 0, borderRadius: 9 },
    activeTab: { backgroundColor: '#17345C' },
    label: { fontSize: 12, marginHorizontal: 0, color: '#64748B' },
    activeLabel: { color: '#FFFFFF' },
  }),
};
