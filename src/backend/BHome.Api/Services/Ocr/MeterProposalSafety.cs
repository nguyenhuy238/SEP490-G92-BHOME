namespace BHome.Application.Ocr;

// Recognition scores are not calibrated probabilities. This conservative gate is
// applied only to task proposals, after server precision, not to diagnostic output.
public static class MeterProposalSafety
{
    public static OcrProposal Apply(OcrProposal proposal, int? decimalPlaces)
    {
        if (!proposal.ProposedFields.ContainsKey("reading")) return proposal;
        var warnings = proposal.Warnings.ToList();
        var unsafeReading = warnings.Any(w => w is "low_confidence" or "blur_or_low_detail" or
            "conflicting_reading" or "recognizer_conflict" or "ambiguous_reading" or
            "multiple_reading_regions" or "multiple_meters" or "meter_type_mismatch" or
            "text_region_limit" or "orientation_uncertain" or "unclear_digit" or
            "stage2_only_review" or "digit_model_unavailable");
        // A missing model or an unverified numeric window must not turn a lone
        // serial number into a suggestion merely because the task type is known.
        unsafeReading |= warnings.Contains("reading_context_unverified") &&
            (!warnings.Contains("recognizers_agree") ||
             (warnings.Contains("user_selected_reading_region") && !warnings.Contains("framed_region_detector_agree")));
        // A known server precision can resolve a missing separator, but not
        // missing digits or disagreement between recognizers.
        unsafeReading |= decimalPlaces is null && warnings.Contains("decimal_separator_unverified");
        if (!proposal.Confidence.TryGetValue("reading", out var score) || !float.IsFinite(score) || score is < .8f or > 1)
        {
            unsafeReading = true;
            if (!warnings.Contains("low_confidence")) warnings.Add("low_confidence");
        }
        if (!unsafeReading) return proposal;
        var fields = proposal.ProposedFields.Where(x => x.Key != "reading").ToDictionary(x => x.Key, x => x.Value);
        return proposal with
        {
            ProposedFields = fields,
            Confidence = proposal.Confidence.Where(x => x.Key != "reading").ToDictionary(x => x.Key, x => x.Value),
            MissingFields = [.. proposal.MissingFields.Where(x => x != "reading"), "reading"],
            Warnings = [.. warnings, "meter_proposal_requires_manual_entry"],
            IsFallback = fields.Count == 0
        };
    }
}
