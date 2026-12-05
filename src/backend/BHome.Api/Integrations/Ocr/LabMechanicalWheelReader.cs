using BHome.Application.Ocr;
using OpenCvSharp;

namespace BHome.Infrastructure.Ocr;

// Laboratory only. All coordinates refer to the already cropped ROI.
// Geometry is a hint, not proof of register identity or meter type.
// The electrical Lab has an explicit six-wheel contract; never infer a digit
// or a separator from the color of a wheel.
internal static class LabMechanicalWheelReader
{
    internal sealed record Row(Rect Bounds, Rect[] Cells, int ObservedCells = 6);
    internal sealed record Result(OcrLine? Reading, IReadOnlyList<OcrLine> Observations, IReadOnlyList<string> Warnings);

    internal static Row? Locate(Mat gray, out bool ambiguous, Mat? color = null)
    {
        // Area resampling and a small blur suppress camera/screen moire.
        // Work at a bounded resolution, then map the observed geometry back.
        var scale = Math.Min(1d, 512d / gray.Width);
        using var reduced = new Mat();
        Cv2.Resize(gray, reduced, new Size(Math.Max(1, (int)Math.Round(gray.Width * scale)),
            Math.Max(1, (int)Math.Round(gray.Height * scale))), 0, 0, InterpolationFlags.Area);
        using var smooth = new Mat();
        Cv2.GaussianBlur(reduced, smooth, new Size(3, 3), 0);
        using var red = new Mat();
        if (color is not null)
        {
            using var reducedColor = new Mat();
            using var smoothColor = new Mat();
            Cv2.Resize(color, reducedColor, reduced.Size(), 0, 0, InterpolationFlags.Area);
            Cv2.GaussianBlur(reducedColor, smoothColor, new Size(3, 3), 0);
            Cv2.Split(smoothColor, out var channels);
            try
            {
                using var rg = new Mat();
                using var rb = new Mat();
                Cv2.Subtract(channels[2], channels[1], rg);
                Cv2.Subtract(channels[2], channels[0], rb);
                Cv2.Threshold(rg, rg, 25, 255, ThresholdTypes.Binary);
                Cv2.Threshold(rb, rb, 25, 255, ThresholdTypes.Binary);
                Cv2.BitwiseAnd(rg, rb, red);
            }
            finally { foreach (var channel in channels) channel.Dispose(); }
        }
        var result = LocateReduced(smooth, out ambiguous, red.Empty() ? null : red);
        if (result is null) return null;
        Rect Map(Rect r)
        {
            var x = (int)Math.Floor(r.X / scale);
            var y = (int)Math.Floor(r.Y / scale);
            return new(x, y, Math.Min(gray.Width, (int)Math.Ceiling(r.Right / scale)) - x,
                Math.Min(gray.Height, (int)Math.Ceiling(r.Bottom / scale)) - y);
        }
        return new(Map(result.Bounds), result.Cells.Select(Map).ToArray(), result.ObservedCells);
    }

