using System.Globalization;
using System.Text;
using BHome.Application.Ocr;

namespace BHome.Application.UnitTests.Ocr;

public sealed class OcrParserTests
{
    [Theory]
    [InlineData("7")]
    [InlineData("1")]
    [InlineData("|")]
    public void BlurredBilingualSeparatorCannotTurnAnEmptyAddressLabelIntoAValue(string separator)
    {
        var label = $"Nơi thường trú {separator} Place of residence:";
        var empty = OcrFieldParser.Parse(new([new(label, .99f)], "synthetic", []), OcrDocumentKind.IdentityFront);
        Assert.True(empty.IsFallback);
        Assert.False(empty.ProposedFields.ContainsKey("residentialAddress"));
        var populated = OcrFieldParser.Parse(new([new(label + " 7 Thôn Mẫu", .99f)], "synthetic", []), OcrDocumentKind.IdentityFront);
        Assert.Equal("7 Thôn Mẫu", populated.ProposedFields["residentialAddress"]);
    }

    [Fact]
    public void ChipCardDateCanBeSeparatedFromItsLabelByBilingualWhitespace()
    {
        OcrLine[] lines = [
            new("Ngày sinh / Date of birth:", .99f) { Bounds = new(354, 454, 256, 29) },
            new("12/03/2001", .98f) { Bounds = new(840, 442, 180, 38) },
            new("Giới tính / Sex: Nam", .99f) { Bounds = new(354, 507, 300, 35) }
        ];
        var proposal = OcrFieldParser.Parse(new(lines, "synthetic", []), OcrDocumentKind.IdentityFront);
        Assert.Equal("2001-03-12", proposal.ProposedFields["dateOfBirth"]);
        Assert.Equal(.98f, proposal.Confidence["dateOfBirth"]);
        // Another field between the label and the date is still a barrier.
        lines[2] = lines[2] with { Bounds = new(650, 450, 160, 35) };
        Assert.False(OcrFieldParser.Parse(new(lines, "synthetic", []), OcrDocumentKind.IdentityFront)
            .ProposedFields.ContainsKey("dateOfBirth"));
    }

    [Fact]
    public void ChipCardResidenceWrapsFromInlineValueBackToTheLabelMargin()
    {
        OcrLine[] lines = [
            new("Quê quán / Place of origin:", .99f) { Bounds = new(350, 565, 275, 29) },
            new("Xã Giả Lập, Huyện Mô Phỏng", .98f) { Bounds = new(350, 597, 478, 40) },
            new("Nơi thường trú / Place of residence:", .97f) { Bounds = new(350, 642, 368, 29) },
            new("Thôn Thử", .96f) { Bounds = new(877, 628, 163, 41) },
            new("Xã Kiểm Thử, Tỉnh Giả Lập", .95f) { Bounds = new(350, 687, 438, 42) },
            new("Có giá trị đến: 12/03/2031", .99f) { Bounds = new(22, 670, 270, 28) }
        ];
        var proposal = OcrFieldParser.Parse(new(lines, "synthetic", []), OcrDocumentKind.IdentityFront);
        Assert.Equal("Xã Giả Lập, Huyện Mô Phỏng", proposal.ProposedFields["placeOfOrigin"]);
        Assert.Equal("Thôn Thử Xã Kiểm Thử, Tỉnh Giả Lập", proposal.ProposedFields["residentialAddress"]);
        Assert.Equal(.95f, proposal.Confidence["residentialAddress"]);
        Assert.Equal("2031-03-12", proposal.ProposedFields["dateOfExpiry"]);
        lines[4] = lines[4] with { Bounds = new(1200, 687, 438, 42) };
        Assert.Equal("Thôn Thử", OcrFieldParser.Parse(new(lines, "synthetic", []), OcrDocumentKind.IdentityFront)
            .ProposedFields["residentialAddress"]);
    }

