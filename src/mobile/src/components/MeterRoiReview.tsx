import React, { useEffect, useMemo, useState } from 'react';
import { Image, Platform, Pressable, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import {
  containedImage,
  imagePoint,
  selectedRegion,
  meterGuideRegion,
  validImageSize,
  type MeterGuideSource,
  type MeterProfile,
  type MeterRoi,
  type Point,
  type Size,
} from '../lib/meterRoi';

// Fixed frame for OCR Lab. No press target or manual selection; map from the
// actual upright prepared JPEG dimensions, then show that exact region on contain.
export function MeterGuideReview({
  uri,
  height,
  profile,
  source,
  onChange,
}: {
  uri: string;
  height: number;
  profile: MeterProfile;
  source: MeterGuideSource;
  onChange: (roi?: MeterRoi) => void;
}) {
  const [view, setView] = useState<Size>({ width: 0, height: 0 });
  const [image, setImage] = useState<Size>({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);
  const bounds = containedImage(view, image);
  const visible = !!bounds;
  const roi = useMemo(
    () => (visible && !failed ? meterGuideRegion(profile, image, source) : undefined),
    [visible, failed, profile, image, source],
  );
  useEffect(() => {
    onChange(roi);
  }, [roi, onChange]);
  const loaded = (size: Size) => {
    if (validImageSize(size)) setImage(size);
    else setFailed(true);
  };
  return (
    <View style={{ gap: 6 }}>
      <View
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setView({ width, height });
        }}
        accessibilityLabel="Khung chỉ số cố định trên ảnh"
        style={{
          width: '100%',
          height,
          backgroundColor: '#172b4d',
          borderRadius: 12,
          overflow: 'hidden',
        }}
      >
        <Image
          accessibilityLabel="Ảnh công tơ đã chụp"
          source={{ uri }}
          resizeMode="contain"
          onLoad={(event) => {
            if (Platform.OS === 'web') {
              // RN Web's onLoad source size can be absent; read the decoded JPEG.
              Image.getSize(
                uri,
                (width, height) => loaded({ width, height }),
                () => setFailed(true),
              );
            } else {
              const { width, height } = event.nativeEvent.source;
              loaded({ width, height });
            }
          }}
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%' }}
        />
        {bounds && roi && (
          <View
            pointerEvents="none"
            accessibilityLabel="Vùng OCR trong khung xanh"
            style={{
              position: 'absolute',
              borderWidth: 2,
              borderColor: '#45e6ad',
              left: bounds.x + roi.x * bounds.width,
              top: bounds.y + roi.y * bounds.height,
              width: roi.width * bounds.width,
              height: roi.height * bounds.height,
            }}
          />
        )}
      </View>
      <Text variant="bodySmall">
        {roi
          ? 'Chỉ nhận diện trong khung xanh. Nếu dãy số nằm ngoài khung, hãy chụp lại hoặc chọn ảnh khác.'
          : failed || visible
            ? 'Không xác định được khung chỉ số. Hãy chụp lại hoặc chọn ảnh khác.'
            : 'Đang xác định khung chỉ số trên ảnh…'}
      </Text>
    </View>
  );
}

// Coordinates belong to the actual prepared JPEG displayed with contain, never the camera preview.
export function MeterRoiReview({
  uri,
  height,
  disabled,
  roi,
  required = false,
  onChange,
}: {
  uri: string;
  height: number;
  disabled: boolean;
  roi?: MeterRoi;
  required?: boolean;
  onChange: (roi?: MeterRoi) => void;
}) {
  const [view, setView] = useState<Size>({ width: 0, height: 0 });
  const [image, setImage] = useState<Size>({ width: 0, height: 0 });
  const [first, setFirst] = useState<Point>();
  const [message, setMessage] = useState('');
  const bounds = containedImage(view, image);
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityLabel="Chọn hai góc vùng chỉ số OCR trên ảnh"
        disabled={disabled || !bounds}
        onLayout={(event) => setView(event.nativeEvent.layout)}
        onPress={(event) => {
          if (!bounds) return;
          const point = imagePoint(
            { x: event.nativeEvent.locationX, y: event.nativeEvent.locationY },
            bounds,
          );
          if (!point) {
            setMessage('Chạm vào phần ảnh, không chọn vùng viền trống.');
            return;
          }
          if (!first) {
            setFirst(point);
            onChange(undefined);
            setMessage('Chạm vào góc đối diện.');
            return;
          }
          const region = selectedRegion(first, point);
          if (!region) {
            setMessage('Vùng quá nhỏ. Chọn góc đối diện xa hơn.');
            return;
          }
          onChange(region);
          setFirst(undefined);
          setMessage('Đã chọn vùng OCR.');
        }}
        style={{
          width: '100%',
          height,
          backgroundColor: '#172b4d',
          borderRadius: 12,
          overflow: 'hidden',
        }}
      >
        <View
          pointerEvents="none"
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        >
          <Image
            accessibilityLabel="Ảnh công tơ đã chụp"
            source={{ uri }}
            resizeMode="contain"
            onLoad={(event) => {
              if (Platform.OS === 'web') {
                Image.getSize(
                  uri,
                  (width, height) => setImage({ width, height }),
                  () =>
                    setMessage(
                      required
                        ? 'Không xác định được kích thước ảnh. Hãy chụp lại.'
                        : 'Không xác định được kích thước ảnh. Có thể OCR toàn ảnh.',
                    ),
                );
              } else setImage(event.nativeEvent.source);
            }}
            style={{ width: '100%', height: '100%' }}
          />
          {bounds && roi && (
            <View
              style={{
                position: 'absolute',
                borderWidth: 2,
                borderColor: '#45e6ad',
                left: bounds.x + roi.x * bounds.width,
                top: bounds.y + roi.y * bounds.height,
                width: roi.width * bounds.width,
                height: roi.height * bounds.height,
              }}
            />
          )}
          {bounds && first && (
            <View
              style={{
                position: 'absolute',
                backgroundColor: '#45e6ad',
                width: 8,
                height: 8,
                borderRadius: 4,
                left: bounds.x + first.x * bounds.width - 4,
                top: bounds.y + first.y * bounds.height - 4,
              }}
            />
          )}
        </View>
      </Pressable>
      <Text variant="bodySmall">
        {required
          ? 'Chạm hai góc đối diện để khoanh sát toàn bộ dãy chỉ số. Chỉ vùng này được OCR; không chọn số seri hoặc chữ ngoài chỉ số.'
          : 'Chạm hai góc đối diện để khoanh toàn bộ dãy số và đơn vị. Nếu không chọn vùng, OCR dùng toàn ảnh.'}
      </Text>
      {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
      {(roi || first) && (
        <Button
          disabled={disabled}
          onPress={() => {
            onChange(undefined);
            setFirst(undefined);
            setMessage(required ? 'Hãy chọn lại vùng chỉ số.' : 'OCR sẽ dùng toàn ảnh.');
          }}
        >
          Bỏ vùng chọn
        </Button>
      )}
    </View>
  );
}
