import React from 'react';
import { Image, View } from 'react-native';
import { Button, Icon, Text } from 'react-native-paper';
import { colors as c } from '../theme/theme';
import { MeterGuideReview, MeterRoiReview } from './MeterRoiReview';
import type { MeterGuideSource, MeterProfile, MeterRoi } from '../lib/meterRoi';

// Presentation only: permissions, capture, temporary files and upload stay in CameraCapture.
export function MeterCameraView({
  camera,
  preview,
  step,
  compact = false,
  captureInstruction,
  label,
  disabled,
  working,
  ready,
  requestingPermission,
  error,
  onOpen,
  onTake,
  onClose,
  onUse,
  onRetake,
  onUseDemo,
  onGallery,
  roiEnabled,
  roiRequired = false,
  guideOnly = false,
  guideProfile,
  guideSource,
  guideReviewKey,
  roi,
  onRoiChange,
}: {
  camera: React.ReactNode;
  preview: string;
  step: number;
  compact?: boolean;
  captureInstruction?: string;
  label: string;
  disabled: boolean;
  working: boolean;
  ready: boolean;
  requestingPermission: boolean;
  error: string;
  onOpen: () => void;
  onTake: () => void;
  onClose: () => void;
  onUse: () => void;
  onRetake: () => void;
  onUseDemo?: () => void;
  onGallery?: () => void;
  roiEnabled?: boolean;
  roiRequired?: boolean;
  guideOnly?: boolean;
  guideProfile?: MeterProfile;
  guideSource?: MeterGuideSource;
  guideReviewKey?: number;
  roi?: MeterRoi;
  onRoiChange?: (roi?: MeterRoi) => void;
}) {
  const blocked = disabled || working || requestingPermission;
  return (
    <View style={{ gap: compact ? 8 : 12 }}>
      {camera ? (
        <>
          <Text variant="bodySmall" style={{ color: c.muted }}>
            {captureInstruction ??
              'Chụp riêng một công tơ, giữ rõ toàn bộ dãy số và đơn vị kWh hoặc m³. Tránh lóa, bóng và mất chữ số; không cắt sát ô số.'}
          </Text>
          <View
            style={{
              width: '100%',
              borderRadius: 12,
              overflow: 'hidden',
              backgroundColor: c.ink,
            }}
          >
            {camera}
          </View>
          <Button
            mode="contained"
            contentStyle={{ minHeight: 48 }}
            disabled={blocked || !ready}
            onPress={onTake}
          >
            Chụp ảnh
          </Button>
          <Button disabled={blocked} onPress={onClose}>
            Đóng camera
          </Button>
        </>
      ) : preview ? (
        <>
          {step === 1 && guideOnly && guideProfile && guideSource && onRoiChange ? (
            <MeterGuideReview
              key={guideReviewKey}
              uri={preview}
              height={compact ? 210 : 260}
              profile={guideProfile}
              source={guideSource}
              onChange={onRoiChange}
            />
          ) : step === 1 && !guideOnly && roiEnabled && onRoiChange ? (
            <MeterRoiReview
              key={preview}
              uri={preview}
              height={compact ? 210 : 260}
              disabled={blocked}
              roi={roi}
              required={roiRequired}
              onChange={onRoiChange}
            />
          ) : (
            <Image
              accessibilityLabel="Ảnh công tơ đã chụp"
              source={{ uri: preview }}
              resizeMode="contain"
              style={{
                width: '100%',
                height: step === 1 ? (compact ? 210 : 260) : compact ? 126 : 150,
                borderRadius: 12,
                backgroundColor: c.soft,
              }}
            />
          )}
          {step === 1 && (
            <>
              <Button
                mode="contained"
                contentStyle={{ minHeight: 48 }}
                disabled={blocked || ((guideOnly || roiRequired) && !roi)}
                onPress={onUse}
              >
                {guideOnly
                  ? 'OCR vùng trong khung'
                  : roiRequired
                    ? 'OCR vùng đã chọn'
                    : 'Dùng ảnh này'}
              </Button>
              <Button
                mode="outlined"
                contentStyle={{ minHeight: 48 }}
                disabled={blocked}
                onPress={onRetake}
              >
                Chụp lại
              </Button>
            </>
          )}
          {step === 2 && (
            <Button disabled={blocked} onPress={onRetake}>
              Chụp lại
            </Button>
          )}
        </>
      ) : (
        <>
          <View
            style={{
              minHeight: compact ? 104 : 150,
              borderRadius: 12,
              backgroundColor: c.soft,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
          >
            <Icon source="camera-outline" size={compact ? 28 : 36} color={c.muted} />
            <Text variant={compact ? 'bodySmall' : 'bodyMedium'} style={{ color: c.muted }}>
              Chưa có ảnh công tơ
            </Text>
          </View>
          <Button
            mode="contained"
            icon="camera-outline"
            contentStyle={{ minHeight: 48 }}
            loading={requestingPermission}
            disabled={blocked}
            onPress={onOpen}
          >
            {label}
          </Button>
        </>
      )}
      {onUseDemo && !preview && (
        <View style={{ gap: 4 }}>
          <Button mode="outlined" disabled={blocked} onPress={onUseDemo}>
            Tạo ảnh mẫu
          </Button>
          <Text variant="bodySmall" style={{ color: c.muted }}>
            Chỉ kiểm thử trên web local. Ảnh mẫu có dấu DEMO, không phải ảnh công tơ thực tế.
          </Text>
        </View>
      )}
      {onGallery && !camera && (
        <Button mode="outlined" disabled={blocked} onPress={onGallery}>
          Chọn ảnh công tơ
        </Button>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: c.red }}>
          {error}
        </Text>
      )}
    </View>
  );
}