    private static Row? LocateReduced(Mat gray, out bool ambiguous, Mat? red)
    {
        ambiguous = false;
        var candidates = new List<Row>();
        using var contrast = new Mat();
        using var clahe = Cv2.CreateCLAHE(2, new Size(8, 4));
        clahe.Apply(gray, contrast);
        // Local background suppression reveals a white glyph on a dark
        // wheel even when the rest of the ROI is a bright meter face.
        using var kernel = Cv2.GetStructuringElement(MorphShapes.Ellipse,
            new Size(Math.Max(9, (int)Math.Round(gray.Height * .17) | 1), Math.Max(9, (int)Math.Round(gray.Height * .17) | 1)));
        using var topHat = new Mat();
        using var blackHat = new Mat();
        Cv2.MorphologyEx(gray, topHat, MorphTypes.TopHat, kernel);
        Cv2.MorphologyEx(gray, blackHat, MorphTypes.BlackHat, kernel);
        foreach (var input in new[] { gray, contrast, topHat, blackHat })
        {
            using var mask = new Mat();
            Cv2.Threshold(input, mask, 0, 255, ThresholdTypes.Binary | ThresholdTypes.Otsu);
            for (var polarity = 0; polarity < 2; polarity++)
            {
                Cv2.FindContours(mask, out Point[][] contours, out _, RetrievalModes.External, ContourApproximationModes.ApproxSimple);
                var components = contours.Select(Cv2.BoundingRect)
                    .Where(r => r.Height >= Math.Max(12, gray.Height * .08) && r.Height <= gray.Height * .95 &&
                        r.Width >= Math.Max(2, r.Height * .08) && r.Width <= r.Height * .95 &&
                        r.X > 0 && r.Y > 0 && r.Right < gray.Width && r.Bottom < gray.Height)
                    .OrderBy(r => r.X).Take(160).ToArray();
                foreach (var anchor in components)
                {
                    var aligned = components.Where(r => r.Height >= anchor.Height * .72 && r.Height <= anchor.Height * 1.35 &&
                        Math.Abs(CenterY(r) - CenterY(anchor)) <= anchor.Height * .24 +
                            Math.Abs(CenterX(r) - CenterX(anchor)) * .08).ToArray();
                    var group = new List<Rect>();
                    foreach (var component in aligned)
                    {
                        // Narrow printed 1s may have a wider inter-glyph gap
                        // despite regular wheel pitch. Validate center pitch below.
                        if (group.Count > 0 && component.X - group[^1].Right > anchor.Height * 1.75)
                        { AddCandidate(group, gray, candidates); group.Clear(); }
                        group.Add(component);
                    }
                    AddCandidate(group, gray, candidates);
                }
                Cv2.BitwiseNot(mask, mask);
            }
        }
        if (candidates.Count == 0) return null;
        static int Height(Row r) => r.Cells.Select(c => c.Height).Order().ElementAt(r.Cells.Length / 2);
        var maximumHeight = candidates.Max(Height);
        var dominant = candidates.Where(r => Height(r) >= maximumHeight * .85).ToArray();
        // A colored last wheel may locate the register, not its value.
        // It is only a tie-break among actual coherent six-slot geometries.
        // No red digit is required, and no decimal is inferred from color.
        if (red is not null)
        {
            var anchored = dominant.Where(r => RedAnchor(r, red)).ToArray();
            if (anchored.Length > 0) dominant = anchored;
        }
        var best = dominant.OrderByDescending(r => r.ObservedCells).ThenByDescending(r => r.Bounds.Width).First();
        // Do not silently choose between comparable rows, including serial-like
        // strings of the same size. Multiple observations of the same row are fine.
        ambiguous = dominant.Any(row =>
            (Overlap(row.Bounds, best.Bounds) < .6 ||
             Math.Abs(row.Bounds.X - best.Bounds.X) > best.Bounds.Width / 10d) &&
            row.Bounds.Height >= best.Bounds.Height * .78 &&
            row.Bounds.Width >= best.Bounds.Width * .65);
        return ambiguous ? null : best;
    }

    private static bool RedAnchor(Row row, Mat red)
    {
        var last = row.Cells[^1];
        using var lastMask = new Mat(red, last);
        var fraction = Cv2.CountNonZero(lastMask) / (double)(last.Width * last.Height);
        if (fraction < .15) return false;
        foreach (var cell in row.Cells.Take(5))
        {
            using var mask = new Mat(red, cell);
            if (Cv2.CountNonZero(mask) / (double)(cell.Width * cell.Height) >= fraction * .7) return false;
        }
        return true;
    }

    private static double CenterY(Rect r) => r.Y + r.Height / 2d;
    private static double CenterX(Rect r) => r.X + r.Width / 2d;
    private static double Overlap(Rect a, Rect b)
    {
        var width = Math.Max(0, Math.Min(a.Right, b.Right) - Math.Max(a.X, b.X));
        var height = Math.Max(0, Math.Min(a.Bottom, b.Bottom) - Math.Max(a.Y, b.Y));
        return width * (double)height / Math.Min(a.Width * (double)a.Height, b.Width * (double)b.Height);
    }

