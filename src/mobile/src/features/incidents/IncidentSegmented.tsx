import React from 'react';
import { ScrollView, View } from 'react-native';
import { Text, TouchableRipple } from 'react-native-paper';
import { colors as c } from '../../theme/theme';

export interface IncidentSegment {
  id: string;
  // Tên đầy đủ cho trợ năng; nhãn hiển thị có thể ngắn hơn để vừa một hàng.
  label: string;
  short?: string;
  count?: number;
  urgent?: boolean;
}

// Thanh chọn chia đều chiều ngang (không cuộn ngang, không bị cắt chữ).
// "primary": khối nền xám, mục đang chọn nổi trắng. "sub": gạch chân, có số đếm.
export function IncidentSegmented({
  tabs,
  selected,
  onChange,
  accessibilityLabel,
  variant = 'primary',
}: {
  tabs: readonly IncidentSegment[];
  selected: string;
  onChange: (id: string) => void;
  accessibilityLabel: string;
  variant?: 'primary' | 'sub';
}) {
  const primary = variant === 'primary';
  const Rail = primary ? View : ScrollView;
  return (
    <Rail
      {...(primary
        ? {}
        : {
            horizontal: true,
            showsHorizontalScrollIndicator: false,
            contentContainerStyle: { flexDirection: 'row' as const, gap: 4, paddingRight: 8 },
          })}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={
        primary
          ? {
              flexDirection: 'row',
              backgroundColor: '#e9edf7',
              borderRadius: 12,
              padding: 4,
              gap: 4,
            }
          : { flexGrow: 0, borderBottomWidth: 1, borderBottomColor: c.border }
      }
    >
      {tabs.map((tab) => {
        const active = selected === tab.id;
        return (
          <TouchableRipple
            key={tab.id}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(tab.id)}
            style={[
              primary
                ? {
                    flex: 1,
                    minWidth: 0,
                    minHeight: 42,
                    justifyContent: 'center',
                    alignItems: 'center',
                    paddingHorizontal: 4,
                  }
                : {
                    minHeight: 44,
                    justifyContent: 'center',
                    alignItems: 'center',
                    paddingHorizontal: 14,
                  },
              primary
                ? {
                    borderRadius: 9,
                    backgroundColor: active ? c.white : 'transparent',
                    elevation: active ? 1 : 0,
                    shadowColor: '#000',
                    shadowOpacity: active ? 0.08 : 0,
                    shadowRadius: 3,
                    shadowOffset: { width: 0, height: 1 },
                  }
                : {
                    borderBottomWidth: 3,
                    borderBottomColor: active ? c.primary : 'transparent',
                    marginBottom: -1,
                  },
            ]}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                maxWidth: '100%',
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  flexShrink: primary ? 1 : 0,
                  fontSize: primary ? 14 : 15,
                  color: active ? c.primary : c.muted,
                  fontWeight: active ? '700' : '500',
                }}
              >
                {tab.short ?? tab.label}
              </Text>
              {tab.count != null && (
                <View
                  style={{
                    minWidth: 18,
                    paddingHorizontal: 5,
                    height: 18,
                    borderRadius: 9,
                    flexShrink: 0,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor:
                      tab.urgent && tab.count > 0 ? c.red : active ? c.primary : '#e3e7f0',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      lineHeight: 14,
                      fontWeight: '700',
                      color: (tab.urgent && tab.count > 0) || active ? c.white : c.muted,
                    }}
                  >
                    {tab.count}
                  </Text>
                </View>
              )}
            </View>
          </TouchableRipple>
        );
      })}
    </Rail>
  );
}