    [Fact]
    public void ADateMayFollowABilingualLabelAcrossPrintedWhitespaceButNotAcrossAnotherField()
    {
        OcrLine label = new("Ngày, tháng, năm / Date, month, year:", .99f) { Bounds = new(55, 235, 367, 28) };
        OcrLine value = new("01/07/2024", .97f) { Bounds = new(567, 230, 167, 34) };
        var result = OcrFieldParser.Parse(new([label, value], "synthetic", []), OcrDocumentKind.IdentityBack);
        Assert.Equal("2024-07-01", result.ProposedFields["dateOfIssue"]);
        OcrLine otherLabel = new("Có giá trị đến:", .99f) { Bounds = new(435, 233, 120, 28) };
        result = OcrFieldParser.Parse(new([label, otherLabel, value], "synthetic", []), OcrDocumentKind.IdentityBack);
        Assert.False(result.ProposedFields.ContainsKey("dateOfIssue"));
        Assert.Equal("2024-07-01", result.ProposedFields["dateOfExpiry"]);
    }

    [Theory]
    [InlineData("Ngày sinh / Date of birth: 01 / 02 / 2000", OcrDocumentKind.IdentityFront, "dateOfBirth", "2000-02-01")]
    [InlineData("Ngày, tháng, năm / Date, month, year: 01 . 07 . 2024", OcrDocumentKind.IdentityBack, "dateOfIssue", "2024-07-01")]
    public void ObservedSpacesAroundDateSeparatorsAreAccepted(string text, OcrDocumentKind kind, string key, string expected)
    {
        var result = Parse(kind, text);
        Assert.Equal(expected, result.ProposedFields[key]);
        Assert.True(result.RequiresConfirmation);
    }

    [Fact]
    public void IssueDateUsesNearbyGeometryEvenWhenOtherColumnsInterruptReadingOrder()
    {
        OcrLine[] lines = [
            new("Ngày, tháng, năm / Date, month, year", .99f) { Bounds = new(30, 100, 450, 24) },
            new("Left index finger", .99f) { Bounds = new(800, 100, 200, 24) },
            new("Right index finger", .99f) { Bounds = new(1100, 100, 200, 24) },
            new("CO QUAN GIA LAP", .99f) { Bounds = new(30, 220, 400, 24) },
            new("01/07/2024", .95f) { Bounds = new(490, 100, 180, 30) }
        ];
        var result = OcrFieldParser.Parse(new(lines, "synthetic", []), OcrDocumentKind.IdentityBack);
        Assert.Equal("2024-07-01", result.ProposedFields["dateOfIssue"]);
        Assert.Equal(.95f, result.Confidence["dateOfIssue"]);
        lines[4] = lines[4] with { Bounds = new(1100, 500, 180, 30) };
        Assert.False(OcrFieldParser.Parse(new(lines, "synthetic", []), OcrDocumentKind.IdentityBack)
            .ProposedFields.ContainsKey("dateOfIssue"));
    }

    [Fact]
    public void PartialTextWithoutIdentityFieldsReportsTimeoutNotUnsupportedLayout()
    {
        var result = OcrFieldParser.Parse(new([new("BACKGROUND TEST TEXT", .99f)], "synthetic", ["ocr_partial"]), OcrDocumentKind.IdentityFront);
        Assert.True(result.IsFallback);
        Assert.Empty(result.ProposedFields);
        Assert.DoesNotContain("ocr_partial", result.Warnings);
        Assert.Contains("ocr_timeout", result.Warnings);
        Assert.DoesNotContain("unsupported_or_unreadable_layout", result.Warnings);
    }

    [Fact]
    public void PartialIdentityKeepsOnlyObservedFieldsAndRequiresConfirmation()
    {
        var result = OcrFieldParser.Parse(new([new("Số: 000000000000", .99f)], "synthetic", ["ocr_partial"]), OcrDocumentKind.IdentityFront);
        Assert.False(result.IsFallback);
        Assert.Equal("000000000000", result.ProposedFields["citizenIdentityNumber"]);
        Assert.Contains("ocr_partial", result.Warnings);
        Assert.Contains("fullName", result.MissingFields);
        Assert.Contains("dateOfBirth", result.MissingFields);
        Assert.True(result.RequiresConfirmation);
    }

