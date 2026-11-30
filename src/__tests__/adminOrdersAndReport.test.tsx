import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminOrdersTab } from '../components/admin/AdminOrdersTab';
import { StoreSettingsProvider } from '../context/StoreSettingsContext';
import { ToastProvider } from '../context/ToastContext';
import {
  filterOrdersByDateRange,
  summarizeReport,
} from '../lib/reportExport';
import * as orderService from '../services/orderService';
import type { Order, Product } from '../types';

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: false,
  STORE_NAME: 'Jajan Salosa',
  STORE_WHATSAPP: '6281234567890',
  supabase: null,
  requireSupabase: vi.fn(),
}));

const sampleProducts: Product[] = [
  {
    id: 'prod-1',
    category_id: 'cat-1',
    name: 'Klepon Gula Aren',
    slug: 'klepon-gula-aren',
    description: 'Enak',
    price: 15000,
    stock: 30,
    image_url: null,
    gallery_images: [],
    is_active: true,
    is_featured: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  },
];

const sampleOrders: Order[] = [
  {
    id: 'ord-1',
    order_code: 'JS-20261110-001',
    customer_name: 'Andi Wijaya',
    customer_whatsapp: '628111111111',
    customer_address: 'Jl. Merdeka No. 1',
    notes: '',
    total_amount: 30000,
    status: 'completed',
    created_at: '2026-11-10T10:00:00',
    updated_at: '2026-11-10T10:00:00',
    order_items: [
      {
        id: 'oi-1',
        order_id: 'ord-1',
        product_id: 'prod-1',
        product_name: 'Klepon Gula Aren',
        unit_price: 15000,
        quantity: 2,
        subtotal: 30000,
        created_at: '2026-11-10T10:00:00',
      },
    ],
  },
  {
    id: 'ord-2',
    order_code: 'JS-20261125-002',
    customer_name: 'Rina Sari',
    customer_whatsapp: '628222222222',
    customer_address: 'Jl. Sudirman No. 5',
    notes: 'Pagi',
    total_amount: 45000,
    status: 'pending',
    created_at: '2026-11-25T14:00:00',
    updated_at: '2026-11-25T14:00:00',
    order_items: [
      {
        id: 'oi-2',
        order_id: 'ord-2',
        product_id: 'prod-1',
        product_name: 'Klepon Gula Aren',
        unit_price: 15000,
        quantity: 3,
        subtotal: 45000,
        created_at: '2026-11-25T14:00:00',
      },
    ],
  },
  {
    id: 'ord-3',
    order_code: 'JS-20261126-003',
    customer_name: 'Dodi Batal',
    customer_whatsapp: '628333333333',
    customer_address: 'Jl. Mawar No. 9',
    notes: '',
    total_amount: 15000,
    status: 'cancelled',
    created_at: '2026-11-26T09:00:00',
    updated_at: '2026-11-26T09:00:00',
    order_items: [
      {
        id: 'oi-3',
        order_id: 'ord-3',
        product_id: 'prod-1',
        product_name: 'Klepon Gula Aren',
        unit_price: 15000,
        quantity: 1,
        subtotal: 15000,
        created_at: '2026-11-26T09:00:00',
      },
    ],
  },
];

describe('Report filtering and Admin Order Edit/Delete', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('filters orders by date range and summarizes non-cancelled revenue', () => {
    const filtered = filterOrdersByDateRange(
      sampleOrders,
      '2026-11-20',
      '2026-11-30',
      'all'
    );
    expect(filtered.map((o) => o.order_code)).toEqual([
      'JS-20261125-002',
      'JS-20261126-003',
    ]);

    const summary = summarizeReport(filtered);
    expect(summary).toEqual({
      totalOrders: 2,
      completedOrders: 0,
      cancelledOrders: 1,
      totalItemsSold: 3,
      totalRevenue: 45000,
    });

    const validOnly = filterOrdersByDateRange(
      sampleOrders,
      '2026-11-01',
      '2026-11-30',
      'valid'
    );
    expect(validOnly).toHaveLength(2);
    expect(summarizeReport(validOnly).totalRevenue).toBe(75000);
  });

  it('allows admin to edit an order and delete an order', async () => {
    const updateSpy = vi
      .spyOn(orderService, 'adminUpdateOrder')
      .mockResolvedValue({
        ...sampleOrders[1],
        customer_name: 'Rina Wijaya',
        total_amount: 60000,
      });
    const deleteSpy = vi
      .spyOn(orderService, 'deleteOrder')
      .mockResolvedValue();
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    const onRefresh = vi.fn().mockResolvedValue(undefined);

    render(
      <ToastProvider>
        <StoreSettingsProvider>
          <AdminOrdersTab
            orders={sampleOrders}
            products={sampleProducts}
            onRefresh={onRefresh}
          />
        </StoreSettingsProvider>
      </ToastProvider>
    );

    // Edit JS-20261125-002
    fireEvent.click(
      screen.getByRole('button', { name: 'Ubah JS-20261125-002' })
    );

    fireEvent.change(screen.getByLabelText(/nama pelanggan/i), {
      target: { value: 'Rina Wijaya' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Tambah Klepon Gula Aren' })
    );
    fireEvent.click(
      screen.getByRole('button', { name: /simpan perubahan/i })
    );

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith({
        order_id: 'ord-2',
        customer_name: 'Rina Wijaya',
        customer_whatsapp: '628222222222',
        customer_address: 'Jl. Sudirman No. 5',
        notes: 'Pagi',
        status: 'pending',
        items: [{ product_id: 'prod-1', quantity: 4 }],
      });
    });

    // Delete JS-20261110-001
    fireEvent.click(
      screen.getByRole('button', { name: 'Hapus JS-20261110-001' })
    );

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith('ord-1');
    });
  });
});
