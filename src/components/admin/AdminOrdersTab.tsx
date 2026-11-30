import { useMemo, useState, type FormEvent } from 'react';
import {
  CalendarRange,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  MessageCircle,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useStoreSettings } from '../../context/StoreSettingsContext';
import { useToast } from '../../context/ToastContext';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_STYLES,
  formatDateTime,
  formatRupiah,
  normalizeWhatsAppNumber,
} from '../../lib/format';
import {
  exportOrdersToExcel,
  exportOrdersToPdf,
  filterOrdersByDateRange,
  summarizeReport,
  type ReportStatusFilter,
} from '../../lib/reportExport';
import {
  adminUpdateOrder,
  deleteOrder,
  updateOrderStatus,
} from '../../services/orderService';
import type { Order, OrderStatus, Product } from '../../types';

interface AdminOrdersTabProps {
  orders: Order[];
  products: Product[];
  onRefresh: () => Promise<void>;
}

interface EditableOrderItem {
  product_id: string;
  product_name: string;
  unit_price: number;
  quantity: number;
}

const STATUS_OPTIONS: OrderStatus[] = [
  'pending',
  'confirmed',
  'processing',
  'completed',
  'cancelled',
];

function toLocalDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function AdminOrdersTab({
  orders,
  products,
  onRefresh,
}: AdminOrdersTabProps) {
  const { settings } = useStoreSettings();
  const { showToast } = useToast();

  // Filter daftar pesanan
  const [statusFilter, setStatusFilter] = useState<OrderStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // State Edit Pesanan
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editName, setEditName] = useState('');
  const [editWhatsapp, setEditWhatsapp] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStatus, setEditStatus] = useState<OrderStatus>('pending');
  const [editItems, setEditItems] = useState<EditableOrderItem[]>([]);
  const [addProductId, setAddProductId] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // State Export Laporan
  const todayStr = useMemo(() => toLocalDateInput(new Date()), []);
  const monthStartStr = useMemo(() => {
    const now = new Date();
    return toLocalDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
  }, []);

  const [reportStartDate, setReportStartDate] = useState(monthStartStr);
  const [reportEndDate, setReportEndDate] = useState(todayStr);
  const [reportStatus, setReportStatus] = useState<ReportStatusFilter>('all');
  const [exportingType, setExportingType] = useState<'excel' | 'pdf' | null>(
    null
  );

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((order) => {
      const matchStatus =
        statusFilter === 'all' || order.status === statusFilter;
      const matchSearch =
        !q ||
        order.order_code.toLowerCase().includes(q) ||
        order.customer_name.toLowerCase().includes(q) ||
        order.customer_whatsapp.toLowerCase().includes(q);
      return matchStatus && matchSearch;
    });
  }, [orders, statusFilter, search]);

  const reportOrders = useMemo(
    () =>
      filterOrdersByDateRange(
        orders,
        reportStartDate,
        reportEndDate,
        reportStatus
      ),
    [orders, reportStartDate, reportEndDate, reportStatus]
  );

  const reportSummary = useMemo(
    () => summarizeReport(reportOrders),
    [reportOrders]
  );

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  function applyPreset(preset: 'today' | '7d' | 'month' | 'all') {
    const now = new Date();
    const end = toLocalDateInput(now);
    if (preset === 'today') {
      setReportStartDate(end);
      setReportEndDate(end);
    } else if (preset === '7d') {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      setReportStartDate(toLocalDateInput(d));
      setReportEndDate(end);
    } else if (preset === 'month') {
      setReportStartDate(
        toLocalDateInput(new Date(now.getFullYear(), now.getMonth(), 1))
      );
      setReportEndDate(end);
    } else {
      setReportStartDate('');
      setReportEndDate('');
    }
  }

  async function handleExport(type: 'excel' | 'pdf') {
    if (reportOrders.length === 0) {
      showToast('Tidak ada pesanan pada rentang tanggal yang dipilih.', 'error');
      return;
    }

    setExportingType(type);
    try {
      const payload = {
        orders: reportOrders,
        startDate: reportStartDate,
        endDate: reportEndDate,
        storeName: settings.store_name || 'Jajan Salosa',
      };

      if (type === 'excel') {
        await exportOrdersToExcel(payload);
        showToast('Laporan Excel (.xlsx) berhasil diunduh.');
      } else {
        await exportOrdersToPdf(payload);
        showToast('Laporan PDF (.pdf) berhasil diunduh.');
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal mengekspor laporan.',
        'error'
      );
    } finally {
      setExportingType(null);
    }
  }

  async function handleStatusChange(orderId: string, nextStatus: OrderStatus) {
    setBusyId(orderId);
    try {
      const updated = await updateOrderStatus(orderId, nextStatus);
      if (selectedOrder?.id === orderId) {
        setSelectedOrder(updated);
      }
      showToast(
        `Status pesanan ${updated.order_code} diubah ke "${ORDER_STATUS_LABELS[nextStatus]}".`
      );
      await onRefresh();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal mengubah status pesanan.',
        'error'
      );
    } finally {
      setBusyId(null);
    }
  }

  function openEditModal(order: Order) {
    setEditingOrder(order);
    setEditName(order.customer_name);
    setEditWhatsapp(order.customer_whatsapp);
    setEditAddress(order.customer_address);
    setEditNotes(order.notes || '');
    setEditStatus(order.status);

    const mappedItems: EditableOrderItem[] = (order.order_items ?? [])
      .filter((item) => Boolean(item.product_id))
      .map((item) => {
        const prod = item.product_id ? productMap.get(item.product_id) : undefined;
        return {
          product_id: item.product_id!,
          product_name: prod?.name || item.product_name,
          unit_price: prod?.price ?? item.unit_price,
          quantity: item.quantity,
        };
      });

    setEditItems(mappedItems);
    setAddProductId(products[0]?.id ?? '');
  }

  function handleAddProductToEdit() {
    if (!addProductId) return;
    const prod = productMap.get(addProductId);
    if (!prod) return;

    setEditItems((prev) => {
      const existing = prev.find((i) => i.product_id === prod.id);
      if (existing) {
        return prev.map((i) =>
          i.product_id === prod.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [
        ...prev,
        {
          product_id: prod.id,
          product_name: prod.name,
          unit_price: prod.price,
          quantity: 1,
        },
      ];
    });
  }

  function handleUpdateEditItemQty(productId: string, nextQty: number) {
    if (nextQty <= 0) {
      setEditItems((prev) => prev.filter((i) => i.product_id !== productId));
      return;
    }
    setEditItems((prev) =>
      prev.map((i) =>
        i.product_id === productId ? { ...i, quantity: nextQty } : i
      )
    );
  }

  const editPreviewTotal = useMemo(
    () =>
      editItems.reduce((sum, item) => sum + item.unit_price * item.quantity, 0),
    [editItems]
  );

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingOrder) return;

    if (editItems.length === 0) {
      showToast('Pesanan harus memiliki minimal 1 produk.', 'error');
      return;
    }

    setSavingEdit(true);
    try {
      const updated = await adminUpdateOrder({
        order_id: editingOrder.id,
        customer_name: editName.trim(),
        customer_whatsapp: editWhatsapp.trim(),
        customer_address: editAddress.trim(),
        notes: editNotes.trim(),
        status: editStatus,
        items: editItems.map((i) => ({
          product_id: i.product_id,
          quantity: i.quantity,
        })),
      });

      if (selectedOrder?.id === editingOrder.id) {
        setSelectedOrder(updated);
      }
      setEditingOrder(null);
      showToast(`Pesanan ${updated.order_code} berhasil diperbarui.`);
      await onRefresh();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal memperbarui pesanan.',
        'error'
      );
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDeleteOrder(order: Order) {
    const confirmed = window.confirm(
      `Hapus pesanan ${order.order_code} atas nama "${order.customer_name}"? Stok produk akan dipulihkan otomatis jika pesanan belum dibatalkan.`
    );
    if (!confirmed) return;

    setBusyId(order.id);
    try {
      await deleteOrder(order.id);
      if (selectedOrder?.id === order.id) {
        setSelectedOrder(null);
      }
      showToast(`Pesanan ${order.order_code} berhasil dihapus.`);
      await onRefresh();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal menghapus pesanan.',
        'error'
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Panel Export Laporan Excel & PDF */}
      <section className="bg-white rounded-2xl border border-[#EFE2D3] p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#FDF1E6] text-[#D95D24] flex items-center justify-center shrink-0">
              <CalendarRange className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-sm sm:text-base text-[#2C1810]">
                Export Laporan Penjualan (Excel &amp; PDF)
              </h2>
              <p className="text-xs text-[#7D5A44]">
                Pilih rentang tanggal dan status pesanan untuk mengunduh laporan.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'today', label: 'Hari Ini' },
                { id: '7d', label: '7 Hari' },
                { id: 'month', label: 'Bulan Ini' },
                { id: 'all', label: 'Semua' },
              ] as const
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset.id)}
                className="px-2.5 py-1 rounded-lg bg-[#FAF2E6] hover:bg-[#F4E2CC] text-[#5C3A28] text-xs font-semibold cursor-pointer"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div>
            <label
              htmlFor="report_start_date"
              className="block text-[11px] font-bold text-[#5C3A28] mb-1"
            >
              Dari Tanggal
            </label>
            <input
              id="report_start_date"
              type="date"
              value={reportStartDate}
              onChange={(e) => setReportStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#E5D5C3] bg-[#FFFBF5] text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="report_end_date"
              className="block text-[11px] font-bold text-[#5C3A28] mb-1"
            >
              Sampai Tanggal
            </label>
            <input
              id="report_end_date"
              type="date"
              value={reportEndDate}
              onChange={(e) => setReportEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#E5D5C3] bg-[#FFFBF5] text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="report_status"
              className="block text-[11px] font-bold text-[#5C3A28] mb-1"
            >
              Filter Status Laporan
            </label>
            <select
              id="report_status"
              value={reportStatus}
              onChange={(e) =>
                setReportStatus(e.target.value as ReportStatusFilter)
              }
              className="w-full px-3 py-2 rounded-xl border border-[#E5D5C3] bg-[#FFFBF5] text-sm font-medium text-[#2C1810]"
            >
              <option value="all">Semua Status</option>
              <option value="valid">Non-Batal (Omzet Valid)</option>
              {STATUS_OPTIONS.map((status) => (
                <option key={status} value={status}>
                  {ORDER_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              disabled={exportingType !== null || reportOrders.length === 0}
              onClick={() => handleExport('excel')}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs sm:text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {exportingType === 'excel' ? 'Proses...' : 'Excel'}
            </button>
            <button
              type="button"
              disabled={exportingType !== null || reportOrders.length === 0}
              onClick={() => handleExport('pdf')}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#2C1810] hover:bg-[#462619] text-white text-xs sm:text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              {exportingType === 'pdf' ? 'Proses...' : 'PDF'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 pt-2 border-t border-[#F4EAE0] text-xs text-[#6E4934]">
          <span>
            Pesanan di rentang ini:{' '}
            <strong className="text-[#2C1810]">
              {reportSummary.totalOrders}
            </strong>
          </span>
          <span>
            Item terjual:{' '}
            <strong className="text-[#2C1810]">
              {reportSummary.totalItemsSold} pcs
            </strong>
          </span>
          <span>
            Total omzet:{' '}
            <strong className="text-[#D95D24]">
              {formatRupiah(reportSummary.totalRevenue)}
            </strong>
          </span>
        </div>
      </section>

      {/* Filter Tabel Pesanan */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="w-4 h-4 text-[#8C6D58] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kode pesanan atau nama..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E5D5C3] bg-white text-sm"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as OrderStatus | 'all')
          }
          aria-label="Filter status pesanan"
          className="px-3 py-2 rounded-xl border border-[#E5D5C3] bg-white text-sm font-medium text-[#2C1810]"
        >
          <option value="all">Semua Status Pesanan</option>
          {STATUS_OPTIONS.map((status) => (
            <option key={status} value={status}>
              {ORDER_STATUS_LABELS[status]}
            </option>
          ))}
        </select>
      </div>

      {filteredOrders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#EFE2D3] p-8 text-center text-sm text-[#7D5A44]">
          Belum ada pesanan yang sesuai filter.
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-[#EFE2D3] overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FAF2E6] text-[#5C3A28] text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3 font-bold">Kode &amp; Tanggal</th>
                  <th className="px-4 py-3 font-bold">Pelanggan</th>
                  <th className="px-4 py-3 font-bold">Total</th>
                  <th className="px-4 py-3 font-bold">Status</th>
                  <th className="px-4 py-3 font-bold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4EAE0]">
                {filteredOrders.map((order) => (
                  <tr key={order.id} className="hover:bg-[#FFFBF5]">
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#2C1810]">
                        {order.order_code}
                      </div>
                      <div className="text-xs text-[#8C6D58]">
                        {formatDateTime(order.created_at)}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#2C1810]">
                        {order.customer_name}
                      </div>
                      <div className="text-xs text-[#8C6D58]">
                        {order.customer_whatsapp}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-extrabold text-[#D95D24]">
                      {formatRupiah(order.total_amount)}
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={order.status}
                        disabled={busyId === order.id}
                        onChange={(e) =>
                          handleStatusChange(
                            order.id,
                            e.target.value as OrderStatus
                          )
                        }
                        aria-label={`Ubah status pesanan ${order.order_code}`}
                        className={`px-2.5 py-1 rounded-full text-xs font-bold border cursor-pointer ${ORDER_STATUS_STYLES[order.status]}`}
                      >
                        {STATUS_OPTIONS.map((status) => (
                          <option key={status} value={status}>
                            {ORDER_STATUS_LABELS[status]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedOrder(order)}
                          aria-label={`Detail ${order.order_code}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FDF1E6] hover:bg-[#FCE3CE] text-[#B44312] text-xs font-bold cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Detail</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(order)}
                          aria-label={`Ubah ${order.order_code}`}
                          className="p-2 rounded-lg text-[#5C3A28] hover:bg-[#FAF2E6] hover:text-[#D95D24] cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => handleDeleteOrder(order)}
                          aria-label={`Hapus ${order.order_code}`}
                          className="p-2 rounded-lg text-stone-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Detail Pesanan */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-[#EFE2D3] w-full max-w-lg max-h-[92vh] overflow-y-auto p-5 sm:p-6 shadow-xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-[#8C6D58]">
                  Detail Pesanan
                </span>
                <h2 className="font-[var(--font-display)] text-xl font-bold text-[#2C1810]">
                  {selectedOrder.order_code}
                </h2>
                <p className="text-xs text-[#8C6D58]">
                  {formatDateTime(selectedOrder.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 rounded-lg text-[#8C6D58] hover:bg-[#FAF2E6]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#FFFBF5] border border-[#EFE2D3] p-4 space-y-2.5 text-sm">
              <div className="flex justify-between gap-2">
                <span className="text-[#8C6D58]">Pelanggan</span>
                <span className="font-bold text-[#2C1810] text-right">
                  {selectedOrder.customer_name}
                </span>
              </div>
              <div className="flex justify-between gap-2 items-center">
                <span className="text-[#8C6D58]">WhatsApp</span>
                <a
                  href={`https://wa.me/${normalizeWhatsAppNumber(selectedOrder.customer_whatsapp)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-bold text-[#15803D] hover:underline"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  {selectedOrder.customer_whatsapp}
                </a>
              </div>
              <div>
                <span className="text-[#8C6D58] block">Alamat Pengiriman</span>
                <p className="font-medium text-[#2C1810] mt-0.5">
                  {selectedOrder.customer_address}
                </p>
              </div>
              {selectedOrder.notes && (
                <div>
                  <span className="text-[#8C6D58] block">Catatan</span>
                  <p className="font-medium text-[#2C1810] mt-0.5">
                    {selectedOrder.notes}
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#8C6D58]">
                Item Pesanan
              </h3>
              <div className="rounded-2xl border border-[#EFE2D3] divide-y divide-[#F4EAE0]">
                {(selectedOrder.order_items ?? []).map((item) => (
                  <div
                    key={item.id}
                    className="p-3 flex items-center justify-between gap-3 text-sm"
                  >
                    <div>
                      <div className="font-semibold text-[#2C1810]">
                        {item.product_name}
                      </div>
                      <div className="text-xs text-[#8C6D58]">
                        {item.quantity} x {formatRupiah(item.unit_price)}
                      </div>
                    </div>
                    <div className="font-bold text-[#2C1810]">
                      {formatRupiah(item.subtotal)}
                    </div>
                  </div>
                ))}
                <div className="p-3 bg-[#FAF2E6] flex items-center justify-between font-extrabold text-sm">
                  <span>Total Pembayaran</span>
                  <span className="text-[#D95D24]">
                    {formatRupiah(selectedOrder.total_amount)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#F4EAE0]">
              <select
                value={selectedOrder.status}
                disabled={busyId === selectedOrder.id}
                onChange={(e) =>
                  handleStatusChange(
                    selectedOrder.id,
                    e.target.value as OrderStatus
                  )
                }
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${ORDER_STATUS_STYLES[selectedOrder.status]}`}
              >
                {STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>
                    {ORDER_STATUS_LABELS[status]}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedOrder;
                    setSelectedOrder(null);
                    openEditModal(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FDF1E6] hover:bg-[#FCE3CE] text-[#B44312] text-xs font-bold cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Ubah Pesanan
                </button>
                <button
                  type="button"
                  disabled={busyId === selectedOrder.id}
                  onClick={() => handleDeleteOrder(selectedOrder)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  className="px-4 py-2 rounded-xl bg-[#2C1810] text-white text-xs font-bold cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Ubah Pesanan */}
      {editingOrder && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-[#EFE2D3] w-full max-w-xl max-h-[92vh] overflow-y-auto p-5 sm:p-6 shadow-xl">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-[#8C6D58]">
                  Ubah Pesanan
                </span>
                <h2 className="font-[var(--font-display)] text-xl font-bold text-[#2C1810]">
                  {editingOrder.order_code}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setEditingOrder(null)}
                className="p-1.5 rounded-lg text-[#8C6D58] hover:bg-[#FAF2E6]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="edit_customer_name"
                    className="block text-xs font-bold text-[#5C3A28] mb-1"
                  >
                    Nama Pelanggan *
                  </label>
                  <input
                    id="edit_customer_name"
                    type="text"
                    required
                    minLength={2}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5D5C3] bg-[#FFFBF5] text-sm"
                  />
                </div>

                <div>
                  <label
                    htmlFor="edit_customer_whatsapp"
                    className="block text-xs font-bold text-[#5C3A28] mb-1"
                  >
                    No. WhatsApp *
                  </label>
                  <input
                    id="edit_customer_whatsapp"
                    type="tel"
                    required
                    value={editWhatsapp}
                    onChange={(e) => setEditWhatsapp(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5D5C3] bg-[#FFFBF5] text-sm"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="edit_customer_address"
                  className="block text-xs font-bold text-[#5C3A28] mb-1"
                >
                  Alamat Pengiriman *
                </label>
                <textarea
                  id="edit_customer_address"
                  required
                  rows={2}
                  minLength={5}
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E5D5C3] bg-[#FFFBF5] text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="edit_notes"
                    className="block text-xs font-bold text-[#5C3A28] mb-1"
                  >
                    Catatan
                  </label>
                  <input
                    id="edit_notes"
                    type="text"
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5D5C3] bg-[#FFFBF5] text-sm"
                  />
                </div>

                <div>
                  <label
                    htmlFor="edit_order_status"
                    className="block text-xs font-bold text-[#5C3A28] mb-1"
                  >
                    Status Pesanan
                  </label>
                  <select
                    id="edit_order_status"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as OrderStatus)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E5D5C3] bg-[#FFFBF5] text-sm font-semibold"
                  >
                    {STATUS_OPTIONS.map((status) => (
                      <option key={status} value={status}>
                        {ORDER_STATUS_LABELS[status]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Daftar Item yang Bisa Diubah */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#5C3A28]">
                    Item Pesanan *
                  </label>
                  <span className="text-xs font-extrabold text-[#D95D24]">
                    Estimasi Total: {formatRupiah(editPreviewTotal)}
                  </span>
                </div>

                {editItems.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-rose-300 bg-rose-50 p-3 text-xs text-rose-700">
                    Belum ada produk dipilih. Tambahkan minimal 1 produk di
                    bawah ini.
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[#EFE2D3] divide-y divide-[#F4EAE0]">
                    {editItems.map((item) => (
                      <div
                        key={item.product_id}
                        className="p-3 flex items-center justify-between gap-2 text-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-[#2C1810] truncate">
                            {item.product_name}
                          </div>
                          <div className="text-xs text-[#8C6D58]">
                            {formatRupiah(item.unit_price)} / pcs
                          </div>
                        </div>

                        <div className="inline-flex items-center rounded-xl border border-[#E5D5C3] bg-[#FFFBF5]">
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateEditItemQty(
                                item.product_id,
                                item.quantity - 1
                              )
                            }
                            aria-label={`Kurangi ${item.product_name}`}
                            className="p-1.5 text-[#5C3A28] hover:text-[#D95D24] cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-8 text-center text-xs font-bold">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateEditItemQty(
                                item.product_id,
                                item.quantity + 1
                              )
                            }
                            aria-label={`Tambah ${item.product_name}`}
                            className="p-1.5 text-[#5C3A28] hover:text-[#D95D24] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="font-bold text-xs sm:text-sm text-[#2C1810] w-20 text-right shrink-0">
                          {formatRupiah(item.unit_price * item.quantity)}
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateEditItemQty(item.product_id, 0)
                          }
                          aria-label={`Hapus item ${item.product_name}`}
                          className="p-1.5 text-stone-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {products.length > 0 && (
                  <div className="flex gap-2 pt-1">
                    <select
                      value={addProductId}
                      onChange={(e) => setAddProductId(e.target.value)}
                      aria-label="Pilih produk untuk ditambahkan"
                      className="flex-1 px-3 py-2 rounded-xl border border-[#E5D5C3] bg-[#FFFBF5] text-xs sm:text-sm"
                    >
                      {products.map((prod) => (
                        <option key={prod.id} value={prod.id}>
                          {prod.name} — {formatRupiah(prod.price)} (Stok:{' '}
                          {prod.stock})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddProductToEdit}
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#FDF1E6] hover:bg-[#FCE3CE] text-[#B44312] text-xs font-bold shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Tambah Item
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#F4EAE0]">
                <button
                  type="button"
                  onClick={() => setEditingOrder(null)}
                  className="px-4 py-2.5 rounded-xl border border-[#E5D5C3] text-sm font-semibold text-[#5C3A28] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingEdit || editItems.length === 0}
                  className="px-5 py-2.5 rounded-xl bg-[#D95D24] hover:bg-[#B94B19] text-white text-sm font-bold disabled:opacity-60 cursor-pointer"
                >
                  {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
