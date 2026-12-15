# Sửa inventory backend của CI #462

## Nguyên nhân và phạm vi

Yêu cầu: sửa các bước CI thất bại và chạy lại kiểm tra. Run
[`46337966896`](https://github.com/nguyenhuy238/SEP490-G92-BHOME/actions/runs/46337966896)
trên commit `158405700f9ddf872574c706c9159dd10028cc71` có unit test, format,
frontend và cả bốn integration shard thành công. Job `backend` thất bại ở
`Require evidence for all backend test assemblies`; `ci-quality-gate` thất bại
theo phụ thuộc, còn release bị bỏ qua. Cảnh báo Node.js 20 không phải lỗi gây dừng.

Commit `ddeaf628` thêm tham số tùy chọn `earlyTermination` vào
`ContractLifecycleApiTests.TenantAcceptedVerifiedMoveOutQuotePostsOnlyNetMoneyAndSePaySettlesOnce`.
xUnit thay cả display identity và test ID của ba dòng cũ, nhưng inventory vẫn giữ
định danh trước thay đổi. Đã tái hiện đúng lỗi với artifact
`backend-trx-attempt-1` của run #462 và inventory cũ.

Truy vết: yêu cầu sửa CI → quy tắc chất lượng AGENTS.md §9–10 → inventory và
verifier backend. Các test được bảo vệ thuộc BF-03/BF-06, UC-19/UC-22–25,
GBR-10, theo [tài liệu quyết toán hiện tại](../api/MOVE_OUT_TENANT_SETTLEMENT.md).
Thay đổi này chỉ sửa bằng chứng kiểm thử, không thay chính sách nghiệp vụ.

## Đối chiếu định danh đã rà soát

Cả bốn dòng dưới đều `Passed` trong TRX của run #462. Ba dòng cũ giữ cùng
`proposedFee`, `expectedStatus`, `expectedAmount`, `recoverPreviousConsent=False`
và bổ sung `earlyTermination=False`.

| proposedFee / expectedStatus / expectedAmount    | Test ID cũ                             | Test ID hiện tại                       |
| ------------------------------------------------ | -------------------------------------- | -------------------------------------- |
| 3500000 / Payable / 500000                       | `f260e99a-808c-223c-8c69-7922036357b7` | `32f51b6e-3186-ad38-5e73-b8903fd0f204` |
| 2800000 / RefundEligible / 200000                | `7c14e372-df8b-cd19-b7d0-b1f55aa340ec` | `3c41133a-1a68-3fae-69ee-74502fec700e` |
| 3000000 / Settled / 0                            | `f27ab39e-9cb3-34e3-50ca-3a9326712aeb` | `2bffefbf-675c-114b-8a77-cb556edac9ac` |
| 655000 / Payable / 655000, earlyTermination=True | Dòng mới                               | `1c1c8ece-f938-2bdc-7d24-fffe3d0d56ae` |

Chỉ thay ba nhóm identity tương ứng và bổ sung dòng mới; số ca integration trong
baseline tăng từ 1604 lên 1605. Không tạo lại toàn bộ baseline từ TRX, không đổi
verifier, danh sách skip hay workflow. Discovery hiện tại vẫn bắt buộc mọi ca mới
phải chạy, ngoài baseline tối thiểu đã commit.

Bổ sung regression trong `tests/deployment/test_backend_trx.py` để kiểm tra đủ
bốn định danh đã đo; bỏ bất kỳ dòng nào hoặc thay ID đều bị từ chối. Regression
này thất bại với inventory cũ và thành công sau sửa.

## Kiểm chứng đã thực hiện

- `Verify-BackendTrx.py` với artifact #462, `--integration-shards 4` và discovery
  cùng run: PASS sau sửa, tái hiện `missing test identity` trước sửa.
- Kết quả trong artifact được xác minh: Application 842 pass, DigitalSigning 41
  pass, Domain 118 pass, Infrastructure 278 pass, Integration 1680 pass / 32 skip
  thuộc allowlist hiện có. Đây là xác minh lại kết quả CI, không phải chạy mới
  các test .NET ở máy local.
- `Verify-StagingRegressions.py` trên cùng artifact: PASS, 26 nhóm bắt buộc.
- `python -m unittest discover -s tests/deployment -p test_backend_trx.py -v`:
  PASS, 13 test, gồm ca mới và kiểm tra thiếu/đổi ID.
- Toàn bộ `test_backend*.py`: PASS, 19 test; hai bộ Node kiểm tra scope/gate và
  ranh giới backend CI: PASS, 5 test.
- `dotnet build src/backend/BHome.sln -c Release --no-restore`: PASS, không
  warning/error. Prettier trên JSON và tài liệu thay đổi, `git diff --check`: PASS.

Kết quả workflow chạy mới được ghi nhận trực tiếp trên GitHub; re-run run cũ
luôn checkout commit cũ nên tự nó không nhận bản sửa inventory.
