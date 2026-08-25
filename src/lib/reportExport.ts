import { jsPDF } from 'jspdf'
import * as XLSX from 'xlsx'
import type { ReportDataset } from '../types/reports'

const FONT = 'helvetica'
const MARGIN = 10
const ROW_H = 6
const HDR_H = 7
const FONT_SIZE = 7

function clipText(doc: jsPDF, text: string, maxW: number): string {
  const value = text ?? ''
  if (!value || doc.getTextWidth(value) <= maxW) return value
  let clipped = value
  while (clipped.length > 1 && doc.getTextWidth(`${clipped}…`) > maxW) {
    clipped = clipped.slice(0, -1)
  }
  return `${clipped}…`
}

function cellValue(row: Record<string, string | number | null>, key: string): string {
  const v = row[key]
  if (v == null) return ''
  return String(v)
}

export function exportReportPdf(dataset: ReportDataset): void {
  if (dataset.columns.length === 0) return

  const landscape = dataset.columns.length > 5
  const doc = new jsPDF({
    unit: 'mm',
    format: 'a4',
    orientation: landscape ? 'landscape' : 'portrait',
  })

  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const contentW = pageW - MARGIN * 2
  const colW = contentW / dataset.columns.length

  let y = MARGIN

  doc.setFont(FONT, 'bold')
  doc.setFontSize(12)
  doc.setTextColor(0, 0, 0)
  doc.text(dataset.title, MARGIN, y)
  y += 8

  doc.setFontSize(8)
  doc.setFont(FONT, 'normal')
  doc.text(`Generated ${new Date().toLocaleString()} · ${dataset.rows.length} row(s)`, MARGIN, y)
  y += 6

  function drawHeaderRow() {
    doc.setFont(FONT, 'bold')
    doc.setFontSize(FONT_SIZE)
    let x = MARGIN
    for (const col of dataset.columns) {
      doc.setDrawColor(0, 0, 0)
      doc.rect(x, y, colW, HDR_H)
      doc.text(clipText(doc, col.label, colW - 2), x + 1, y + 4.8)
      x += colW
    }
    y += HDR_H
  }

  function ensureSpace(needed: number) {
    if (y + needed > pageH - MARGIN) {
      doc.addPage()
      y = MARGIN
      drawHeaderRow()
    }
  }

  drawHeaderRow()

  doc.setFont(FONT, 'normal')
  for (const row of dataset.rows) {
    ensureSpace(ROW_H)
    let x = MARGIN
    for (const col of dataset.columns) {
      doc.setDrawColor(0, 0, 0)
      doc.rect(x, y, colW, ROW_H)
      doc.text(clipText(doc, cellValue(row, col.key), colW - 2), x + 1, y + 4.2)
      x += colW
    }
    y += ROW_H
  }

  const safeTitle = dataset.title.replace(/[^\w-]+/g, '_')
  doc.save(`Report_${safeTitle}.pdf`)
}

export function exportReportExcel(dataset: ReportDataset): void {
  if (dataset.columns.length === 0) return

  const headerRow = dataset.columns.map((c) => c.label)
  const dataRows = dataset.rows.map((row) =>
    dataset.columns.map((col) => {
      const v = row[col.key]
      return v ?? ''
    }),
  )

  const sheet = XLSX.utils.aoa_to_sheet([headerRow, ...dataRows])
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, dataset.title.slice(0, 31))

  const safeTitle = dataset.title.replace(/[^\w-]+/g, '_')
  XLSX.writeFile(workbook, `Report_${safeTitle}.xlsx`)
}
