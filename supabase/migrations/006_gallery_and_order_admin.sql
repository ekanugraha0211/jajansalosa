-- ============================================================================
-- JAJAN SALOSA - 006_gallery_and_order_admin.sql
-- 1. Tambah kolom gallery_images pada tabel products untuk multi-foto produk
-- 2. Trigger pemulihan stok saat admin menghapus pesanan
-- 3. RPC admin_update_order untuk ubah pesanan oleh admin secara atomik
-- ============================================================================

-- 1. Multi-foto produk (image_url tetap menjadi foto utama/unggulan)
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS gallery_images text[] NOT NULL DEFAULT '{}'::text[];

UPDATE public.products
SET gallery_images = ARRAY[image_url]
WHERE image_url IS NOT NULL
  AND (gallery_images IS NULL OR array_length(gallery_images, 1) IS NULL);

-- 2. Perbarui trigger status pesanan agar dapat dilewati oleh RPC admin_update_order
CREATE OR REPLACE FUNCTION public.handle_order_status_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item RECORD;
BEGIN
  IF current_setting('app.skip_order_stock_trigger', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF OLD.status <> 'cancelled' AND NEW.status = 'cancelled' THEN
    FOR v_item IN
      SELECT product_id, quantity
      FROM public.order_items
      WHERE order_id = NEW.id AND product_id IS NOT NULL
    LOOP
      UPDATE public.products
      SET stock = stock + v_item.quantity
      WHERE id = v_item.product_id;
    END LOOP;
  ELSIF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
    FOR v_item IN
      SELECT oi.product_id, oi.quantity, p.stock, p.name
      FROM public.order_items oi
      JOIN public.products p ON p.id = oi.product_id
      WHERE oi.order_id = NEW.id AND oi.product_id IS NOT NULL
      FOR UPDATE OF p
    LOOP
      IF v_item.stock < v_item.quantity THEN
        RAISE EXCEPTION 'Stok produk "%" tidak mencukupi untuk mengaktifkan kembali pesanan ini', v_item.name;
      END IF;
      UPDATE public.products
      SET stock = stock - v_item.quantity
      WHERE id = v_item.product_id;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

-- 3. Trigger pemulihan stok saat admin menghapus pesanan
CREATE OR REPLACE FUNCTION public.handle_order_delete_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item RECORD;
BEGIN
  IF OLD.status <> 'cancelled' THEN
    FOR v_item IN
      SELECT product_id, quantity
      FROM public.order_items
      WHERE order_id = OLD.id AND product_id IS NOT NULL
    LOOP
      UPDATE public.products
      SET stock = stock + v_item.quantity
      WHERE id = v_item.product_id;
    END LOOP;
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_delete_stock ON public.orders;
CREATE TRIGGER trg_orders_delete_stock
  BEFORE DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.handle_order_delete_stock();

-- 4. RPC Khusus Admin untuk Mengubah Pesanan (data pelanggan, status, & item)
CREATE OR REPLACE FUNCTION public.admin_update_order(
  p_order_id uuid,
  p_customer_name text,
  p_customer_whatsapp text,
  p_customer_address text,
  p_notes text DEFAULT '',
  p_status text DEFAULT 'pending',
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := trim(coalesce(p_customer_name, ''));
  v_whatsapp text := regexp_replace(coalesce(p_customer_whatsapp, ''), '[^0-9+]', '', 'g');
  v_address text := trim(coalesce(p_customer_address, ''));
  v_notes text := trim(coalesce(p_notes, ''));
  v_order public.orders%ROWTYPE;
  v_old_item RECORD;
  v_item RECORD;
  v_product public.products%ROWTYPE;
  v_subtotal integer;
  v_total_amount integer := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya admin yang dapat mengubah pesanan.';
  END IF;

  IF char_length(v_name) < 2 THEN
    RAISE EXCEPTION 'Nama pelanggan minimal 2 karakter.';
  END IF;

  IF char_length(regexp_replace(v_whatsapp, '[^0-9]', '', 'g')) < 8 THEN
    RAISE EXCEPTION 'Nomor WhatsApp tidak valid.';
  END IF;

  IF char_length(v_address) < 5 THEN
    RAISE EXCEPTION 'Alamat pengiriman minimal 5 karakter.';
  END IF;

  IF p_status NOT IN ('pending', 'confirmed', 'processing', 'completed', 'cancelled') THEN
    RAISE EXCEPTION 'Status pesanan tidak valid.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Pesanan harus memiliki minimal 1 produk.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pesanan tidak ditemukan.';
  END IF;

  -- Validasi struktur item baru
  FOR v_item IN
    SELECT
      (elem->>'product_id')::uuid AS product_id,
      sum((elem->>'quantity')::integer)::integer AS quantity
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::uuid
    ORDER BY (elem->>'product_id')::uuid
  LOOP
    IF v_item.product_id IS NULL OR v_item.quantity IS NULL OR v_item.quantity <= 0 THEN
      RAISE EXCEPTION 'Jumlah produk harus lebih dari 0.';
    END IF;
    IF v_item.quantity > 999 THEN
      RAISE EXCEPTION 'Maksimal 999 unit per produk dalam satu pesanan.';
    END IF;
  END LOOP;

  -- Kembalikan stok lama jika pesanan sebelumnya bukan cancelled
  IF v_order.status <> 'cancelled' THEN
    FOR v_old_item IN
      SELECT product_id, quantity
      FROM public.order_items
      WHERE order_id = p_order_id AND product_id IS NOT NULL
    LOOP
      UPDATE public.products
      SET stock = stock + v_old_item.quantity
      WHERE id = v_old_item.product_id;
    END LOOP;
  END IF;

  DELETE FROM public.order_items WHERE order_id = p_order_id;

  -- Masukkan item baru dan hitung total ulang dari harga resmi produk
  FOR v_item IN
    SELECT
      (elem->>'product_id')::uuid AS product_id,
      sum((elem->>'quantity')::integer)::integer AS quantity
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::uuid
    ORDER BY (elem->>'product_id')::uuid
  LOOP
    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Salah satu produk tidak ditemukan di katalog.';
    END IF;

    IF p_status <> 'cancelled' AND v_product.stock < v_item.quantity THEN
      RAISE EXCEPTION 'Stok "%" tersisa % pcs, tidak mencukupi (% pcs).',
        v_product.name, v_product.stock, v_item.quantity;
    END IF;

    v_subtotal := v_product.price * v_item.quantity;
    v_total_amount := v_total_amount + v_subtotal;

    INSERT INTO public.order_items (
      order_id, product_id, product_name, unit_price, quantity, subtotal
    )
    VALUES (
      p_order_id, v_product.id, v_product.name, v_product.price, v_item.quantity, v_subtotal
    );

    IF p_status <> 'cancelled' THEN
      UPDATE public.products
      SET stock = stock - v_item.quantity
      WHERE id = v_product.id;
    END IF;
  END LOOP;

  IF v_total_amount <= 0 THEN
    RAISE EXCEPTION 'Total pesanan tidak valid.';
  END IF;

  PERFORM set_config('app.skip_order_stock_trigger', 'true', true);

  UPDATE public.orders
  SET
    customer_name = v_name,
    customer_whatsapp = v_whatsapp,
    customer_address = v_address,
    notes = v_notes,
    status = p_status,
    total_amount = v_total_amount
  WHERE id = p_order_id;

  RETURN (
    SELECT jsonb_build_object(
      'id', o.id,
      'order_code', o.order_code,
      'customer_name', o.customer_name,
      'customer_whatsapp', o.customer_whatsapp,
      'customer_address', o.customer_address,
      'notes', o.notes,
      'total_amount', o.total_amount,
      'status', o.status,
      'created_at', o.created_at,
      'updated_at', o.updated_at,
      'order_items', coalesce((
        SELECT jsonb_agg(to_jsonb(oi))
        FROM public.order_items oi
        WHERE oi.order_id = o.id
      ), '[]'::jsonb)
    )
    FROM public.orders o
    WHERE o.id = p_order_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_order(uuid, text, text, text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_order(uuid, text, text, text, text, text, jsonb) TO authenticated;
