/** One RFC 4180 CSV field: quoted when it holds a comma, quote or line break; a leading = + - @ tab or CR is defused, so a spreadsheet never runs it as a formula */
export const csvCell = (v: string | number | null | undefined) => {
  let s = v == null ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
