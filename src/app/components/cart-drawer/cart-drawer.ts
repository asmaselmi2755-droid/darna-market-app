import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MarketplaceService } from '../../services/marketplace.service';

@Component({
  selector: 'app-cart-drawer',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './cart-drawer.html',
  styleUrl: './cart-drawer.css'
})
export class CartDrawer {
  readonly marketService = inject(MarketplaceService);

  close() {
    this.marketService.closeCartDrawer();
  }

  proceedToCheckout() {
    this.marketService.openCheckout();
  }

  exploreShop() {
    this.close();
    this.marketService.scrollToCatalog();
  }

  onImgError(event: Event) {
    (event.target as HTMLImageElement).src = '/images/fallback-artisan.svg';
  }
}
