import { demoBusinessNow } from '../../../../../../packages/client-core/src/demoClock';
import { ContractNotice } from '../ContractNotice';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Text } from 'react-native-paper';
import { ChoiceField } from '../../../components/WorkflowControls';
import { IdentityDateField } from '../../../components/IdentityDateField';
import { Box } from '../../../components/WorkspaceKit';
import {
  contractError,
  holdingConversionDates,
  type ContractClient,
  type ContractView,
} from '../../../../../../packages/client-core/src/contracts';
import { mainDraftClient } from '../../../../../../packages/client-core/src/mainDrafts';
import { useAdvanceRentQuote } from '../../../../../../packages/client-core/src/useAdvanceRentQuote';
import { randomUUID } from '../../../lib/randomUUID';
import { AdvanceRentText } from '../main/AdvanceRentText';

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
    error: string;
  } | null>(null);
  const [selected, setSelected] = useState('');
  const [dates, setDates] = useState({ startDate: '', endDate: '' });
  const [rentPeriods, setRentPeriods] = useState('1');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const key = useRef(randomUUID());
  const keyFor = useRef('');
  const current = listing?.room === roomId && listing.location === locationId ? listing : null;
  const holdings = current?.rows ?? [];
  const holding =
    holdings.find((c) => c.id === selected) ?? (holdings.length === 1 ? holdings[0] : undefined);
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
        if (!controller.signal.aborted)
          setListing({ room: roomId, location: locationId, rows, error: '' });
      } catch (e) {
        if (!controller.signal.aborted)
          setListing({ room: roomId, location: locationId, rows: [], error: contractError(e) });
      }
    })();
    return () => controller.abort();
  }, [api, locationId, roomId, revision]);
  const resolvedDates = (() => {
    try {
      return holdingConversionDates(dates);
    } catch {
      return { startDate: '', endDate: '' };
    }
  })();
  const drafts = useMemo(() => mainDraftClient(api.transport), [api]);
  const quote = useAdvanceRentQuote(
    drafts,
    {
      contractId: holding?.id,
      roomId,
      representativeResidentId: holding?.representativeResidentId ?? '',
      residentIds: holding?.residentIds ?? [],
      ...resolvedDates,
      rentPaymentPeriods: Number(rentPeriods),
    },
    !!holding,
  );
  const preparation = quote.preparation;
  const blockers = preparation?.blockers ?? [];
  const inventoryBlocked = blockers.includes('room_inventory_confirmation_required');
  const displayedError =
    error ||
    current?.error ||
    quote.error ||
    (inventoryBlocked
      ? 'Owner chưa xác nhận kiểm kê tài sản của phòng. Chưa thể chuyển sang hợp đồng thuê chính thức.'
      : blockers.length
        ? contractError({ code: blockers[0] })
        : '');
  const canConvert =
    !!holding &&
    !!resolvedDates.startDate &&
    !!preparation &&
    !!quote.summary &&
    !quote.loading &&
    !quote.error &&
    !blockers.length;
  async function convert() {
    if (lock.current || !canConvert || !holding) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const body = {
        ...resolvedDates,
        rentPaymentPeriods: Number(rentPeriods),
        requireInitialPayment: true,
      };
      const requestKey = JSON.stringify([holding.id, body]);
      if (keyFor.current !== requestKey) {
        key.current = randomUUID();
        keyFor.current = requestKey;
      }
      const result = await api.mutate<{ id: string }>(
        holding.id,
        'holding-conversion',
        body,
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
      <Text>
        Hồ sơ đã xác minh, phòng và giá thuê đã chốt được giữ nguyên. Chọn riêng thời hạn thuê chính
        thức.
      </Text>
      <ChoiceField
        label="Hợp đồng giữ chỗ đang hiệu lực"
        value={holding?.id ?? selected}
        options={holdings.map((c) => ({
          id: c.id,
          label: `Phòng ${c.roomNumber || 'đã chọn'} · Hợp đồng giữ chỗ`,
        }))}
        disabled={!current || busy}
        onChange={(id) => {
          setSelected(id);
          setRentPeriods('1');
          setError('');
        }}
      />
      {!current && <Text>Đang tải hợp đồng và hồ sơ người giữ chỗ…</Text>}
      {current && !holdings.length && !current.error && (
        <Text>
          Không có hợp đồng giữ chỗ còn hiệu lực phù hợp. Không tạo hồ sơ mới cho phòng này.
        </Text>
      )}
      {holding && (
        <>
          <IdentityDateField
            label="Ngày bắt đầu thuê"
            accessibilityLabel="Ngày bắt đầu thuê"
            value={dates.startDate}
            disabled={busy}
            onChange={(startDate) => {
              setDates((v) => ({ ...v, startDate }));
              setRentPeriods('1');
            }}
          />
          <IdentityDateField
            label="Ngày kết thúc thuê"
            accessibilityLabel="Ngày kết thúc thuê"
            value={dates.endDate}
            disabled={busy}
            onChange={(endDate) => {
              setDates((v) => ({ ...v, endDate }));
              setRentPeriods('1');
            }}
          />
          {!!dates.startDate && !!dates.endDate && !resolvedDates.startDate && (
            <Text>Nhập ngày hợp lệ; ngày kết thúc thuê phải sau ngày bắt đầu thuê.</Text>
          )}
          {preparation?.residents.map((person) => (
            <Text key={person.id}>
              {person.fullName} · CCCD {person.maskedCitizenNumber} · Đã xác minh
            </Text>
          ))}
          <ChoiceField
            label="Số kỳ tiền thuê thanh toán"
            value={rentPeriods}
            options={Array.from(
              { length: Math.max(1, quote.summary?.maxPeriods ?? 1) },
              (_, i) => ({ id: String(i + 1), label: `${i + 1} kỳ` }),
            )}
            disabled={busy || quote.loading || !quote.summary?.registrationAllowed}
            onChange={setRentPeriods}
          />
          {quote.loading && <Text>Đang cập nhật các kỳ thanh toán…</Text>}
          {!quote.loading && quote.summary && <AdvanceRentText summary={quote.summary} />}
        </>
      )}
      {!!displayedError && <ContractNotice message={displayedError} />}
      {!!displayedError && (
        <Button
          disabled={busy}
          onPress={() => {
            setError('');
            setListing(null);
            setRevision((v) => v + 1);
          }}
        >
          Tải lại hợp đồng
        </Button>
      )}
      <Button
        mode="contained"
        loading={busy}
        disabled={busy || !canConvert}
        onPress={() => void convert()}
      >
        Tiếp tục tạo hợp đồng chính thức
      </Button>
    </Box>
  );
}
