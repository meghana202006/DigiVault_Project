/*
  DigiVault structural / polyglot hints — tune for your threat model.
  Early-exit: any match fails the scan before ClamAV runs.
*/

rule suspicious_double_magic_pe_png {
  meta:
    description = "Possible PE embedded after PNG signature (polyglot hint)"
  strings:
    $png = { 89 50 4E 47 0D 0A 1A 0A }
    $mz = "MZ"
  condition:
    $png at 0 and $mz in (0..1024)
}

rule suspicious_pdf_executable_marker {
  meta:
    description = "PDF header with early executable-like fragment (heuristic)"
  strings:
    $pdf = "%PDF-"
    $exe = "This program cannot be run in DOS mode"
  condition:
    $pdf at 0 and $exe in (0..4096)
}
