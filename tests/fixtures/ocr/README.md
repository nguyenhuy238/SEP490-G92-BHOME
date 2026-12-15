# Ảnh OCR tổng hợp

Đợt 28/11 bổ sung script `scripts/New-IdentityChipCameraLayout.ps1` và lệnh
`--generate-identity-chip-camera` trong `BHome.OcrSmoke`. Bộ này kiểm đủ 8 trường
mặt trước và ngày cấp mặt sau trên 7 điều kiện chụp mỗi mẫu; địa chỉ bắt đầu cạnh
nhãn rồi xuống dòng. Ảnh sinh vào `.tools/identity-chip-camera`, không lưu CCCD
thật. Xem [cách chạy, kết quả và giới hạn](../../../docs/testing/IDENTITY_OCR_CHIP_CAMERA_2026-11-28.md).

Các PNG được tạo bằng `scripts/New-SyntheticOcrFixtures.ps1` (Arial/Windows GDI+).
Không phải ảnh CCCD hoặc đồng hồ thật; không chứa danh tính có thật. Chuỗi 12 chữ số toàn 0
là dữ liệu kiểm thử, chỉ kiểm tra format và không chứng minh CCCD hợp lệ.

`identity-front.png`/`identity-back.png` là văn bản giả lập, không phải bố cục thẻ thật.

`identity-back-layout.png` bổ sung nhãn “Ngày, tháng, năm / Date, month, year” tách khỏi
ngày cấp, tương ứng biến thể nhãn mặt sau CCCD gắn chip. `identity-back-2024.png` bổ sung
nhãn ngày cấp và nơi cư trú của Căn cước 2024. Đây vẫn là văn bản tổng hợp, không phải
bản sao thiết kế thẻ, không kiểm chip/MRZ hay xác thực căn cước.

Meter OCR fixtures and training were retired on 2026-12-10. The remaining images are synthetic identity OCR fixtures only. Smoke tests compare exact expected identity fields and fail on mismatch; do not tune expected labels to model output.

`identity-smoke.json` chạy riêng sáu mẫu CCCD tổng hợp qua engine và deadline thật:

```powershell
dotnet run --project tools/BHome.OcrSmoke -c Release -- .tools/ocr-models --evaluate tests/fixtures/ocr/identity-smoke.json
```

Lệnh trả mã lỗi nếu thiếu trường kỳ vọng hoặc OCR timeout. Không dùng ảnh CCCD thật.
Xem [đợt sửa staging 27/11/2026](../../../docs/testing/IDENTITY_OCR_STAGING_2026-11-27.md).

`identity-chip/manifest.json` bổ sung bố cục tổng hợp có nền, nhãn song ngữ,
chữ lớn và chuỗi giống MRZ. Hai mẫu dương kiểm đủ số/tên/ngày sinh hoặc ngày cấp;
một mẫu chỉ có nhãn phải trả fallback. Sinh ảnh trên Windows bằng
`scripts/New-IdentityChipFixtures.ps1`. Không có danh tính, chân dung hoặc vân tay thật.
Chạy bằng `BHome.OcrSmoke <model-directory> --evaluate tests/fixtures/ocr/identity-chip/manifest.json`.
Xem [kết quả và giới hạn](../../../docs/testing/IDENTITY_OCR_CHIP_LAYOUT_2026-11-27.md).

Tool `--generate-identity-challenges <fixture-root> <output>` sinh bộ suy giảm chất
lượng từ `identity-chip`; `--generate-identity-validation` sinh các tổ hợp góc/blur
bổ sung. Các ảnh sinh để trong `.tools`, không dùng ảnh danh tính thật. Đây là nhiều
biến thể của cùng bố cục, không phải nhiều người/CCCD độc lập.
Xem [đợt cải thiện ảnh chụp](../../../docs/testing/IDENTITY_OCR_CAPTURE_ROBUSTNESS_2026-11-27.md).
