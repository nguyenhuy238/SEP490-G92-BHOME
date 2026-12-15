using System.Security.Cryptography;
using BHome.Application.Contracts;
using BHome.Application.IdentityAccess;
using BHome.Application.Operations;
using BHome.Application.Ocr;
using BHome.Application.Storage;
using BHome.Domain.IdentityAccess;
using BHome.Infrastructure.Ocr;
using BHome.Infrastructure.Persistence.Compact24;
using iText.Kernel.Pdf;
using Microsoft.EntityFrameworkCore;
using OpenCvSharp;
using StaffEmployment = BHome.Domain.Entities.StaffEmployment;

namespace BHome.Infrastructure.Modules.Operations;

public sealed class EmploymentDocumentService(Compact24DbContext db, ICurrentUser user,
    PermissionAccess permissions, IObjectStorage storage, IContractSigningPages pages, TimeProvider clock)
{
    internal const int MaximumBytes = 10 * 1024 * 1024;
    internal const int MaximumActive = 10;

    private Guid Actor => user.UserId is { } id && id != Guid.Empty ? id :
        throw new OperationsException(401, "authentication_required");
    private bool IsOwner => permissions.HasPermission(Permissions.StaffAccounts.Manage);

    private void RequireOwner()
    {
        _ = Actor;
        if (!IsOwner) throw OperationsException.Forbidden();
    }

    internal async Task<IReadOnlyList<OwnEmploymentPeriodView>> OwnAsync(CancellationToken t)
    {
        var actor = Actor;
        if (!user.IsInRole(Roles.Staff)) throw OperationsException.Forbidden();
        var rows = await db.Set<StaffEmployment>().AsNoTracking().Where(e => e.StaffUserId == actor)
            .OrderByDescending(e => e.StartDate).ThenBy(e => e.Id).ToArrayAsync(t);
        return rows.Select(e => new OwnEmploymentPeriodView(e.Id, e.ContractNumber, e.StartDate, e.EndDate,
            e.SalaryType, e.BaseRate, e.Status, EmploymentDocumentHistory.Views(e.History, false))).ToArray();
    }

    internal async Task<IReadOnlyList<EmploymentDocumentView>> ListAsync(Guid staffId, Guid employmentId, CancellationToken t)
    {
        RequireOwner();
        var row = await PeriodAsync(staffId, employmentId, false, t);
        return EmploymentDocumentHistory.Views(row.History);
    }

    internal async Task<EmploymentDocumentView> UploadAsync(Guid staffId, Guid employmentId, Guid documentId,
        int sortOrder, string fileName, string? suppliedType, Stream input, CancellationToken t)
    {
        RequireOwner();
        if (documentId == Guid.Empty || sortOrder < 0 || sortOrder > 10000)
            throw OperationsException.Invalid("invalid_employment_document_metadata");
        fileName = ValidateName(fileName);
        var bytes = await ReadBoundedAsync(input, t);
        try
        {
            var contentType = ValidateContent(bytes, fileName, suppliedType);
            var hash = Convert.ToHexString(SHA256.HashData(bytes));
            // Commit a private upload intent before touching storage. A crash or interrupted
            // upload leaves a known object key; the same request can safely resume it.
            await using (var intent = await db.Database.BeginTransactionAsync(t))
            {
                await LockUploadAsync(staffId, documentId, t);
                var row = await PeriodAsync(staffId, employmentId, true, t);
                var matching = await FindPeriodsAsync(documentId, null, t);
                if (matching.Length != 0)
                {
                    if (matching.Length != 1 || matching[0].Id != row.Id)
                        throw OperationsException.Conflict("employment_document_id_conflict");
                    var existing = EmploymentDocumentHistory.Entries(row.History).Single(e => e.Document.Id == documentId);
                    if (existing.Document.FileName != fileName || existing.Document.ContentType != contentType ||
                        existing.Document.SortOrder != sortOrder || existing.Document.FileSize != bytes.LongLength || existing.Sha256 != hash)
                        throw OperationsException.Conflict("employment_document_id_conflict");
                    if (existing.Document.Status != "PendingUpload") return existing.Document;
                }
                else
                {
                    RequireEditable(row);
                    RequireCapacity(row);
                    var now = clock.GetUtcNow();
                    var document = new EmploymentDocumentView(documentId, fileName, contentType, bytes.LongLength, sortOrder, now, "PendingUpload");
                    var key = $"employment-documents/{staffId:N}/{employmentId:N}/{documentId:N}/{hash}";
                    row.History = EmploymentDocumentHistory.Append(row.History,
                        new(EmploymentDocumentHistory.RecordType, Actor, now, document, key, hash));
                    await db.SaveChangesAsync(t);
                }
                await intent.CommitAsync(t);
                // Existing-intent reads may have left a tracked row; reload under the next lock.
                db.ChangeTracker.Clear();
            }

            await using var tx = await db.Database.BeginTransactionAsync(t);
            await LockUploadAsync(staffId, documentId, t);
            var current = await PeriodAsync(staffId, employmentId, true, t);
            var pending = EmploymentDocumentHistory.Entries(current.History).Single(e => e.Document.Id == documentId);
            if (pending.Document.Status != "PendingUpload") return pending.Document;
            RequireEditable(current);
            RequireCapacity(current);
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(t);
            deadline.CancelAfter(TimeSpan.FromSeconds(30));
            await PrivateImageEvidence.PutVerifiedAsync(storage, pending.ObjectKey, new(bytes, contentType, hash), deadline.Token);
            var completedAt = clock.GetUtcNow();
            var completed = pending.Document with { Status = "Active", UploadedAt = completedAt };
            current.History = EmploymentDocumentHistory.Append(current.History, pending with
            {
                ActorId = Actor,
                OccurredAt = completedAt,
                Document = completed
            });
            await db.SaveChangesAsync(t);
            await tx.CommitAsync(t);
            return completed;
        }
        finally { CryptographicOperations.ZeroMemory(bytes); }
    }

    internal async Task ArchiveAsync(Guid staffId, Guid employmentId, Guid documentId, CancellationToken t)
    {
        RequireOwner();
        await using var tx = await db.Database.BeginTransactionAsync(t);
        await LockStaffAsync(staffId, t);
        var row = await PeriodAsync(staffId, employmentId, true, t);
        var existing = EmploymentDocumentHistory.Entries(row.History).SingleOrDefault(e => e.Document.Id == documentId)
            ?? throw OperationsException.Missing();
        if (existing.Document.Status == "PendingUpload") throw OperationsException.Missing();
        if (existing.Document.Status == "Archived") { await tx.CommitAsync(t); return; }
        RequireEditable(row);
        row.History = EmploymentDocumentHistory.Append(row.History, existing with
        {
            ActorId = Actor,
            OccurredAt = clock.GetUtcNow(),
            Document = existing.Document with { Status = "Archived" }
        });
        await db.SaveChangesAsync(t);
        await tx.CommitAsync(t);
    }

    internal async Task<(EmploymentDocumentView Document, byte[] Bytes)> FileAsync(Guid id, CancellationToken t)
    {
        var actor = Actor;
        var owner = IsOwner;
        if (!owner && !user.IsInRole(Roles.Staff)) throw OperationsException.Forbidden();
        var rows = await FindPeriodsAsync(id, owner ? null : actor, t);
        if (rows.Length != 1) throw OperationsException.Missing();
        var entry = EmploymentDocumentHistory.Entries(rows[0].History).Single(e => e.Document.Id == id);
        if (entry.Document.Status == "PendingUpload" || !owner && entry.Document.Status != "Active") throw OperationsException.Missing();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(t);
        deadline.CancelAfter(TimeSpan.FromSeconds(30));
        using var output = new MemoryStream();
        try
        {
            await PrivateImageEvidence.CopyVerifiedAsync(storage, entry.ObjectKey, entry.Document.FileSize,
                entry.Sha256, output, deadline.Token);
            return (entry.Document, output.ToArray());
        }
        catch (FileNotFoundException) { throw OperationsException.Missing(); }
        catch (PrivateImageIntegrityException) { throw new OperationsException(503, "employment_document_unavailable"); }
        finally { CryptographicOperations.ZeroMemory(output.GetBuffer().AsSpan(0, checked((int)output.Length))); }
    }

    internal async Task<int> PreviewAsync(Guid id, CancellationToken t)
    {
        var file = await FileAsync(id, t);
        try
        {
            if (file.Document.ContentType != "application/pdf") throw OperationsException.Invalid("employment_document_preview_unsupported");
            return InspectPdf(file.Bytes, true);
        }
        finally { CryptographicOperations.ZeroMemory(file.Bytes); }
    }

    internal async Task<byte[]> PreviewPageAsync(Guid id, int page, CancellationToken t)
    {
        var file = await FileAsync(id, t);
        try
        {
            if (file.Document.ContentType != "application/pdf") throw OperationsException.Invalid("employment_document_preview_unsupported");
            if (page < 1 || page > InspectPdf(file.Bytes, true)) throw OperationsException.Invalid("employment_document_preview_page_invalid");
            try { return pages.RenderPage(file.Bytes, page, 1200); }
            catch (Exception e) when (e is not OperationCanceledException and not OutOfMemoryException)
            { throw OperationsException.Invalid("employment_document_preview_unsupported"); }
        }
        finally { CryptographicOperations.ZeroMemory(file.Bytes); }
    }

    private async Task LockStaffAsync(Guid staffId, CancellationToken t)
    {
        var locked = await db.Database.SqlQuery<Guid>($"SELECT id AS \"Value\" FROM users WHERE id={staffId} AND 'Staff'=ANY(roles) FOR UPDATE").ToArrayAsync(t);
        if (locked.Length != 1) throw OperationsException.Missing();
    }

    private async Task LockUploadAsync(Guid staffId, Guid documentId, CancellationToken t)
    {
        // Serialize with existing employment updates, and globally reserve client request IDs.
        await LockStaffAsync(staffId, t);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({"employment-document:" + documentId.ToString("N")},0))", t);
    }

    private static void RequireCapacity(StaffEmployment row)
    {
        if (EmploymentDocumentHistory.Views(row.History, false).Count >= MaximumActive)
            throw OperationsException.Conflict("employment_document_limit");
    }

    private async Task<StaffEmployment> PeriodAsync(Guid staffId, Guid employmentId, bool tracked, CancellationToken t)
    {
        var query = db.Set<StaffEmployment>().Where(e => e.Id == employmentId && e.StaffUserId == staffId);
        return await (tracked ? query.AsTracking() : query.AsNoTracking()).SingleOrDefaultAsync(t) ?? throw OperationsException.Missing();
    }

    private Task<StaffEmployment[]> FindPeriodsAsync(Guid documentId, Guid? staffId, CancellationToken t)
    {
        var lookup = EmploymentDocumentHistory.Lookup(documentId);
        var query = db.Set<StaffEmployment>().FromSqlInterpolated($"SELECT * FROM staff_employments WHERE history @> {lookup}::jsonb").AsNoTracking();
        if (staffId.HasValue) query = query.Where(e => e.StaffUserId == staffId.Value);
        return query.Take(2).ToArrayAsync(t);
    }

    private void RequireEditable(StaffEmployment row)
    {
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(clock.GetUtcNow(), "Asia/Ho_Chi_Minh").DateTime);
        if (row.Status != "Active" || row.EndDate < today)
            throw OperationsException.Conflict("employment_period_read_only");
    }

    private static string ValidateName(string name)
    {
        name = name.Trim();
        if (name.Length is < 1 or > 200 || name.Any(c => char.IsControl(c) || c is '/' or '\\' or ':' or '\u202e' or '\u202d'))
            throw OperationsException.Invalid("invalid_employment_document_name");
        return name;
    }

    private static async Task<byte[]> ReadBoundedAsync(Stream input, CancellationToken t)
    {
        var buffer = new byte[MaximumBytes + 1];
        try
        {
            var count = 0;
            while (count < buffer.Length)
            {
                var read = await input.ReadAsync(buffer.AsMemory(count), t);
                if (read == 0) break;
                count += read;
            }
            if (count > MaximumBytes) throw new OperationsException(413, "employment_document_too_large");
            if (count == 0) throw OperationsException.Invalid("invalid_employment_document_content");
            return buffer.AsSpan(0, count).ToArray();
        }
        finally { CryptographicOperations.ZeroMemory(buffer); }
    }

    private static string ValidateContent(byte[] bytes, string name, string? suppliedType)
    {
        string type;
        if (bytes.AsSpan().StartsWith("%PDF-"u8))
        {
            InspectPdf(bytes, false);
            type = "application/pdf";
        }
        else
        {
            try
            {
                ImagePreprocessor.ValidateHeader(bytes, MaximumBytes, 12_000_000);
                using var image = Cv2.ImDecode(bytes, ImreadModes.Color);
                if (image.Empty()) throw OperationsException.Invalid("invalid_employment_document_content");
                type = bytes[0] == 137 ? "image/png" : "image/jpeg";
            }
            catch (OcrInputException) { throw OperationsException.Invalid("invalid_employment_document_content"); }
            catch (OpenCVException) { throw OperationsException.Invalid("invalid_employment_document_content"); }
        }
        var extension = Path.GetExtension(name).ToLowerInvariant();
        if (type == "application/pdf" && extension != ".pdf" || type == "image/png" && extension != ".png" ||
            type == "image/jpeg" && extension is not (".jpg" or ".jpeg") ||
            !string.IsNullOrWhiteSpace(suppliedType) && suppliedType != "application/octet-stream" && !string.Equals(type, suppliedType, StringComparison.OrdinalIgnoreCase))
            throw OperationsException.Invalid("invalid_employment_document_type");
        return type;
    }

    private static int InspectPdf(byte[] bytes, bool preview)
    {
        try
        {
            using var reader = new PdfReader(new MemoryStream(bytes, false));
            using var document = new PdfDocument(reader);
            var count = document.GetNumberOfPages();
            if (count <= 0) throw OperationsException.Invalid("invalid_employment_document_content");
            if (preview && (count > 100 || reader.IsEncrypted())) throw OperationsException.Invalid("employment_document_preview_unsupported");
            if (preview)
            {
                for (var page = 1; page <= count; page++)
                {
                    var sourcePage = document.GetPage(page);
                    foreach (var size in new[] { sourcePage.GetPageSize(), sourcePage.GetCropBox() })
                    {
                        var width = (double)size.GetWidth(); var height = (double)size.GetHeight();
                        if (!double.IsFinite(width) || !double.IsFinite(height) || width <= 0 || height <= 0 ||
                            width > 14400 || height > 14400 || Math.Max(width / height, height / width) > 3)
                            throw OperationsException.Invalid("employment_document_preview_unsupported");
                    }
                }
            }
            return count;
        }
        catch (Exception e) when (e is not OperationsException and not OperationCanceledException and not OutOfMemoryException)
        { throw OperationsException.Invalid(preview ? "employment_document_preview_unsupported" : "invalid_employment_document_content"); }
    }
}
