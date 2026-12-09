import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MarketplaceService } from '../../services/marketplace.service';
import { Product } from '../../models/marketplace.model';

@Component({
  selector: 'app-supplier-portal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './supplier-portal.html',
  styleUrl: './supplier-portal.css'
})
export class SupplierPortal {
  readonly marketService = inject(MarketplaceService);

  activeTab = signal<'b2b-buy' | 'my-purchases' | 'my-sales' | 'my-products' | 'add-product'>('b2b-buy');

  selectedSupplier = computed(() => {
    return this.marketService.suppliers().find(s => s.id === this.marketService.activeSupplierId())
      || this.marketService.suppliers()[0];
  });

  // B2B items available for suppliers to purchase
  b2bProducts = computed(() => {
    const sup = this.selectedSupplier();
    if (!sup) return [];
    return this.marketService.products().filter(p => p.isRawMaterial || p.supplierId !== sup.id);
  });

  // Supplier's own products
  myProducts = computed(() => {
    const sup = this.selectedSupplier();
    if (!sup) return [];
    return this.marketService.products().filter(p => p.supplierId === sup.id);
  });

  // Supplier's own purchase orders
  myPurchases = computed(() => {
    const sup = this.selectedSupplier();
    if (!sup) return [];
    return this.marketService.orders().filter(o => o.customerRole === 'supplier' && o.supplierId === sup.id);
  });

  // Orders containing this supplier's products (sales)
  mySales = computed(() => {
    const myProdIds = new Set(this.myProducts().map(p => p.id));
    return this.marketService.orders().filter(o =>
      o.items.some(it => myProdIds.has(it.productId))
    );
  });

  // Form for new product submission
  newProductName = signal('');
  newProductCategory = signal('Poterie');
  newProductPrice = signal<number>(40);
  newProductSupplierPrice = signal<number>(25);
  newProductStock = signal<number>(20);
  newProductMinStock = signal<number>(5);
  newProductImage = signal('/images/assiette-poterie.jpg');
  newProductDesc = signal('');
  isRawMaterial = signal<boolean>(false);
  isSubmitting = signal(false);
  productError = signal<string | null>(null);

  // Edit product modal state
  editingProduct = signal<Product | null>(null);
  editPrice = signal<number>(0);
  editSupplierPrice = signal<number>(0);
  editStock = signal<number>(0);
  editDesc = signal<string>('');

  readonly presetImages = [
    { label: 'Poterie Nabeul', url: '/images/assiette-poterie.jpg' },
    { label: 'Vase Sidi Bou Saïd', url: '/images/vase-sidi-bou.jpg' },
    { label: 'Couffin Alfa', url: '/images/panier-alfa.jpg' },
    { label: 'Klim Kairouan', url: '/images/klim-kairouan.jpg' },
    { label: 'Miel Zaghouan', url: '/images/miel-zaghouan.jpg' },
    { label: 'Argile B2B', url: '/images/argile-b2b.jpg' }
  ];

  setTab(tab: 'b2b-buy' | 'my-purchases' | 'my-sales' | 'my-products' | 'add-product') {
    this.activeTab.set(tab);
    this.productError.set(null);
  }

  changeActiveSupplier(supId: string) {
    this.marketService.activeSupplierId.set(supId);
  }

  buyAsSupplier(product: Product) {
    if (this.marketService.addToCart(product, 1, true)) {
      this.marketService.openCheckout();
    }
  }

  addBatchToCart(product: Product, qty: number) {
    this.marketService.addToCart(product, qty, true);
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      this.productError.set('L’image dépasse 4 Mo.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        this.newProductImage.set(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async submitNewProduct() {
    const sup = this.selectedSupplier();
    if (!sup) return;
    if (!this.newProductName().trim() || this.newProductPrice() <= 0 || this.newProductSupplierPrice() <= 0) {
      this.productError.set('Veuillez remplir le nom et des prix valides.');
      return;
    }

    this.isSubmitting.set(true);
    this.productError.set(null);

    try {
      await this.marketService.addProduct({
        name: this.newProductName().trim(),
        category: this.newProductCategory(),
        price: Number(this.newProductPrice()),
        supplierPrice: Number(this.newProductSupplierPrice()),
        stock: Number(this.newProductStock()),
        minStockAlert: Number(this.newProductMinStock()),
        supplierId: sup.id,
        supplierName: sup.name,
        description: this.newProductDesc().trim() || 'Création artisanale certifiée Darna Market.',
        image: this.newProductImage(),
        isRawMaterial: this.isRawMaterial() || this.newProductCategory() === 'Matières premières (B2B)'
      });

      this.newProductName.set('');
      this.newProductDesc.set('');
      this.isRawMaterial.set(false);
      this.activeTab.set('my-products');
    } catch (err: any) {
      this.productError.set(err?.error?.error || 'Erreur lors de l’ajout du produit.');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  openEditProduct(prod: Product) {
    this.editingProduct.set(prod);
    this.editPrice.set(prod.price);
    this.editSupplierPrice.set(prod.supplierPrice);
    this.editStock.set(prod.stock);
    this.editDesc.set(prod.description);
  }

  async saveProductEdit() {
    const prod = this.editingProduct();
    if (!prod) return;
    await this.marketService.updateProduct(prod.id, {
      price: Number(this.editPrice()),
      supplierPrice: Number(this.editSupplierPrice()),
      stock: Number(this.editStock()),
      description: this.editDesc()
    });
    this.editingProduct.set(null);
  }

  async deleteProduct(prod: Product) {
    await this.marketService.deleteProduct(prod.id);
  }

  onImgError(event: Event) {
    const img = event.target as HTMLImageElement;
    if (!img.dataset['fallbackApplied']) {
      img.dataset['fallbackApplied'] = '1';
      img.src = '/images/fallback-artisan.svg';
    }
  }
}
