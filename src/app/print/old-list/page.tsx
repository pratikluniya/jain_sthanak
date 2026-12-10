// Old list review as PDF / print (Admin, 10 Dec 2026): the same rows as the Excel download, A4 landscape.
// ?pdf=1 makes the PDF in the browser (page pictures with searchable hidden text, see PdfMaker).
import { requireSession } from "@/lib/session";
import { audit } from "@/lib/audit";
import { getDict, getLang } from "@/lib/i18n";
import PdfMaker from "@/components/PdfMaker";
import PrintButton from "@/components/PrintButton";
import { oldListReport } from "@/lib/oldListReport";

export const dynamic = "force-dynamic";

export default async function OldListPrintPage({ searchParams }: { searchParams: { pdf?: string } }) {
  const s = await requireSession("settings");
  const asPdf = searchParams.pdf === "1";
  const ui = getDict();
  const lang = getLang() === "en" ? "en" : "mr";
  const data = await oldListReport(lang, true);
  await audit(s.uid, "export", "old-list", null, { format: asPdf ? "pdf" : "print", rows: data.rows.length });

  return (
    <div lang={lang} className="bg-white min-h-screen p-4 print:p-0">
      <style>{`@page { size: A4 landscape; margin: 12mm 10mm; }
        table { border-collapse: collapse; width: 100%; font-size: ${asPdf ? 14 : 10}px; }
        th, td { border: 1px solid #999; padding: 3px 5px; vertical-align: top; text-align: left; }
        thead { display: table-header-group; }
        tr { page-break-inside: avoid; }
        tr.skipped td:nth-child(2) { color: #9a3412; }
        ${asPdf ? "#print-root th, #print-root td { padding-bottom: 8px; }" : ""}`}</style>
      {asPdf ? (
        <PdfMaker rootId="print-root" fileName={`old-list-not-added-${new Date().toISOString().slice(0, 10)}.pdf`} landscape t={{ making: ui.makingPdf, ready: ui.pdfReady, failed: ui.pdfFailed }} />
      ) : (
        <div className="no-print mb-4 flex gap-2">
          <PrintButton />
        </div>
      )}
      <div id="print-root" className="bg-white" style={asPdf ? { width: `${Math.round(277 * 3.7795)}px` } : undefined}>
        <div data-pdf-head>
          <div className="flex items-center gap-3 justify-center" style={{ WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-sm.webp" alt="" className="h-14 w-auto" />
            <h1 className={`${asPdf ? "text-[22px]" : "text-lg"} font-bold text-center`}>{data.title}</h1>
          </div>
          <div className="jain-stripe my-2" style={{ WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }} />
          <p className={`text-center ${asPdf ? "text-[16px]" : "text-sm"} mb-3`}>{ui.sangh} · {data.subtitle}</p>
        </div>
        <table>
          <colgroup>
            <col style={{ width: "4%" }} /><col style={{ width: "9%" }} /><col style={{ width: "6%" }} /><col style={{ width: "5%" }} />
            <col style={{ width: "6%" }} /><col style={{ width: "20%" }} /><col style={{ width: "22%" }} /><col style={{ width: "28%" }} />
          </colgroup>
          <thead>
            <tr className="bg-red-50">{data.headers.map((h) => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {data.rows.map((r, i) => (
              <tr key={i} className={r.skipped ? "skipped" : undefined}>{r.cells.map((c, j) => <td key={j}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
