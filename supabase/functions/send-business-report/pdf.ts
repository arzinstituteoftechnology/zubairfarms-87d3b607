import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import type { buildBusinessReport } from './report.ts';

// Consume the already calculated report; never recalculate accounting for PDF.
export function createBusinessReportPdf(report: ReturnType<typeof buildBusinessReport>): Uint8Array {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const money = (v: number) => Number(v).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const text = (s: string) => s.replace(/−/g, '-').replace(/—/g, '-').replace(/[^\x20-\x7E]/g, '?');
  pdf.setTextColor(160, 34, 34);
  pdf.setFontSize(19);
  pdf.text('Zubair MeatFlow | Daily Business Report', 14, 17);
  pdf.setTextColor(35, 29, 26);
  pdf.setFontSize(11);
  pdf.text(text(`${report.companyName} | ${report.date} | Currency: PKR`), 14, 25);
  pdf.setFontSize(9);
  pdf.text('Remaining weight (purchased - sold) is deducted as weight loss at actual cost.', 14, 32);
  autoTable(pdf, {
    startY: 39, margin: { left: 14, right: 14 },
    head: [['Shop / Invoice', 'Source', 'Meat', 'Kg', 'Rate', 'Cost / kg', 'Sales (PKR)', 'Profit (PKR)']],
    body: report.sales.length ? report.sales.map(r => [text(r.party), text(r.source), text(r.meat), r.weight.toFixed(3), money(r.rate), money(r.cost), money(r.total), money(r.profit)]) : [['No active sales on this date.', '', '', '', '', '', '', '']],
    styles: { fontSize: 8, cellPadding: 3, overflow: 'linebreak' },
    headStyles: { fillColor: [160, 34, 34] },
    columnStyles: { 0: { cellWidth: 55 }, 1: { cellWidth: 27 }, 2: { cellWidth: 24 }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } },
  });
  const nextSection = (title: string) => {
    let y = (pdf as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 12;
    if (y > 175) { pdf.addPage(); y = 18; }
    pdf.setFontSize(12); pdf.setTextColor(35, 29, 26); pdf.text(title, 14, y);
    return y + 5;
  };
  autoTable(pdf, {
    startY: nextSection('Profit Summary'), margin: { left: 14, right: 14 },
    head: [['Description', 'Amount (PKR)']],
    body: report.summary.map(s => [text(s.label), money(s.amount)]),
    styles: { fontSize: 10, cellPadding: 3 }, headStyles: { fillColor: [160, 34, 34] },
    columnStyles: { 1: { halign: 'right' } },
    didParseCell: data => { if (data.section === 'body' && data.row.index === report.summary.length - 1) { data.cell.styles.fontStyle = 'bold'; data.cell.styles.fillColor = [251, 240, 240]; } },
  });
  autoTable(pdf, {
    startY: nextSection('Weight Loss (remaining weight at cost)'), margin: { left: 14, right: 14 },
    head: [['Meat', 'Purchased (kg)', 'Sold (kg)', 'Weight loss (kg)', 'Cost / kg', 'Amount (PKR)']],
    body: report.weightLoss.length ? report.weightLoss.map(r => [text(r.meat), r.purchased.toFixed(3), r.sold.toFixed(3), r.lossKg.toFixed(3), money(r.rate), money(r.amount)]) : [['No purchases or sales on this date.', '', '', '', '', '']],
    styles: { fontSize: 9, cellPadding: 3 }, headStyles: { fillColor: [160, 34, 34] },
  });
  const count = pdf.getNumberOfPages();
  for (let i = 1; i <= count; i++) {
    pdf.setPage(i); pdf.setFontSize(8); pdf.setTextColor(118, 99, 95);
    pdf.text(`Report date: ${report.date} | Generated: ${new Date(report.generatedAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })} (Pakistan time)`, 14, 202);
    pdf.text(`Page ${i} / ${count}`, 283, 202, { align: 'right' });
  }
  return new Uint8Array(pdf.output('arraybuffer'));
}