    private static void AddCandidate(List<Rect> group, Mat image, List<Row> candidates)
    {
        // Five well-spaced glyphs can locate a sixth wheel of opposite
        // polarity. They cannot supply a sixth digit. More than six glyphs
        // are not silently truncated to a legal electrical reading.
        if (group.Count is not (5 or 6)) return;
        var cells = group.ToArray();
        var pitch = cells.Zip(cells.Skip(1), (a, b) => CenterX(b) - CenterX(a)).ToArray();
        var medianHeight = cells.Select(c => c.Height).Order().ElementAt(cells.Length / 2);
        var medianPitch = pitch.Order().ElementAt(pitch.Length / 2);
        if (pitch.Min() < medianHeight * .22 || pitch.Max() > pitch.Min() * 1.8 ||
            cells.Zip(cells.Skip(1), (a, b) => b.X < a.Right).Any(overlaps => overlaps)) return;
        // Perspective/phone tilt may slope the row, but the glyph centers
        // must still lie on a coherent near-horizontal line.
        var slope = (CenterY(cells[^1]) - CenterY(cells[0])) / (CenterX(cells[^1]) - CenterX(cells[0]));
        if (Math.Abs(slope) > .14 || cells.Any(c => Math.Abs(CenterY(c) - CenterY(cells[0]) -
            slope * (CenterX(c) - CenterX(cells[0]))) > medianHeight * .3)) return;
        var bounds = new Rect(cells[0].X, cells.Min(c => c.Y),
            cells[^1].Right - cells[0].X, cells.Max(c => c.Bottom) - cells.Min(c => c.Y));
        if (bounds.Width < image.Width * .3 || bounds.Width < bounds.Height * 1.5) return;
        if (cells.Length == 6) { Add(cells); return; }
        var medianWidth = cells.Select(c => c.Width).Order().ElementAt(cells.Length / 2);
        // Extrapolate only a slot location with actual image contrast. Do not
        // pad the reading, and reject competing left/right extensions.
        foreach (var side in new[] { -1, 1 })
        {
            var anchor = side < 0 ? cells[0] : cells[^1];
            var x = (int)Math.Round(CenterX(anchor) + side * medianPitch - medianWidth / 2d);
            var y = (int)Math.Round(CenterY(anchor) + side * medianPitch * slope - medianHeight / 2d);
            var candidate = new Rect(x, y, medianWidth, medianHeight);
            if (candidate.X < 0 || candidate.Right > image.Width || candidate.Y < 0 || candidate.Bottom > image.Height) continue;
            using var slot = new Mat(image, candidate);
            Cv2.MeanStdDev(slot, out _, out var deviation);
            if (deviation.Val0 < 12) continue;
            Add(side < 0 ? [candidate, .. cells] : [.. cells, candidate]);
        }

        void Add(Rect[] six)
        {
            var combined = new Rect(six[0].X, six.Min(c => c.Y), six[^1].Right - six[0].X,
                six.Max(c => c.Bottom) - six.Min(c => c.Y));
            var existing = candidates.FindIndex(r => Math.Abs(r.Bounds.X - combined.X) < medianPitch * .25 &&
                Overlap(r.Bounds, combined) > .95);
            if (existing >= 0)
            {
                if (candidates[existing].ObservedCells < group.Count)
                    candidates[existing] = new(combined, six, group.Count);
                return;
            }
            candidates.Add(new(combined, six, group.Count));
        }
    }

