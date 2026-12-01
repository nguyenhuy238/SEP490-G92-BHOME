import React, { useState } from 'react';
import { Image, Platform, Pressable, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import {
  containedImage,
  imagePoint,
  selectedRegion,
  type MeterRoi,
  type Point,
  type Size,
} from '../lib/meterRoi';

// Coordinates belong to the actual prepared JPEG displayed with contain, never the camera preview.
export function MeterRoiReview({
  uri,
  height,
  disabled,
  roi,
  onChange,
}: {
  uri: string;
  height: number;
  disabled: boolean;
  roi?: MeterRoi;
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
                  () => setMessage('Không xác định được kích thước ảnh. Có thể OCR toàn ảnh.'),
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
        Chạm hai góc đối diện để khoanh toàn bộ dãy số và đơn vị. Nếu không chọn vùng, OCR dùng toàn
        ảnh.
      </Text>
      {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
      {(roi || first) && (
        <Button
          disabled={disabled}
          onPress={() => {
            onChange(undefined);
            setFirst(undefined);
            setMessage('OCR sẽ dùng toàn ảnh.');
          }}
        >
          Bỏ vùng chọn
        </Button>
      )}
    </View>
  );
}
