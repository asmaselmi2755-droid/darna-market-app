import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Products } from './pages/products/products';
import { CheckoutModal } from './components/checkout-modal/checkout-modal';
import { CartDrawer } from './components/cart-drawer/cart-drawer';
import { AuthModal } from './components/auth-modal/auth-modal';
import { SupplierPortal } from './components/supplier-portal/supplier-portal';
import { ErpDashboard } from './components/erp-dashboard/erp-dashboard';
import { MarketplaceService } from './services/marketplace.service';
import { Order, UserRole } from './models/marketplace.model';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    Products,
    CheckoutModal,
    CartDrawer,
    AuthModal,
    SupplierPortal,
    ErpDashboard
  ],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  readonly marketService = inject(MarketplaceService);

  // Client orders tracking filter
  orderTrackQuery = signal('');
  trackedInvoiceOrder = signal<Order | null>(null);

  // Contact form signals
  contactName = signal('');
  contactPhone = signal('');
  contactEmail = signal('');
  contactSubject = signal('Question sur une commande');
  contactMessage = signal('');
  contactSending = signal(false);
  contactSentOk = signal(false);

  trackedOrders = computed(() => {
    const q = this.orderTrackQuery().trim().toLowerCase();
    const list = this.marketService.orders();
    if (!q) return list;
    return list.filter(o =>
      o.orderNumber.toLowerCase().includes(q) ||
      o.invoiceNumber.toLowerCase().includes(q) ||
      o.customerPhone.toLowerCase().includes(q) ||
      o.customerName.toLowerCase().includes(q)
    );
  });

  switchRole(role: UserRole) {
    this.marketService.switchRole(role);
  }

  setView(view: 'shop' | 'supplier' | 'erp' | 'orders' | 'contact') {
    this.marketService.setView(view);
  }

  openCart() {
    this.marketService.openCartDrawer();
  }

  openAuth() {
    this.marketService.isAuthModalOpen.set(true);
  }

  async sendContact() {
    if (!this.contactName().trim() || !this.contactMessage().trim()) {
      this.marketService.showToast('Veuillez remplir votre nom et votre message.', 'error');
      return;
    }
    this.contactSending.set(true);
    this.contactSentOk.set(false);
    try {
      await this.marketService.submitContactMessage({
        name: this.contactName().trim(),
        phone: this.contactPhone().trim(),
        email: this.contactEmail().trim(),
        subject: this.contactSubject(),
        message: this.contactMessage().trim()
      });
      this.contactName.set('');
      this.contactPhone.set('');
      this.contactEmail.set('');
      this.contactMessage.set('');
      this.contactSentOk.set(true);
    } catch {
      this.marketService.showToast('Erreur lors de l’envoi du message.', 'error');
    } finally {
      this.contactSending.set(false);
    }
  }

  printOrderReceipt() {
    window.print();
  }
}
