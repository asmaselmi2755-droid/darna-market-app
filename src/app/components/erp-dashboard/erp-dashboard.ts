import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MarketplaceService } from '../../services/marketplace.service';
import { Order, OrderStatus, Product } from '../../models/marketplace.model';

@Component({
  selector: 'app-erp-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './erp-dashboard.html',
  styleUrl: './erp-dashboard.css'
})
export class ErpDashboard {
  readonly marketService = inject(MarketplaceService);

  activeTab = signal<'overview' | 'orders' | 'inventory' | 'suppliers' | 'admins' | 'messages' | 'audit'>('overview');

  // Filter & search orders
  orderFilter = signal<'all' | 'pending' | 'paid' | 'd17' | 'credit_card' | 'cash_on_delivery'>('all');
  orderSearch = signal<string>('');

  // Selected order for detailed invoice view modal
  selectedInvoiceOrder = signal<Order | null>(null);

  // Stock adjustment modal
  adjustingProduct = signal<Product | null>(null);
  adjustmentQty = signal<number>(10);
  adjustmentReason = signal<string>('Livraison atelier artisan');

  // New Supplier modal
  showSupplierForm = signal<boolean>(false);
  supName = signal('');
  supContact = signal('');
  supSpecialty = signal('');
  supCity = signal('Nabeul');
  supPhone = signal('');
  supEmail = signal('');

  // New Secondary Admin form (Super Admin only)
  adminName = signal('');
  adminEmail = signal('');
  adminPhone = signal('');
  adminPassword = signal('darna2026');
  adminError = signal<string | null>(null);

  isSuperAdmin = computed(() => this.marketService.currentRole() === 'super_admin');

  d17Percentage = computed(() => {
    const total = this.marketService.erpTotalOrdersCount();
    return total > 0 ? Math.round((this.marketService.erpD17PaymentsCount() / total) * 100) : 0;
  });

  cardPercentage = computed(() => {
    const total = this.marketService.erpTotalOrdersCount();
    return total > 0 ? Math.round((this.marketService.erpCardPaymentsCount() / total) * 100) : 0;
  });

  filteredOrders = computed(() => {
    const list = this.marketService.orders();
    const filter = this.orderFilter();
    const q = this.orderSearch().trim().toLowerCase();

    return list.filter(o => {
      if (filter === 'pending' && !(o.paymentStatus === 'pending' || o.orderStatus === 'pending_payment')) return false;
      if (filter === 'paid' && o.paymentStatus !== 'paid') return false;
      if (filter === 'd17' && o.paymentMethod !== 'd17') return false;
      if (filter === 'credit_card' && o.paymentMethod !== 'credit_card') return false;
      if (filter === 'cash_on_delivery' && o.paymentMethod !== 'cash_on_delivery') return false;

      if (q) {
        return (
          o.orderNumber.toLowerCase().includes(q) ||
          o.invoiceNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerPhone.toLowerCase().includes(q) ||
          o.customerCity.toLowerCase().includes(q)
        );
      }
      return true;
    });
  });

  setTab(tab: 'overview' | 'orders' | 'inventory' | 'suppliers' | 'admins' | 'messages' | 'audit') {
    this.activeTab.set(tab);
  }

  async validatePayment(order: Order) {
    await this.marketService.validateOrderPayment(order.id);
  }

  async updateOrderStatus(order: Order, newStatus: string) {
    await this.marketService.updateOrderStatus(order.id, newStatus as OrderStatus);
  }

  openStockModal(prod: Product) {
    this.adjustingProduct.set(prod);
    this.adjustmentQty.set(10);
    this.adjustmentReason.set('Livraison atelier artisan');
  }

  async confirmStockAdjustment() {
    const prod = this.adjustingProduct();
    if (!prod) return;
    await this.marketService.adjustStock(prod.id, Number(this.adjustmentQty()), this.adjustmentReason());
    this.adjustingProduct.set(null);
  }

  closeStockModal() {
    this.adjustingProduct.set(null);
  }

  async submitNewSupplier() {
    if (!this.supName().trim() || !this.supContact().trim() || !this.supPhone().trim() || !this.supEmail().trim()) {
      return;
    }
    await this.marketService.addSupplier({
      name: this.supName().trim(),
      contactPerson: this.supContact().trim(),
      specialty: this.supSpecialty().trim() || 'Artisanat Tunisien',
      city: this.supCity(),
      phone: this.supPhone().trim(),
      email: this.supEmail().trim()
    });
    this.supName.set('');
    this.supContact.set('');
    this.supSpecialty.set('');
    this.supPhone.set('');
    this.supEmail.set('');
    this.showSupplierForm.set(false);
  }

  async submitNewSecondaryAdmin() {
    if (!this.isSuperAdmin()) return;
    if (!this.adminName().trim() || !this.adminEmail().trim() || !this.adminPhone().trim()) {
      this.adminError.set('Nom, email et téléphone obligatoires.');
      return;
    }
    this.adminError.set(null);
    try {
      await this.marketService.createSecondaryAdmin({
        name: this.adminName().trim(),
        email: this.adminEmail().trim(),
        phone: this.adminPhone().trim(),
        password: this.adminPassword() || 'darna2026',
        permissions: ['validate_payments', 'manage_orders', 'adjust_stock', 'reply_messages']
      });
      this.adminName.set('');
      this.adminEmail.set('');
      this.adminPhone.set('');
    } catch (err: any) {
      this.adminError.set(err?.error?.error || 'Impossible de créer cet Admin Secondaire.');
    }
  }

  async toggleAdminActive(adminId: string, active: boolean) {
    if (!this.isSuperAdmin()) return;
    await this.marketService.toggleSecondaryAdmin(adminId, active);
  }

  async deleteAdmin(adminId: string) {
    if (!this.isSuperAdmin()) return;
    await this.marketService.deleteSecondaryAdmin(adminId);
  }

  exportOrdersCsv() {
    if (!this.isSuperAdmin()) return;
    const headers = ['Numero Commande', 'Facture', 'Date', 'Client', 'Ville', 'Role', 'Paiement', 'Statut Paiement', 'Statut Livraison', 'Total DT'];
    const rows = this.marketService.orders().map(o => [
      o.orderNumber,
      o.invoiceNumber,
      o.date,
      `"${o.customerName.replace(/"/g, '""')}"`,
      o.customerCity,
      o.customerRole,
      o.paymentMethod,
      o.paymentStatus,
      o.orderStatus,
      String(o.totalAmount)
    ]);
    const csv = [headers.join(';'), ...rows.map(r => r.join(';'))].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `darna-market-erp-export-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    this.marketService.showToast('Rapport CSV comptable téléchargé !');
  }

  viewInvoice(order: Order) {
    this.selectedInvoiceOrder.set(order);
  }

  closeInvoice() {
    this.selectedInvoiceOrder.set(null);
  }

  printInvoice() {
    window.print();
  }

  onImgError(event: Event) {
    const img = event.target as HTMLImageElement;
    if (!img.dataset['fallbackApplied']) {
      img.dataset['fallbackApplied'] = '1';
      img.src = '/images/fallback-artisan.svg';
    }
  }
}
