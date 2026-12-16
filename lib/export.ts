// ==========================================
// 📄 PDF EXPORT
// ==========================================
// #49: this module is the only thing that imports @react-pdf/renderer, and nothing imports it
// statically from a route: components/export-button.tsx pulls it with await import() when someone
// taps Download, which is why the group page no longer carries the renderer in its first load.

import { Font, pdf } from "@react-pdf/renderer";
import { GroupReportDocument } from "@/lib/pdf/group-report";
import { type GroupExportData, sanitizeFileName, downloadBlob } from "@/lib/export-shared";

export async function exportGroupPDF(data: GroupExportData): Promise<void> {
  if (data.locale === "ar") {
    const fonts = new URL("/fonts/ibm-plex-sans-arabic/", window.location.origin);
    Font.register({
      family: "IBM Plex Sans Arabic",
      fonts: [
        { src: new URL("IBMPlexSansArabic-Regular.ttf", fonts).href, fontWeight: 400 },
        { src: new URL("IBMPlexSansArabic-Bold.ttf", fonts).href, fontWeight: 700 },
      ],
    });
  }
  const doc = GroupReportDocument({ ...data, locale: data.locale || "en" });
  const blob = await pdf(doc).toBlob();

  const fileName = `FairShare_${sanitizeFileName(data.group.name)}_Report.pdf`;
  downloadBlob(blob, fileName);
}
