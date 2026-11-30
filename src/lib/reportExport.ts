import {
  ORDER_STATUS_LABELS,
  formatDateTime,
  formatRupiah,
  slugify,
} from './format';
import type { Order, OrderStatus } from '../types';

export type ReportStatusFilter = OrderStatus | 'all' | 'valid';

export interface ReportSummary {
  totalOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  totalItemsSold: number;
  totalRevenue: number;
}

export function filterOrdersByDateRange(
  orders: Order[],
  startDate: string,
  endDate: string,
  statusFilter: ReportStatusFilter = 'all'
): Order[] {
  const startMs = startDate
    ? new Date(`${startDate}T00:00:00`).getTime()
    : Number.NEGATIVE_INFINITY;
  const endMs = endDate
    ? new Date(`${endDate}T23:59:59.999`).getTime()
    : Number.POSITIVE_INFINITY;

  return orders.filter((order) => {
    const createdMs = new Date(order.created_at).getTime();
    if (Number.isNaN(createdMs)) return false;

    const inRange = createdMs >= startMs && createdMs <= endMs;
    if (!inRange) return false;

    if (statusFilter === 'all') return true;
    if (statusFilter === 'valid') return order.status !== 'cancelled';
    return order.status === statusFilter;
  });
}

export function summarizeReport(orders: Order[]): ReportSummary {
  let completedOrders = 0;
  let cancelledOrders = 0;
  let totalItemsSold = 0;
  let totalRevenue = 0;

  for (const order of orders) {
    if (order.status === 'completed') completedOrders += 1;
    if (order.status === 'cancelled') {
      cancelledOrders += 1;
      continue;
    }
    totalRevenue += order.total_amount;
    for (const item of order.order_items ?? []) {
      totalItemsSold += item.quantity;
    }
  }

  return {
    totalOrders: orders.length,
    completedOrders,
    cancelledOrders,
    totalItemsSold,
    totalRevenue,
  };
}

function buildRangeLabel(startDate: string, endDate: string): string {
  if (startDate && endDate) return `${startDate} s/d ${endDate}`;
  if (startDate) return `Mulai ${startDate}`;
  if (endDate) return `Sampai ${endDate}`;
  return 'Semua Waktu';
}

function buildFileSuffix(startDate: string, endDate: string): string {
  if (startDate && endDate) return `${startDate}_sd_${endDate}`;
  if (startDate) return `dari_${startDate}`;
  if (endDate) return `sampai_${endDate}`;
  return 'semua-waktu';
}

export async function exportOrdersToExcel(params: {
  orders: Order[];
  startDate: string;
  endDate: string;
  storeName: string;
}): Promise<void> {
  const { orders, startDate, endDate, storeName } = params;
  const XLSX = await import('xlsx');

  const summary = summarizeReport(orders);
  const rangeLabel = buildRangeLabel(startDate, endDate);

  const summaryRows = [
    { Keterangan: 'Nama Toko', Nilai: storeName },
    { Keterangan: 'Periode Laporan', Nilai: rangeLabel },
    { Keterangan: 'Tanggal Export', Nilai: formatDateTime(new Date().toISOString()) },
    { Keterangan: 'Total Pesanan', Nilai: summary.totalOrders },
    { Keterangan: 'Pesanan Selesai', Nilai: summary.completedOrders },
    { Keterangan: 'Pesanan Dibatalkan', Nilai: summary.cancelledOrders },
    { Keterangan: 'Total Item Terjual (Non-Batal)', Nilai: summary.totalItemsSold },
    { Keterangan: 'Total Pendapatan (Rp)', Nilai: summary.totalRevenue },
  ];

  const orderRows = orders.map((order, idx) => ({
    No: idx + 1,
    'Kode Pesanan': order.order_code,
    Tanggal: formatDateTime(order.created_at),
    'Nama Pelanggan': order.customer_name,
    'No. WhatsApp': order.customer_whatsapp,
    Alamat: order.customer_address,
    Catatan: order.notes || '-',
    Status: ORDER_STATUS_LABELS[order.status],
    'Rincian Produk': (order.order_items ?? [])
      .map((i) => `${i.product_name} (${i.quantity}x)`)
      .join(', '),
    'Total (Rp)': order.total_amount,
  }));

  const itemRows: Array<Record<string, string | number>> = [];
  for (const order of orders) {
    for (const item of order.order_items ?? []) {
      itemRows.push({
        'Kode Pesanan': order.order_code,
        Tanggal: formatDateTime(order.created_at),
        Pelanggan: order.customer_name,
        'Nama Produk': item.product_name,
        'Harga Satuan (Rp)': item.unit_price,
        Jumlah: item.quantity,
        'Subtotal (Rp)': item.subtotal,
        'Status Pesanan': ORDER_STATUS_LABELS[order.status],
      });
    }
  }

  const workbook = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  const wsOrders = XLSX.utils.json_to_sheet(orderRows);
  const wsItems = XLSX.utils.json_to_sheet(itemRows);

  wsSummary['!cols'] = [{ wch: 32 }, { wch: 36 }];
  wsOrders['!cols'] = [
    { wch: 5 },
    { wch: 20 },
    { wch: 20 },
    { wch: 22 },
    { wch: 18 },
    { wch: 32 },
    { wch: 22 },
    { wch: 20 },
    { wch: 36 },
    { wch: 15 },
  ];
  wsItems['!cols'] = [
    { wch: 20 },
    { wch: 20 },
    { wch: 22 },
    { wch: 28 },
    { wch: 18 },
    { wch: 10 },
    { wch: 16 },
    { wch: 20 },
  ];

  XLSX.utils.book_append_sheet(workbook, wsSummary, 'Ringkasan');
  XLSX.utils.book_append_sheet(workbook, wsOrders, 'Daftar Pesanan');
  XLSX.utils.book_append_sheet(workbook, wsItems, 'Detail Item');

  const fileName = `Laporan-Penjualan-${slugify(storeName) || 'jajan-salosa'}_${buildFileSuffix(startDate, endDate)}.xlsx`;
  XLSX.writeFile(workbook, fileName);
}