    internal static Result Read(Mat source, Func<Mat, OcrLine> recognize, CancellationToken token, Func<bool>? budget = null)
    {
        using var gray = new Mat();
        Cv2.CvtColor(source, gray, ColorConversionCodes.BGR2GRAY);
        var row = Locate(gray, out var ambiguous, source);
        if (row is null) return new(null, [], [ambiguous ? "ambiguous_reading" : "lab_wheel_row_not_found"]);
        var observations = new List<OcrLine>();
        var bounds = row.Bounds;
        var margin = Math.Max(2, bounds.Height / 8);
        // Include the adjoining wheel-width in the row read. A clipped or
        // transitioning final wheel must not turn into a shorter reading.
        var pitch = row.Cells.Zip(row.Cells.Skip(1), (a, b) => CenterX(b) - CenterX(a)).Order().ElementAt((row.Cells.Length - 1) / 2);
        var horizontalMargin = Math.Max(margin, (int)Math.Ceiling(pitch * .85));
        var left = Math.Max(0, bounds.X - horizontalMargin);
        var top = Math.Max(0, bounds.Y - margin);
        var right = Math.Min(source.Width, bounds.Right + horizontalMargin);
        var bottom = Math.Min(source.Height, bounds.Bottom + margin);
        using var crop = new Mat(source, new Rect(left, top, right - left, bottom - top));
        var direct = Variants(crop, recognize, token, observations, budget);
        if (direct.Length < 5) return new(null, observations, ["lab_wheel_budget_exhausted"]);
        var valid = direct.Where(line => Numeric(line.Text, 6) && Reliable(line)).ToArray();
        var groups = valid.GroupBy(line => line.Text, StringComparer.Ordinal).ToArray();
        var rowConflict = groups.Length > 1;
        if (rowConflict)
            return new(null, observations, ["lab_wheel_row_conflict", "recognizer_conflict"]);

        // Every isolated cell must corroborate the reading, with its own actual
        // model outputs. No substitution, guessed carry, or decimal based on color.
        // Even if the full row is unreadable, preserve actual cell observations
        // for the operator. They are diagnostic only and do not form a proposal.
        var rowValue = groups.FirstOrDefault()?.Key;
        var digits = rowValue;
        var scores = new List<float>();
        var selectedCells = new List<string>();
        var cellUncertain = false;
        for (var i = 0; i < row.Cells.Length; i++)
        {
            token.ThrowIfCancellationRequested();
            var cell = row.Cells[i];
            // Keep tight glyph crops for PP (large side margins can turn a
            // clear zero into a letter). Allow extra context for narrow strokes.
            var cellMargin = cell.Width < cell.Height * .22 ? margin * 2 : margin;
            var x0 = Math.Max(i == 0 ? 0 : (row.Cells[i - 1].Right + cell.X) / 2, cell.X - cellMargin);
            var x1 = Math.Min(i == row.Cells.Length - 1 ? source.Width : (cell.Right + row.Cells[i + 1].X) / 2, cell.Right + cellMargin);
            // Use the observed sloped glyph's own vertical extent, not the
            // union of all six heights (which can include scale labels).
            var y0 = Math.Max(0, cell.Y - margin);
            var y1 = Math.Min(source.Height, cell.Bottom + margin);
            using var cellCrop = new Mat(source, new Rect(x0, y0, x1 - x0, y1 - y0));
            var actual = Variants(cellCrop, recognize, token, observations, budget,
                new OcrBounds(x0, y0, x1 - x0, y1 - y0), cell: true);
            if (actual.Length < 5 || budget?.Invoke() == false)
                return new(null, observations, ["lab_wheel_budget_exhausted"]);
            var cellLines = actual
                .Where(line => line.Text.Length == 1 && char.IsAsciiDigit(line.Text[0]) && Reliable(line)).ToArray();
            // Multiple observed digits within a single wheel may be a transition.
            if (cellLines.Length < 2 || cellLines.Select(line => line.Text).Distinct().Count() != 1 ||
                actual.Any(line => Reliable(line) && line.Text.Count(char.IsAsciiDigit) > 1) ||
                (digits is not null && cellLines.Any(line => line.Text[0] != digits[i])))
                cellUncertain = true;
            else
            {
                scores.Add(cellLines.Min(line => line.Confidence));
                selectedCells.Add(cellLines[0].Text);
            }
        }
        if (cellUncertain)
            return new(null, observations, ["lab_wheel_cell_unverified", "unclear_digit"]);
        // Six independently observed, consistently decoded cells are sufficient
        // for a Lab candidate even if the line recognizer dropped a character.
        // This is an assembled candidate, not a fabricated raw recognizer line.
        var assembled = string.Concat(selectedCells);
        if (!Numeric(assembled, 6))
            return new(null, observations, ["lab_wheel_row_unreadable"]);
        var score = rowValue is null ? scores.Min() : Math.Min(scores.Min(), groups[0].Min(line => line.Confidence));
        return new(new OcrLine(assembled, score) { Bounds = new(bounds.X, bounds.Y, bounds.Width, bounds.Height) },
            observations, rowValue is not null && groups[0].Count() >= 2
                ? ["lab_wheel_row_agreement", "lab_wheel_cells_agree"]
                : ["lab_wheel_cells_agree", "lab_wheel_row_unverified"]);
    }

    private static bool Reliable(OcrLine line) => float.IsFinite(line.Confidence) && line.Confidence is >= .8f and <= 1f;

    private static bool Numeric(string text, int cells) =>
        text.Length == cells && text.All(char.IsAsciiDigit);

