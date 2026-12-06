import { demoBusinessNow } from '../../../../../../packages/client-core/src/demoClock';
import { ContractNotice } from '../ContractNotice';
import React, { useEffect, useRef, useState } from 'react';
import { Button, Text } from 'react-native-paper';
import { ChoiceField } from '../../../components/WorkflowControls';
import { Box } from '../../../components/WorkspaceKit';
import {
  contractError,
  formatContractMoney,
  type ContractClient,
  type ContractView,
} from '../../../../../../packages/client-core/src/contracts';
import {
  mainDraftClient,
  type MainDraftPreparation,
} from '../../../../../../packages/client-core/src/mainDrafts';
import { randomUUID } from '../../../lib/randomUUID';
import { AdvanceRentText } from '../main/AdvanceRentText';

// Reuse the existing Holding conversion: residents, verified identities, signed prices
// and deposit allocation remain linked to the original Holding on the server.
export function HoldingMainStart({
  api,
  locationId,
  roomId,
  onConverted,
}: {
  api: ContractClient;
  locationId: string;
  roomId: string;
  onConverted: (id: string) => void;
}) {
  const [listing, setListing] = useState<{
    room: string;
    location: string;
    rows: ContractView[];
    preparations: Record<string, { data: MainDraftPreparation | null; error: string }>;
    error: string;
  } | null>(null);
  const [selected, setSelected] = useState('');
  const [rentPeriods, setRentPeriods] = useState('1');
  const [advanceQuote, setAdvanceQuote] = useState<{
    key: string;
    preparation: MainDraftPreparation | null;
    error: string;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const currentListing =
    listing?.room === roomId && listing.location === locationId ? listing : null;
  const holdings = currentListing?.rows ?? [];
  const loading = !currentListing;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const key = useRef(randomUUID());
  const keyFor = useRef('');
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const rows: ContractView[] = [];
        for (let page = 1; ; page++) {
          const result = await api.list(page, 'Active', locationId, controller.signal);
          const candidates = result.items.filter(
            (c) =>
              c.kind === 'Holding' &&
              c.roomId === roomId &&
              Date.parse(c.holdingExpiresAt ?? '') > demoBusinessNow(),
          );
          const details = await Promise.all(candidates.map((c) => api.get(c.id)));
          rows.push(...details.filter((c) => !c.convertedMainContractId));
          if (page * result.pageSize >= result.totalCount) break;
        }
        if (controller.signal.aborted) return;
        const preparations = Object.fromEntries(
          await Promise.all(
            rows.map(async (c) => {
              try {
                const data = await mainDraftClient(api.transport).prepare(
                  {
                    roomId,
                    representativeResidentId: c.representativeResidentId,
                    residentIds: c.residentIds,
                    startDate: c.startDate,
                    endDate: c.endDate,
                    contractId: c.id,
                    rentPaymentPeriods: 1,
                  },
                  controller.signal,
                );
                return [c.id, { data, error: '' }] as const;
              } catch (e) {
                return [c.id, { data: null, error: contractError(e) }] as const;
              }
            }),
          ),
        );
        if (controller.signal.aborted) return;
        setListing({ room: roomId, location: locationId, rows, preparations, error: '' });
      } catch (e) {
        if (!controller.signal.aborted)
          setListing({
            room: roomId,
            location: locationId,
            rows: [],
            preparations: {},
            error: contractError(e),
          });
      }
    })();
    return () => controller.abort();
  }, [api, locationId, roomId, revision]);
  const holding =
    holdings.find((c) => c.id === selected) ?? (holdings.length === 1 ? holdings[0] : undefined);
  const prepared = holding ? currentListing?.preparations[holding.id] : null;
  const basePreparation = prepared?.data;
  const quoteKey = `${holding?.id ?? ''}/${rentPeriods}`;
  const quoteLoading = rentPeriods !== '1' && advanceQuote?.key !== quoteKey;
  const quoteError = advanceQuote?.key === quoteKey ? advanceQuote.error : '';
  const preparation =
    rentPeriods === '1'
      ? basePreparation
      : advanceQuote?.key === quoteKey
        ? advanceQuote.preparation
        : null;
  const advanceRent = preparation?.advanceRent;
  useEffect(() => {
    if (!holding || rentPeriods === '1') return;
    const controller = new AbortController();
    void mainDraftClient(api.transport)
      .prepare(
        {
          roomId,
          representativeResidentId: holding.representativeResidentId,
          residentIds: holding.residentIds,
          startDate: holding.startDate,
          endDate: holding.endDate,
          contractId: holding.id,
          rentPaymentPeriods: Number(rentPeriods),
        },
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted)
          setAdvanceQuote({ key: quoteKey, preparation: result, error: '' });
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setAdvanceQuote({ key: quoteKey, preparation: null, error: contractError(e) });
      });
    return () => controller.abort();
  }, [api, holding, roomId, rentPeriods, quoteKey]);
  const inventoryBlocked =
    preparation?.blockers?.includes('room_inventory_confirmation_required') === true;
  const conversion = preparation?.holdingConversion;
  const holdingDeposit = conversion?.eligibleCredit ?? '';
  const securityDeposit = conversion?.requiredDeposit ?? '';
  const wholeVnd = /^\d{1,18}(?:\.0+)?$/;
  const validDeposit =
    !!conversion &&
    wholeVnd.test(securityDeposit) &&
    wholeVnd.test(holdingDeposit) &&
    wholeVnd.test(conversion.remainingDeposit);
  const displayedError =
    error ||
    quoteError ||
    currentListing?.error ||
    prepared?.error ||
    (inventoryBlocked
      ? 'Owner chưa xác nhận kiểm kê tài sản của phòng. Chưa thể chuyển sang hợp đồng thuê chính thức.'
      : '') ||
    (holding && preparation && !validDeposit
      ? 'Chưa xác minh được khoản cọc đủ điều kiện chuyển đổi. Vui lòng tải lại hợp đồng.'
      : '');
  async function convert() {
    if (
      lock.current ||
      !holding ||
      !preparation ||
      !validDeposit ||
      inventoryBlocked ||
      quoteLoading ||
      quoteError
    )
      return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const requestKey = `${holding.id}/${rentPeriods}`;
      if (keyFor.current !== requestKey) {
        key.current = randomUUID();
        keyFor.current = requestKey;
      }
      const result = await api.mutate<{ id: string }>(
        holding.id,
        'holding-conversion',
        {
          requireInitialPayment: true,
          ...(rentPeriods === '1' ? {} : { rentPaymentPeriods: Number(rentPeriods) }),
        },
        key.current,
      );
      onConverted(result.id);
    } catch (e) {
      setError(contractError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Box>
      <Text variant="titleMedium">Tạo hợp đồng từ phòng đang giữ chỗ</Text>
      <Text>Hồ sơ CCCD đã xác minh và tiền giữ chỗ được dùng lại từ hợp đồng đã chọn.</Text>
      <ChoiceField
        label="Hợp đồng giữ chỗ đang hiệu lực"
        value={holding?.id ?? selected}
        options={holdings.map((c) => ({
          id: c.id,
          label: `${currentListing?.preparations[c.id]?.data?.residents.find((p) => p.id === c.representativeResidentId)?.fullName || 'Chưa tải được tên người giữ chỗ'} · ${c.roomNumber || 'Phòng đã chọn'}`,
        }))}
        disabled={loading || busy}
        onChange={(id) => {
          setSelected(id);
          setRentPeriods('1');
          key.current = randomUUID();
          setError('');
        }}
      />
      {loading && <Text>Đang tải hợp đồng và hồ sơ người giữ chỗ…</Text>}
      {!loading && !holdings.length && !currentListing?.error && (
        <Text>
          Không có hợp đồng giữ chỗ còn hiệu lực phù hợp. Không tạo hồ sơ mới cho phòng này.
        </Text>
      )}
      {basePreparation?.residents.map((person) => (
        <Text key={person.id}>
          {person.fullName} · CCCD {person.maskedCitizenNumber} · Đã xác minh
        </Text>
      ))}
      {holding && basePreparation && (
        <>
          {conversion && (
            <>
              <Text>Tiền cọc đảm bảo: {formatContractMoney(securityDeposit)}</Text>
              <Text>Tiền giữ chỗ đủ điều kiện: {formatContractMoney(holdingDeposit)}</Text>
              <Text>Cọc đảm bảo còn thiếu: {formatContractMoney(conversion.remainingDeposit)}</Text>
            </>
          )}
          <Text>
            Tiền giữ chỗ đủ điều kiện được chuyển sang cọc đảm bảo. Backend sẽ xác nhận khoản còn
            thiếu ở bước thanh toán.
          </Text>
          <ChoiceField
            label="Số kỳ tiền thuê thanh toán"
            value={rentPeriods}
            options={Array.from(
              { length: Math.max(1, basePreparation.advanceRent?.maxPeriods ?? 1) },
              (_, index) => ({ id: String(index + 1), label: `${index + 1} kỳ` }),
            )}
            disabled={busy || !basePreparation.advanceRent?.registrationAllowed}
            onChange={setRentPeriods}
          />
          {quoteLoading && <Text>Đang cập nhật các kỳ thanh toán…</Text>}
          {!quoteLoading && advanceRent && <AdvanceRentText summary={advanceRent} />}
        </>
      )}
      {!!displayedError && <ContractNotice message={displayedError} />}
      {!!displayedError && (
        <Button
          disabled={busy}
          onPress={() => {
            setError('');
            setListing(null);
            setRevision((before) => before + 1);
          }}
        >
          Tải lại hợp đồng
        </Button>
      )}
      <Button
        mode="contained"
        loading={busy}
        disabled={
          busy ||
          !holding ||
          !preparation ||
          !validDeposit ||
          inventoryBlocked ||
          quoteLoading ||
          !!quoteError
        }
        onPress={() => void convert()}
      >
        Tiếp tục tạo hợp đồng chính thức
      </Button>
    </Box>
  );
}