export async function exportOrdersToPdf(params: {
  orders: Order[];
  startDate: string;
  endDate: string;
  storeName: string;
}): Promise<void> {
  const { orders, startDate, endDate, storeName } = params;
  const { jsPDF } = await import('jspdf');
  const autoTableModule = await import('jspdf-autotable');
  const autoTable = autoTableModule.default;

  const summary = summarizeReport(orders);
  const rangeLabel = buildRangeLabel(startDate, endDate);

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  doc.setFontSize(16);
  doc.setTextColor(44, 24, 16);
  doc.text(`Laporan Penjualan — ${storeName}`, 14, 16);

  doc.setFontSize(10);
  doc.setTextColor(110, 73, 52);
  doc.text(
    `Periode: ${rangeLabel}   |   Dicetak: ${formatDateTime(new Date().toISOString())}`,
    14,
    23
  );

  doc.setFontSize(10);
  doc.setTextColor(44, 24, 16);
  doc.text(
    `Total Pesanan: ${summary.totalOrders}   |   Selesai: ${summary.completedOrders}   |   Dibatalkan: ${summary.cancelledOrders}   |   Item Terjual: ${summary.totalItemsSold} pcs   |   Total Omzet: ${formatRupiah(summary.totalRevenue)}`,
    14,
    30
  );

  const body = orders.map((order, idx) => [
    String(idx + 1),
    order.order_code,
    formatDateTime(order.created_at),
    `${order.customer_name}\n${order.customer_whatsapp}`,
    (order.order_items ?? [])
      .map((i) => `${i.product_name} (${i.quantity}x)`)
      .join(', '),
    ORDER_STATUS_LABELS[order.status],
    formatRupiah(order.total_amount),
  ]);

  autoTable(doc, {
    startY: 35,
    head: [['No', 'Kode', 'Tanggal', 'Pelanggan', 'Produk', 'Status', 'Total']],
    body,
    styles: {
      fontSize: 8.5,
      cellPadding: 2.5,
      valign: 'top',
    },
    headStyles: {
      fillColor: [217, 93, 36],
      textColor: 255,
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [255, 251, 245],
    },
    columnStyles: {
      0: { cellWidth: 10 },
      1: { cellWidth: 34 },
      2: { cellWidth: 34 },
      3: { cellWidth: 42 },
      4: { cellWidth: 85 },
      5: { cellWidth: 32 },
      6: { cellWidth: 32, halign: 'right' },
    },
  });

  const fileName = `Laporan-Penjualan-${slugify(storeName) || 'jajan-salosa'}_${buildFileSuffix(startDate, endDate)}.pdf`;
  doc.save(fileName);
}