    [Fact]
    public void FrontFieldsOnOneRowDoNotSwallowAnotherLabel()
    {
        var result = Parse(OcrDocumentKind.IdentityFront,
            "Giới tính / Sex: Nữ   Quốc tịch / Nationality: Việt Nam",
            "Ngày sinh: 01/02/2000   Có giá trị đến: 01/02/2040");
        Assert.Equal("Nữ", result.ProposedFields["gender"]);
        Assert.Equal("Việt Nam", result.ProposedFields["nationality"]);
        Assert.Equal("2000-02-01", result.ProposedFields["dateOfBirth"]);
        Assert.Equal("2040-02-01", result.ProposedFields["dateOfExpiry"]);
    }

    [Theory]
    [InlineData(OcrDocumentKind.IdentityFront)]
    [InlineData(OcrDocumentKind.IdentityBack)]
    public void IdentityAddressUsesContinuationRowsAndStopsAtTheNextField(OcrDocumentKind kind)
    {
        OcrLine[] lines = [
            new("Nơi cư trú / Place of residence:", .96f) { Bounds = new(30, 100, 300, 20) },
            new("THÔN GIẢ LẬP", .94f) { Bounds = new(30, 130, 150, 20) },
            new("XÃ KIỂM THỬ, TỈNH MÔ PHỎNG", .91f) { Bounds = new(30, 160, 290, 20) },
            new("Ngày cấp: 01/02/2024", .99f) { Bounds = new(30, 200, 280, 20) }
        ];
        var result = OcrFieldParser.Parse(new(lines, "synthetic", []), kind);
        Assert.Equal("THÔN GIẢ LẬP XÃ KIỂM THỬ, TỈNH MÔ PHỎNG", result.ProposedFields["residentialAddress"]);
        Assert.Equal(.91f, result.Confidence["residentialAddress"]);
        Assert.Equal("2024-02-01", result.ProposedFields["dateOfIssue"]);
    }

    [Fact]
    public void IdentityLabelsDoNotBorrowValuesFromAnUnrelatedColumn()
    {
        OcrLine[] lines = [new("Họ và tên:", .99f) { Bounds = new(20, 30, 180, 20) },
            new("VIỆT NAM", .99f) { Bounds = new(650, 30, 150, 20) },
            new("NGƯỜI KIỂM THỬ", .97f) { Bounds = new(20, 60, 250, 20) }];
        var result = OcrFieldParser.Parse(new(lines, "synthetic", []), OcrDocumentKind.IdentityFront);
        Assert.Equal("NGƯỜI KIỂM THỬ", result.ProposedFields["fullName"]);
    }

    [Fact]
    public void BackAddressDoesNotAppendMrzOrFingerprintBoilerplate()
    {
        OcrLine[] lines = [new("Nơi cư trú: ĐỊA CHỈ GIẢ LẬP", .99f) { Bounds = new(20, 20, 300, 20) },
            new("IDVNM000000000000<<<<<<<<<<<<", .99f) { Bounds = new(20, 50, 300, 20) }];
        var result = OcrFieldParser.Parse(new(lines, "synthetic", []), OcrDocumentKind.IdentityBack);
        Assert.Equal("ĐỊA CHỈ GIẢ LẬP", result.ProposedFields["residentialAddress"]);
    }

    [Fact]
    public void AddressWithoutAValueCannotBorrowMrzAndNameCannotBorrowAnUnlabelledDate()
    {
        var address = Parse(OcrDocumentKind.IdentityBack, "Nơi cư trú:", "IDVNM000000000000<<<<<<<<<<<<");
        Assert.False(address.ProposedFields.ContainsKey("residentialAddress"));
        var name = Parse(OcrDocumentKind.IdentityFront, "Họ và tên:", "01/02/2000");
        Assert.False(name.ProposedFields.ContainsKey("fullName"));
        Assert.Contains("invalid_fullName", name.Warnings);
    }

    private static OcrProposal Parse(OcrDocumentKind kind, params string[] lines)
        => OcrFieldParser.Parse(new OcrText(lines.Select(x => new OcrLine(x, .96f)).ToArray(), "synthetic", []), kind);

