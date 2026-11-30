import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminProductsTab } from '../components/admin/AdminProductsTab';
import { CartProvider } from '../context/CartContext';
import { ToastProvider } from '../context/ToastContext';
import { ProductDetailPage } from '../pages/ProductDetailPage';
import * as catalogService from '../services/catalogService';
import type { Category, Product } from '../types';

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  STORE_NAME: 'Jajan Salosa',
  STORE_WHATSAPP: '6281234567890',
  supabase: {},
  requireSupabase: vi.fn(),
}));

const sampleCategories: Category[] = [
  {
    id: 'cat-1',
    name: 'Kue Basah',
    slug: 'kue-basah',
    description: 'Kue tradisional',
    sort_order: 1,
    created_at: '2026-11-25T00:00:00Z',
    updated_at: '2026-11-25T00:00:00Z',
  },
];

const multiPhotoProduct: Product = {
  id: 'prod-1',
  category_id: 'cat-1',
  name: 'Klepon Gula Aren Premium',
  slug: 'klepon-gula-aren-premium',
  description: 'Klepon lembut isi gula aren',
  price: 15000,
  stock: 20,
  image_url: 'https://example.com/klepon-main.jpg',
  gallery_images: [
    'https://example.com/klepon-main.jpg',
    'https://example.com/klepon-2.jpg',
    'https://example.com/klepon-3.jpg',
  ],
  is_active: true,
  is_featured: true,
  created_at: '2026-11-25T00:00:00Z',
  updated_at: '2026-11-25T00:00:00Z',
  categories: { id: 'cat-1', name: 'Kue Basah', slug: 'kue-basah' },
};

describe('Multi-photo Product Gallery & Featured Image', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('displays featured main photo first and switches active photo on thumbnail click', async () => {
    vi.spyOn(catalogService, 'fetchProductBySlugOrId').mockResolvedValue(
      multiPhotoProduct
    );
    vi.spyOn(catalogService, 'fetchProducts').mockResolvedValue([
      multiPhotoProduct,
    ]);

    render(
      <MemoryRouter initialEntries={['/produk/klepon-gula-aren-premium']}>
        <ToastProvider>
          <CartProvider>
            <Routes>
              <Route path="/produk/:slug" element={<ProductDetailPage />} />
            </Routes>
          </CartProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    const mainImg = await screen.findByAltText(
      'Klepon Gula Aren Premium - foto 1'
    );
    expect(mainImg).toHaveAttribute('src', 'https://example.com/klepon-main.jpg');

    const thumb2 = screen.getByRole('button', { name: 'Lihat foto 2' });
    fireEvent.click(thumb2);

    const switchedImg = await screen.findByAltText(
      'Klepon Gula Aren Premium - foto 2'
    );
    expect(switchedImg).toHaveAttribute('src', 'https://example.com/klepon-2.jpg');
  });

  it('allows admin to add multiple photos and pick a featured primary image', async () => {
    const updateSpy = vi
      .spyOn(catalogService, 'updateProduct')
      .mockResolvedValue({
        ...multiPhotoProduct,
        image_url: 'https://example.com/klepon-2.jpg',
      });
    vi.spyOn(catalogService, 'deleteProductImageByUrl').mockResolvedValue();

    const onRefresh = vi.fn().mockResolvedValue(undefined);

    render(
      <ToastProvider>
        <AdminProductsTab
          products={[multiPhotoProduct]}
          categories={sampleCategories}
          onRefresh={onRefresh}
        />
      </ToastProvider>
    );

    fireEvent.click(
      screen.getByRole('button', { name: /edit klepon gula aren premium/i })
    );

    const urlInput = screen.getByPlaceholderText(
      /tempel url foto lalu klik tambah/i
    );
    fireEvent.change(urlInput, {
      target: { value: 'https://example.com/klepon-4.jpg' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^tambah$/i }));

    // Set the second photo as primary ("Jadikan Utama")
    const makePrimaryButtons = screen.getAllByRole('button', {
      name: /jadikan utama/i,
    });
    fireEvent.click(makePrimaryButtons[0]);

    fireEvent.click(screen.getByRole('button', { name: /simpan produk/i }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        'prod-1',
        expect.objectContaining({
          image_url: 'https://example.com/klepon-2.jpg',
          gallery_images: [
            'https://example.com/klepon-main.jpg',
            'https://example.com/klepon-2.jpg',
            'https://example.com/klepon-3.jpg',
            'https://example.com/klepon-4.jpg',
          ],
        })
      );
    });
  });
});
