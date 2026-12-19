import { useFeedbackState } from '../lib/useFeedbackState';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Redirect } from 'expo-router';
import { Button, SegmentedButtons, Text } from 'react-native-paper';
import { Field, Page, Select, styles } from '../components/Controls';
import { useSession } from '../lib/SessionProvider';
import { errorMessage, type Named } from '../lib/api';
import { displayDate, inputDate } from '../lib/identity';
import {
  loadSetup,
  roomSetupInput,
  setupWritePath,
  setupAssignmentDefaults,
  validSetupAssignment,
  type SetupEmployment,
  type SetupAssignment,
} from '../services/setup';

export default function Setup() {
  const { api, session } = useSession();
  const [error, setError] = useFeedbackState();
  const [notice, setNotice] = useFeedbackState('success');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const isOwner = session?.roles.includes('Owner') ?? false;
  const lock = useRef(false);
  const [locations, setLocations] = useState<Named[]>([]);
  const [location, setLocation] = useState('');
  const [rooms, setRooms] = useState<Named[]>([]);
  const [room, setRoom] = useState('');
  const [staff, setStaff] = useState<Named[]>([]);
  const [staffId, setStaffId] = useState('');
  const [meters, setMeters] = useState<Named[]>([]);
  const [meter, setMeter] = useState('');
  const [locationName, setLocationName] = useState('');
  const [address, setAddress] = useState('');
  const [roomNumber, setRoomNumber] = useState('');
  const [capacity, setCapacity] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [assignmentScope, setAssignmentScope] = useState<{
    staffId: string;
    location: string;
    employments: SetupEmployment[];
    assignments: SetupAssignment[];
  } | null>(null);
  const [assignmentError, setAssignmentError] = useState('');
  const [assignmentRevision, setAssignmentRevision] = useState(0);
  const [code, setCode] = useState('');
  const [utility, setUtility] = useState('0');
  const [display, setDisplay] = useState('0');
  const [precision, setPrecision] = useState('');
  const [installed, setInstalled] = useState('');
  const [purpose, setPurpose] = useState('0');
  const [date, setDate] = useState('');
  const [period, setPeriod] = useState('');
  const applyLoadedSetup = useCallback(
    (result: Awaited<ReturnType<typeof loadSetup>>) => {
      setLocations(result.locations);
      setStaff(result.staff);
      setError(result.error ? errorMessage(result.error) : '');
      setLoading(false);
    },
    [setError],
  );
  const load = useCallback(async () => {
    if (!api || !isOwner) return;
    setLoading(true);
    applyLoadedSetup(await loadSetup(api));
  }, [api, isOwner, applyLoadedSetup]);
  useEffect(() => {
    if (!api || !isOwner) return;
    const controller = new AbortController();
    void loadSetup(api, controller.signal).then((result) => {
      if (!controller.signal.aborted) applyLoadedSetup(result);
    });
    return () => controller.abort();
  }, [api, isOwner, applyLoadedSetup]);
  useEffect(() => {
    if (!api || !isOwner || !location) return;
    let current = true;
    void Promise.all([
      api.request<Named[]>(`/api/v1/capture/locations/${location}/rooms`),
      api.request<Named[]>(`/api/v1/capture/locations/${location}/meters`),
    ])
      .then(([r, m]) => {
        if (current) {
          setRooms(r);
          setMeters(m);
        }
      })
      .catch((e) => setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [api, isOwner, location, setError]);
  useEffect(() => {
    if (!api || !isOwner || !staffId || !location) return;
    const controller = new AbortController();
    void Promise.all([
      api.request<SetupEmployment[]>(`/api/v1/staff/${staffId}/employments`, {
        signal: controller.signal,
      }),
      api.request<SetupAssignment[]>(`/api/v1/staff-location-assignments?locationId=${location}`, {
        signal: controller.signal,
      }),
    ])
      .then(([employments, assignments]) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(employments) || !Array.isArray(assignments))
          throw new Error('Không tải được thời hạn phân công.');
        const defaults = setupAssignmentDefaults(employments, assignments);
        setAssignmentScope({ staffId, location, employments, assignments });
        setFrom(displayDate(defaults.start));
        setTo(displayDate(defaults.end));
        setAssignmentError(
          defaults.start ? '' : 'Không có kỳ hợp đồng hoặc lịch phân công phù hợp.',
        );
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setAssignmentScope(null);
          setAssignmentError(errorMessage(failure));
        }
      });
    return () => controller.abort();
  }, [api, isOwner, staffId, location, assignmentRevision]);
  const scope =
    assignmentScope?.staffId === staffId && assignmentScope.location === location
      ? assignmentScope
      : null;
  let validPeriod = false;
  if (scope && from && to) {
    try {
      validPeriod = validSetupAssignment(
        scope.employments,
        scope.assignments,
        inputDate(from) ?? '',
        inputDate(to) ?? '',
      );
    } catch {
      /* Date input is incomplete. */
    }
  }
  if (!api || !session) return <Redirect href="/" />;
  if (!session.roles.includes('Owner'))
    return (
      <Page>
        <Text>Chỉ Owner quản lý cấu hình và phân công.</Text>
      </Page>
    );
  const create = async (path: string, data: () => object, after?: () => void) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.json(setupWritePath(path), data());
      await load();
      if (location) {
        setRooms(await api.request<Named[]>(`/api/v1/capture/locations/${location}/rooms`));
        setMeters(await api.request<Named[]>(`/api/v1/capture/locations/${location}/meters`));
      }
      after?.();
      setNotice('Máy chủ đã lưu thành công.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <Page>
      <Text variant="headlineSmall">Thiết lập thu thập dữ liệu</Text>
      <Text>Thực hiện từ trên xuống. Không tạo hợp đồng, kích hoạt phòng thuê hoặc hóa đơn.</Text>
      {!!error && (
        <>
          <Text style={styles.error}>{error}</Text>
          <Button disabled={busy || loading} onPress={() => void load()}>
            Thử lại
          </Button>
        </>
      )}
      {!!notice && <Text>{notice}</Text>}
      {loading && <Text>Đang tải cấu hình…</Text>}
      {!loading && !locations.length && (
        <Text>Chưa có cơ sở. Owner có thể tạo cơ sở bên dưới.</Text>
      )}
      <Text variant="titleLarge">1. Cơ sở</Text>
      <Field label="Tên cơ sở" value={locationName} onChange={setLocationName} />
      <Field label="Địa chỉ cơ sở" value={address} onChange={setAddress} />
      <Button
        disabled={busy || locationName.trim().length < 2 || !address.trim()}
        onPress={() =>
          void create(
            'locations',
            () => ({ name: locationName.trim(), address: address.trim() }),
            () => {
              setLocationName('');
              setAddress('');
            },
          )
        }
      >
        Tạo cơ sở
      </Button>
      <Select
        label="Cơ sở thao tác"
        items={locations}
        selected={location}
        onSelect={(id) => {
          setAssignmentScope(null);
          setAssignmentError('');
          setFrom('');
          setTo('');
          setLocation(id);
          setRoom('');
          setMeter('');
          setRooms([]);
          setMeters([]);
        }}
      />
      <Text variant="titleLarge">2. Phòng</Text>
      <Field label="Số phòng" value={roomNumber} onChange={setRoomNumber} />
      <Field label="Sức chứa của phòng" value={capacity} onChange={setCapacity} numeric />
      <Button
        disabled={
          busy ||
          !location ||
          !roomNumber.trim() ||
          !/^\d+$/.test(capacity) ||
          +capacity < 1 ||
          +capacity > 32767
        }
        onPress={() =>
          void create(
            'rooms',
            () => roomSetupInput(location, roomNumber, capacity),
            () => setRoomNumber(''),
          )
        }
      >
        Tạo phòng
      </Button>
      <Select label="Phòng thao tác" items={rooms} selected={room} onSelect={setRoom} />
      <Text variant="titleLarge">3. Staff và phân công</Text>
      <Field label="Tên đăng nhập Staff mới" value={staffName} onChange={setStaffName} />
      <Field label="Email Staff mới" value={staffEmail} onChange={setStaffEmail} />
      <Field
        label="Mật khẩu Staff (ít nhất 12 ký tự)"
        value={staffPassword}
        onChange={setStaffPassword}
        secure
      />
      <Button
        disabled={busy || !staffName || !staffEmail || staffPassword.length < 12}
        onPress={() =>
          void create(
            'staff',
            () => ({ userName: staffName, email: staffEmail, password: staffPassword }),
            () => {
              setStaffPassword('');
              setStaffName('');
              setStaffEmail('');
            },
          )
        }
      >
        Tạo tài khoản Staff thuộc Owner
      </Button>
      <Select
        label="Staff thuộc Owner"
        items={staff}
        selected={staffId}
        onSelect={(id) => {
          setAssignmentScope(null);
          setAssignmentError('');
          setFrom('');
          setTo('');
          setStaffId(id);
        }}
      />
      <Field label="Phân công từ ngày (dd/MM/yyyy)" value={from} onChange={setFrom} />
      <Field label="Đến ngày (dd/MM/yyyy, bắt buộc)" value={to} onChange={setTo} />
      {!!assignmentError && <Text style={styles.error}>{assignmentError}</Text>}
      {!!staffId && !!location && !scope && !assignmentError && (
        <Text>Đang tải hợp đồng làm việc…</Text>
      )}
      {!!scope && !validPeriod && (
        <Text>Chọn khoảng thời gian hữu hạn trong kỳ hợp đồng và không trùng lịch cơ sở.</Text>
      )}
      <Button
        disabled={busy || !location || !staffId || !validPeriod}
        onPress={() =>
          void create(
            'assignments',
            () => ({
              locationId: location,
              staffUserId: staffId,
              startDate: inputDate(from),
              endDate: inputDate(to),
            }),
            () => {
              setAssignmentScope(null);
              setAssignmentRevision((revision) => revision + 1);
            },
          )
        }
      >
        Phân công Staff vào cơ sở
      </Button>
      <Text variant="titleLarge">4. Đồng hồ</Text>
      <Field label="Mã đồng hồ" value={code} onChange={setCode} />
      <SegmentedButtons
        value={utility}
        onValueChange={setUtility}
        buttons={[
          { value: '0', label: 'Điện' },
          { value: '1', label: 'Nước' },
        ]}
      />
      <SegmentedButtons
        value={display}
        onValueChange={setDisplay}
        buttons={[
          { value: '0', label: 'Cơ khí' },
          { value: '1', label: 'Điện tử' },
        ]}
      />
      <Field
        label="Số chữ số thập phân thực tế (0–4)"
        value={precision}
        onChange={setPrecision}
        numeric
      />
      <Field label="Ngày lắp (dd/MM/yyyy)" value={installed} onChange={setInstalled} />
      <Button
        disabled={busy || !room || !code || !/^[0-4]$/.test(precision) || !installed}
        onPress={() =>
          void create(
            'meters',
            () => ({
              roomId: room,
              code,
              utilityType: +utility,
              display: +display,
              decimalPlaces: +precision,
              installedOn: inputDate(installed),
            }),
            () => setCode(''),
          )
        }
      >
        Tạo đồng hồ
      </Button>
      <Text variant="titleLarge">5. Giao tác vụ ghi chỉ số</Text>
      <Select label="Đồng hồ" items={meters} selected={meter} onSelect={setMeter} />
      <SegmentedButtons
        value={purpose}
        onValueChange={setPurpose}
        buttons={[
          { value: '0', label: 'Ban đầu' },
          { value: '1', label: 'Định kỳ' },
        ]}
      />
      <Field label="Ngày ghi (dd/MM/yyyy)" value={date} onChange={setDate} />
      {purpose === '1' && (
        <Field label="Kỳ hóa đơn (MM/yyyy)" value={period} onChange={setPeriod} />
      )}
      <Button
        disabled={busy || !meter || !staffId || !date || (purpose === '1' && !period)}
        onPress={() =>
          void create('meter-tasks', () => ({
            meterId: meter,
            staffUserId: staffId,
            purpose: +purpose,
            readingDate: inputDate(date),
            billingPeriod: purpose === '1' ? inputDate('01/' + period) : null,
          }))
        }
      >
        Giao tác vụ cho Staff đã chọn
      </Button>
      <Text>
        Staff đăng nhập tài khoản được giao để chụp và xác nhận. Chỉ số ban đầu cần được Staff xác
        nhận trước tác vụ định kỳ.
      </Text>
    </Page>
  );
}