    [Fact]
    public void VietnameseFieldsAndValidDatesAreProposalsRequiringConfirmation()
    {
        var result = Parse(OcrDocumentKind.IdentityFront, "Số: 000000000000",
            "Họ và tên / Full name: NGƯỜI KIỂM THỬ".Normalize(NormalizationForm.FormD),
            "Ngày sinh / Date of birth: 29/02/2000", "Nơi thường trú: ĐỊA CHỈ GIẢ LẬP");
        Assert.Equal("NGƯỜI KIỂM THỬ", result.ProposedFields["fullName"]);
        Assert.Equal("2000-02-29", result.ProposedFields["dateOfBirth"]);
        Assert.Equal("ĐỊA CHỈ GIẢ LẬP", result.ProposedFields["residentialAddress"]);
        Assert.Empty(result.MissingFields);
        Assert.True(result.RequiresConfirmation);
        Assert.True(result.ManualEntryAvailable);
        Assert.DoesNotContain("000000000000", result.ToString());
    }

    [Fact]
    public void MissingConflictingAndInvalidFieldsAreNotInvented()
    {
        var result = Parse(OcrDocumentKind.IdentityFront, "000000000000", "111111111111",
            "Ngày sinh: 31/02/2000", "Họ và tên:", "Quốc tịch:");
        Assert.Empty(result.ProposedFields);
        Assert.Contains("conflicting_identity_numbers", result.Warnings);
        Assert.Contains("invalid_dateOfBirth", result.Warnings);
        Assert.Contains("fullName", result.MissingFields);
        Assert.True(result.IsFallback);
    }

    [Theory]
    [InlineData("Ngày, tháng, năm / Date, month, year: 1/2/2020")]
    [InlineData("Ngay cap: 01-02-2020")]
    [InlineData("Ngày cấp", "/ Date of issue", "01.02.2020")]
    public void BackIssueDateSupportsPrintedAndSplitBilingualLabels(params string[] lines)
    {
        var result = Parse(OcrDocumentKind.IdentityBack, lines);
        Assert.Equal("2020-02-01", result.ProposedFields["dateOfIssue"]);
        Assert.DoesNotContain("unsupported_or_unreadable_layout", result.Warnings);
        Assert.True(result.RequiresConfirmation);
    }

    [Fact]
    public void BackIssuePlaceIsReadOnlyFromAnExplicitLabel()
    {
        var result = Parse(OcrDocumentKind.IdentityBack, "Nơi cấp / Place of issue:", "CƠ QUAN GIẢ LẬP");
        Assert.Equal("CƠ QUAN GIẢ LẬP", result.ProposedFields["placeOfIssue"]);
        Assert.Empty(Parse(OcrDocumentKind.IdentityBack, "01/02/2020", "CƠ QUAN GIẢ LẬP").ProposedFields);
    }

    [Fact]
    public void ConflictingIssueDatesCannotBeRestoredByARepeatedThirdLabel()
    {
        var result = Parse(OcrDocumentKind.IdentityBack, "Ngày cấp: 01/02/2020", "Date of issue: 02/02/2020",
            "Ngày cấp: 01/02/2020");
        Assert.False(result.ProposedFields.ContainsKey("dateOfIssue"));
        Assert.Contains("conflicting_dateOfIssue", result.Warnings);
    }

    [Theory]
    [InlineData("Ngày cấp / Date of issue: 01/07/2024", "2024-07-01")]
    [InlineData("Ngày, tháng, năm / Date, month, year: 01/02/2021", "2021-02-01")]
    public void BothCardGenerationsUseObservedIssueDates(string line, string expected)
        => Assert.Equal(expected, Parse(OcrDocumentKind.IdentityBack, line).ProposedFields["dateOfIssue"]);

    [Fact]
    public void IssueDateCannotBorrowExpiryFromTheNextField()
    {
        var result = Parse(OcrDocumentKind.IdentityBack, "Ngày cấp", "Có giá trị đến: 01/02/2040");
        Assert.False(result.ProposedFields.ContainsKey("dateOfIssue"));
        Assert.Equal("2040-02-01", result.ProposedFields["dateOfExpiry"]);
    }

    [Fact]
    public void IncorrectDateRemainsManualFallback()
    {
        var result = Parse(OcrDocumentKind.IdentityBack, "Ngày, tháng, năm: 31/02/2021");
        Assert.Empty(result.ProposedFields);
        Assert.Contains("invalid_dateOfIssue", result.Warnings);
    }
}
