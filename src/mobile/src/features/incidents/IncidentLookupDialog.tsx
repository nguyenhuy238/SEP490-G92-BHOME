import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Button, Dialog, Icon, Text, TouchableRipple } from 'react-native-paper';
import { ContextPortal } from '../../components/ContextPortal';
import { useWorkspaceQuery } from '../workspace/useWorkspaceQuery';
import { queryPolicies } from '../../lib/queryPolicies';
import type { MobileApi } from '../../lib/api';
import type { IncidentPage } from '../../services/incidents';
import { InvoiceFeedback } from '../../components/InvoiceDetailUi';
import { reportColors as c, reportUi as s } from './TenantIncidentStyle';

export function IncidentLookupDialog<T>({
  title,
  prefix,
  load,
  identity,
  label,
  matches,
  selected,
  choose,
  close,
  icon,
}: {
  title: string;
  prefix: string;
  load: (api: MobileApi, path: string, signal: AbortSignal) => Promise<IncidentPage<T>>;
  identity: (row: T) => string;
  label: (row: T) => string;
  matches?: (row: T) => boolean;
  selected: (row: T) => boolean;
  choose: (row: T) => void;
  close: () => void;
  icon?: (row: T) => string;
}) {
  const [pages, setPages] = useState(1);
  return (
    <ContextPortal>
      <Dialog visible onDismiss={close} style={s.dialog}>
        <Dialog.Title>{title}</Dialog.Title>
        <View style={s.lookupBody}>
          <ScrollView
            style={s.lookupScroll}
            keyboardShouldPersistTaps="handled"
            testID="incident-lookup-scroll"
          >
            {Array.from({ length: pages }, (_, index) => (
              <LookupPage
                key={index + 1}
                page={index + 1}
                last={index + 1 === pages}
                prefix={prefix}
                load={load}
                identity={identity}
                label={label}
                matches={matches}
                selected={selected}
                choose={choose}
                icon={icon}
                next={() => setPages((value) => value + 1)}
              />
            ))}
          </ScrollView>
        </View>
        <View style={s.lookupActions} testID="incident-lookup-actions">
          <Button onPress={close}>Đóng</Button>
        </View>
      </Dialog>
    </ContextPortal>
  );
}
function LookupPage<T>({
  page,
  last,
  prefix,
  load,
  identity,
  label,
  matches,
  selected,
  choose,
  next,
  icon,
}: {
  page: number;
  last: boolean;
  prefix: string;
  load: (api: MobileApi, path: string, signal: AbortSignal) => Promise<IncidentPage<T>>;
  identity: (row: T) => string;
  label: (row: T) => string;
  matches?: (row: T) => boolean;
  selected: (row: T) => boolean;
  choose: (row: T) => void;
  next: () => void;
  icon?: (row: T) => string;
}) {
  const query = useWorkspaceQuery<IncidentPage<T>>(`${prefix}page=${page}&pageSize=20`, {
    load,
    cache: queryPolicies.rooms,
  });
  const rows = query.data?.items.filter((row) => !matches || matches(row)) ?? [];
  const more = !!query.data && page * 20 < query.data.totalCount;
  return (
    <View style={{ gap: 8, paddingVertical: 4 }}>
      <InvoiceFeedback {...query} />
      {rows.map((row) => {
        // Thẻ chọn: biểu tượng + tên đậm + mô tả nhỏ ("Tên · Nhóm"), mục đang chọn tô nền.
        const [name, ...rest] = label(row).split(' · ');
        const on = selected(row);
        return (
          <TouchableRipple
            key={identity(row)}
            accessibilityRole="button"
            accessibilityLabel={label(row)}
            accessibilityState={{ selected: on }}
            onPress={() => choose(row)}
            borderless
            style={[s.lookupCard, on && s.lookupCardOn]}
          >
            <View style={s.lookupCardBody}>
              {!!icon && (
                <View style={[s.lookupIcon, on && { backgroundColor: '#ffffff' }]}>
                  <Icon source={icon(row)} size={20} color={c.blue} />
                </View>
              )}
              <View style={s.grow}>
                <Text style={s.lookupName}>{name}</Text>
                {rest.length > 0 && <Text style={s.helper}>{rest.join(' · ')}</Text>}
              </View>
              <Icon
                source={on ? 'check-circle' : 'circle-outline'}
                size={22}
                color={on ? c.blue : c.border}
              />
            </View>
          </TouchableRipple>
        );
      })}
      {query.data && !rows.length && (
        <Text style={s.helper}>
          {more
            ? 'Chưa có lựa chọn phù hợp ở trang này. Bạn có thể tải thêm.'
            : 'Không có lựa chọn phù hợp trong kết quả này.'}
        </Text>
      )}
      {last && more && (
        <Button compact disabled={query.fetching} onPress={next}>
          Tải thêm
        </Button>
      )}
    </View>
  );
}
