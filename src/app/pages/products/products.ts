import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MarketplaceService } from '../../services/marketplace.service';
import { Product } from '../../models/marketplace.model';

@Component({
  selector: 'app-products',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './products.html',
  styleUrl: './products.css'
})
export class Products {
  readonly marketService = inject(MarketplaceService);

  searchQuery = signal<string>('');
  sortBy = signal<'default' | 'price-asc' | 'price-desc' | 'stock'>('default');
  detailQuantity = signal<number>(1);

  readonly categories = [
    'Tous',
    'Poterie',
    'Artisanat',
    'Produits du terroir',
    'Textiles',
    'Matières premières (B2B)'
  ];

  filteredProducts = computed(() => {
    const cat = this.marketService.selectedCategory();
    const query = this.searchQuery().trim().toLowerCase();
    const sort = this.sortBy();
    const isSup = this.marketService.currentRole() === 'supplier';

    let list = [...this.marketService.products()];

    if (cat !== 'Tous') {
      list = list.filter(p => p.category === cat);
    }

    if (query) {
      list = list.filter(p =>
        p.name.toLowerCase().includes(query) ||
        p.category.toLowerCase().includes(query) ||
        p.supplierName.toLowerCase().includes(query) ||
        p.description.toLowerCase().includes(query) ||
        p.sku.toLowerCase().includes(query)
      );
    }

    if (sort === 'price-asc') {
      list.sort((a, b) => (isSup ? a.supplierPrice - b.supplierPrice : a.price - b.price));
    } else if (sort === 'price-desc') {
      list.sort((a, b) => (isSup ? b.supplierPrice - a.supplierPrice : b.price - a.price));
    } else if (sort === 'stock') {
      list.sort((a, b) => b.stock - a.stock);
    }

    return list;
  });

  selectCategory(category: string) {
    this.marketService.selectedCategory.set(category);
  }

  addToCart(product: Product, qty = 1) {
    this.marketService.addToCart(product, qty);
  }

  buyNow(product: Product, qty = 1) {
    const added = this.marketService.addToCart(product, qty);
    if (added) {
      this.marketService.closeProductDetail();
      this.marketService.openCheckout();
    }
  }

  openDetail(product: Product) {
    this.detailQuantity.set(1);
    this.marketService.openProductDetail(product);
  }

  onImageError(event: Event) {
    const img = event.target as HTMLImageElement;
    if (!img.dataset['fallbackApplied']) {
      img.dataset['fallbackApplied'] = '1';
      img.src = '/images/fallback-artisan.svg';
    }
  }
}