    private static OcrLine[] Variants(Mat crop, Func<Mat, OcrLine> recognize, CancellationToken token,
        List<OcrLine> observations, Func<bool>? budget, OcrBounds? bounds = null, bool cell = false)
    {
        using var gray = new Mat();
        using var reduced = new Mat();
        using var smooth = new Mat();
        using var enhanced = new Mat();
        using var binary = new Mat();
        using var inverted = new Mat();
        using var clahe = Cv2.CreateCLAHE(2, new Size(4, 4));
        Cv2.CvtColor(crop, gray, ColorConversionCodes.BGR2GRAY);
        // Reduce high-frequency screen artifacts without changing digit geometry.
        var scaleDown = Math.Min(1d, 80d / gray.Height);
        Cv2.Resize(gray, reduced, new Size(Math.Max(1, (int)Math.Round(gray.Width * scaleDown)),
            Math.Max(1, (int)Math.Round(gray.Height * scaleDown))), 0, 0, InterpolationFlags.Area);
        Cv2.GaussianBlur(reduced, smooth, new Size(3, 3), 0);
        clahe.Apply(smooth, enhanced);
        Cv2.Threshold(enhanced, binary, 0, 255, ThresholdTypes.Binary | ThresholdTypes.Otsu);
        Cv2.BitwiseNot(binary, inverted);
        var lines = new List<OcrLine>();
        foreach (var input in new[] { gray, smooth, enhanced, binary, inverted })
        {
            token.ThrowIfCancellationRequested();
            if (budget?.Invoke() == false) break;
            using var scaled = new Mat();
            using var color = new Mat();
            var scale = Math.Clamp(64d / input.Height, 1, 4);
            Cv2.Resize(input, scaled, new Size((int)Math.Round(input.Width * scale), (int)Math.Round(input.Height * scale)), 0, 0, InterpolationFlags.Cubic);
            Cv2.CvtColor(scaled, color, ColorConversionCodes.GRAY2BGR);
            var line = recognize(color) with { Bounds = bounds };
            lines.Add(line);
            observations.Add(line);
        }
        if (cell && lines.Count == 5 && !lines.Any(line => Reliable(line) && line.Text.Length == 1) && budget?.Invoke() != false)
        {
            // Isolate the actual coherent foreground glyph rather than asking
            // a general text recognizer to read frame edges/background noise.
            // The contour mask keeps internal holes and observed pixels;
            // there are no templates or digit-specific shape substitutions.
            foreach (var mask in new[] { binary, inverted })
            {
                if (budget?.Invoke() == false) break;
                using var labels = new Mat();
                using var stats = new Mat();
                using var centers = new Mat();
                var count = Cv2.ConnectedComponentsWithStats(mask, labels, stats, centers);
                var glyphs = Enumerable.Range(1, count - 1).Select(i => (Id: i,
                    Bounds: new Rect(stats.At<int>(i, 0), stats.At<int>(i, 1), stats.At<int>(i, 2), stats.At<int>(i, 3)),
                    Area: stats.At<int>(i, 4))).Where(g => g.Bounds.X > 0 && g.Bounds.Y > 0 &&
                        g.Bounds.Right < mask.Width && g.Bounds.Bottom < mask.Height &&
                        g.Bounds.Height >= mask.Height * .45 && g.Bounds.Width >= 2)
                    .OrderByDescending(g => g.Area).ToArray();
                if (glyphs.Length == 0 || glyphs.Length > 1 && glyphs[1].Area > glyphs[0].Area * .5) continue;
                var glyph = glyphs[0];
                using var pixels = new Mat(labels, glyph.Bounds);
                using var isolated = new Mat();
                Cv2.Compare(pixels, glyph.Id, isolated, CmpTypes.EQ);
                Cv2.BitwiseNot(isolated, isolated);
                using var padded = new Mat();
                Cv2.CopyMakeBorder(isolated, padded, 4, 4, 4, 4, BorderTypes.Constant, Scalar.White);
                using var color = new Mat();
                Cv2.CvtColor(padded, color, ColorConversionCodes.GRAY2BGR);
                var line = recognize(color) with { Bounds = bounds };
                lines.Add(line);
                observations.Add(line);
            }
        }
        return lines.ToArray();
    }
}
