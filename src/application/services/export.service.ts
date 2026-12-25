import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { PlatformAdapter } from '@/domain/ports/platform.port';
import type { GeneratedReport } from './analytics.service';

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export class ExportService {
  private readonly platform: PlatformAdapter;

  constructor(platform: PlatformAdapter) {
    this.platform = platform;
  }

  public buildCsv(report: GeneratedReport): string {
    const header = report.columns.map((c) => escapeCsvCell(c.label)).join(',');
    const body = report.rows
      .map((row) => report.columns.map((c) => escapeCsvCell(row[c.key])).join(','))
      .join('\n');
    return `\uFEFF${header}\n${body}`;
  }

  public buildJson(report: GeneratedReport): string {
    return JSON.stringify(report, null, 2);
  }

  public async buildXlsxBytes(report: GeneratedReport, businessName: string): Promise<Uint8Array> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'TaskFlow UMKM';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet(report.title.slice(0, 31));
    sheet.addRow([`${businessName} — ${report.title}`]);
    sheet.addRow([report.subtitle]);
    sheet.addRow([`Dibuat pada: ${report.generatedAt}`]);
    sheet.addRow([]);

    if (report.summary.length > 0) {
      sheet.addRow(['Ringkasan', ...report.summary.map((s) => `${s.label}: ${s.value}`)]);
      sheet.addRow([]);
    }

    const headerRow = sheet.addRow(report.columns.map((c) => c.label));
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF16324F' },
    };

    for (const r of report.rows) {
      sheet.addRow(report.columns.map((c) => r[c.key] ?? ''));
    }

    sheet.columns.forEach((col) => {
      col.width = 22;
    });

    const buffer = await workbook.xlsx.writeBuffer();
    return new Uint8Array(buffer as ArrayBuffer);
  }

  public buildPdfBytes(report: GeneratedReport, businessName: string): Uint8Array {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFillColor(22, 50, 79);
    doc.rect(0, 0, doc.internal.pageSize.getWidth(), 64, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(16);
    doc.text(`${businessName} — ${report.title}`, 32, 30);
    doc.setFontSize(10);
    doc.text(`${report.subtitle} | Dicetak: ${report.generatedAt.slice(0, 16).replace('T', ' ')}`, 32, 48);

    doc.setTextColor(16, 45, 70);
    let startY = 82;
    if (report.summary.length > 0) {
      const summaryLine = report.summary.map((s) => `${s.label}: ${s.value}`).join('   •   ');
      doc.setFontSize(10);
      doc.text(summaryLine, 32, startY);
      startY += 18;
    }

    autoTable(doc, {
      startY,
      head: [report.columns.map((c) => c.label)],
      body: report.rows.map((r) => report.columns.map((c) => String(r[c.key] ?? '-'))),
      headStyles: { fillColor: [22, 50, 79], textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: [244, 246, 248] },
      styles: { fontSize: 9, cellPadding: 6 },
    });

    const arrBuf = doc.output('arraybuffer');
    return new Uint8Array(arrBuf);
  }

  public async exportReport(
    ctx: AuthContext,
    report: GeneratedReport,
    format: 'pdf' | 'xlsx' | 'csv' | 'json',
    businessName: string,
  ): Promise<string> {
    assertPermission(ctx, 'report:export');
    const safeSlug = report.reportType.replace(/[^a-z0-9_-]/gi, '_');
    const stamp = new Date().toISOString().slice(0, 10);

    if (format === 'csv') {
      const fileName = `taskflow_${safeSlug}_${stamp}.csv`;
      await this.platform.saveTextFile(fileName, this.buildCsv(report), 'text/csv;charset=utf-8');
      return fileName;
    }

    if (format === 'json') {
      const fileName = `taskflow_${safeSlug}_${stamp}.json`;
      await this.platform.saveTextFile(fileName, this.buildJson(report), 'application/json');
      return fileName;
    }

    if (format === 'xlsx') {
      const fileName = `taskflow_${safeSlug}_${stamp}.xlsx`;
      const bytes = await this.buildXlsxBytes(report, businessName);
      await this.platform.saveBinaryFile(
        fileName,
        bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      return fileName;
    }

    const fileName = `taskflow_${safeSlug}_${stamp}.pdf`;
    const bytes = this.buildPdfBytes(report, businessName);
    await this.platform.saveBinaryFile(fileName, bytes, 'application/pdf');
    return fileName;
  }
}
