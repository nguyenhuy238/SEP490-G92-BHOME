import { StyleSheet } from 'react-native';
import { colors, staffColors } from '../../theme/theme';
import { fontStyle, typography } from '../../theme/typography';
export const reportColors = {
  ...staffColors,
  navy: '#173654',
  border: colors.border,
  muted: colors.muted,
};
export const reportUi = StyleSheet.create({
  form: { gap: 20 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  grow: { flex: 1, minWidth: 0 },
  pageTitle: { ...fontStyle('bold', 14, 20), color: colors.primary },
  heading: { ...typography.sectionHeading, color: reportColors.navy },
  body: { ...typography.body, color: reportColors.navy },
  label: { ...fontStyle('medium', 13, 20), color: reportColors.navy },
  helper: { ...typography.secondary, color: reportColors.muted },
  error: { ...typography.secondary, color: colors.red },
  section: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
    gap: 12,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  selector: { borderRadius: 12, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  selectContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    minHeight: 52,
  },
  option: {
    flex: 1,
    minWidth: 100,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  optionBody: { padding: 12, minHeight: 48, gap: 6 },
  selected: { borderColor: reportColors.blue, backgroundColor: reportColors.blueSoft },
  urgent: { borderColor: reportColors.red, backgroundColor: reportColors.redSoft },
  // Mức độ: Thông thường = xanh lá, Khẩn cấp = đỏ; hai thẻ luôn cao bằng nhau.
  normal: { borderColor: reportColors.green, backgroundColor: reportColors.greenSoft },
  severityRow: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
  input: { backgroundColor: colors.white, ...typography.body },
  dialog: { borderRadius: 16, maxHeight: '85%', backgroundColor: colors.white },
  lookupBody: { paddingHorizontal: 24, flexShrink: 1 },
  // A native ScrollView needs a bounded viewport even when the lookup has only one row.
  lookupScroll: { minHeight: 56, maxHeight: 280, flexGrow: 0 },
  // Paper's MD3 Dialog.Actions uses flexGrow: 1; on iOS this expands the footer and
  // can make it overlap the lookup row. Keep the action footer at its natural height.
  lookupActions: {
    minHeight: 52,
    flexGrow: 0,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingHorizontal: 24,
    paddingTop: 4,
    paddingBottom: 12,
  },
  modalRow: {
    minHeight: 56,
    justifyContent: 'center',
    paddingVertical: 12,
    gap: 4,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  submit: { borderRadius: 12 },
});
