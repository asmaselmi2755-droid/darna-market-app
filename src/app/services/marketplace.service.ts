import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import {
  UserRole,
  Product,
  CartItem,
  Order,
  Supplier,
  SupplierPayout,
  StockMovement,
  PaymentMethodType,
  PaymentDetails,
  OrderStatus,
  AppUser,
  ContactMessage,
  ToastNotice
} from '../models/marketplace.model';

interface BootstrapResponse {
  products: Product[];
  suppliers: Supplier[];
  orders: Order[];
  stockMovements: StockMovement[];
  admins: AppUser[];
  messages: ContactMessage[];
  supplierPayouts?: SupplierPayout[];
}

@Injectable({
  providedIn: 'root'
})
export class MarketplaceService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = '/api';

  // Connection & loading state
  readonly dbConnected = signal<boolean>(false);
  readonly isLoading = signal<boolean>(true);
  readonly lastSyncError = signal<string | null>(null);

  // Active role & logged-in user (synced with SQLite users)
  readonly currentRole = signal<UserRole>('client');
  readonly currentUser = signal<AppUser | null>(null);
  readonly activeSupplierId = signal<string>('sup-1');

  // Core SQLite-backed datasets
  readonly products = signal<Product[]>([]);
  readonly suppliers = signal<Supplier[]>([]);
  readonly orders = signal<Order[]>([]);
  readonly stockMovements = signal<StockMovement[]>([]);
  readonly admins = signal<AppUser[]>([]);
  readonly messages = signal<ContactMessage[]>([]);
  readonly supplierPayouts = signal<SupplierPayout[]>([]);
  private readonly sessionKey = this.getOrCreateCartSessionKey();

  // Shopping Cart state (persisted in localStorage so reload never loses cart)
  readonly cart = signal<CartItem[]>(this.loadCartFromStorage());

  // Navigation & UI state
  readonly activeView = signal<'shop' | 'supplier' | 'erp' | 'orders' | 'contact'>('shop');
  readonly selectedCategory = signal<string>('Tous');
  readonly isCartDrawerOpen = signal<boolean>(false);
  readonly isCheckoutOpen = signal<boolean>(false);
  readonly isAuthModalOpen = signal<boolean>(false);
  readonly selectedProductDetail = signal<Product | null>(null);
  readonly confirmedOrder = signal<Order | null>(null);
  readonly toasts = signal<ToastNotice[]>([]);

  // Computed cart metrics
  readonly cartItemCount = computed(() =>
    this.cart().reduce((acc, item) => acc + item.quantity, 0)
  );

  readonly cartSubtotal = computed(() =>
    this.cart().reduce((acc, item) => acc + item.unitPrice * item.quantity, 0)
  );

  readonly cartShipping = computed(() => {
    if (this.cart().length === 0) return 0;
    if (this.currentRole() === 'supplier' && this.cartSubtotal() >= 100) return 0;
    return 7;
  });

  readonly cartTotal = computed(() => this.cartSubtotal() + this.cartShipping());

  // ERP KPIs computed
  readonly erpTotalRevenue = computed(() =>
    this.orders()
      .filter(o => o.paymentStatus === 'paid' && o.orderStatus !== 'cancelled')
      .reduce((acc, o) => acc + o.totalAmount, 0)
  );

  readonly erpPendingOrdersCount = computed(() =>
    this.orders().filter(
      o => (o.orderStatus === 'pending_payment' || o.paymentStatus === 'pending') && o.orderStatus !== 'cancelled'
    ).length
  );

  readonly erpTotalOrdersCount = computed(() => this.orders().length);

  readonly erpStockValue = computed(() =>
    this.products().reduce((acc, p) => acc + p.stock * p.supplierPrice, 0)
  );

  readonly erpLowStockProducts = computed(() =>
    this.products().filter(p => p.stock <= p.minStockAlert)
  );

  readonly erpD17PaymentsCount = computed(() =>
    this.orders().filter(o => o.paymentMethod === 'd17').length
  );

  readonly erpCardPaymentsCount = computed(() =>
    this.orders().filter(o => o.paymentMethod === 'credit_card').length
  );

  readonly erpUnreadMessagesCount = computed(() =>
    this.messages().filter(m => m.status === 'new').length
  );

  constructor() {
    void this.initializeApp();
  }

  private async initializeApp(): Promise<void> {
    await this.restoreAuthSession();
    await this.refreshFromDatabase();
    await this.loadCartFromDb();
  }

  private getOrCreateCartSessionKey(): string {
    try {
      if (typeof localStorage === 'undefined') return 'default';
      let key = localStorage.getItem('darna_session_key');
      if (!key) {
        key = 'sess-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
        localStorage.setItem('darna_session_key', key);
      }
      return key;
    } catch {
      return 'default';
    }
  }

  private getStoredAuthToken(): string | null {
    try {
      if (typeof localStorage === 'undefined') return null;
      return localStorage.getItem('darna_auth_token');
    } catch {
      return null;
    }
  }

  private saveAuthToken(token: string | null) {
    try {
      if (typeof localStorage === 'undefined') return;
      if (token) localStorage.setItem('darna_auth_token', token);
      else localStorage.removeItem('darna_auth_token');
    } catch {}
  }

  private async restoreAuthSession(): Promise<void> {
    const token = this.getStoredAuthToken();
    if (!token) return;
    try {
      const res = await firstValueFrom(
        this.http.get<{ user: AppUser }>(`${this.apiBase}/auth/me`, {
          headers: { Authorization: `Bearer ${token}` }
        })
      );
      this.currentUser.set(res.user);
      this.currentRole.set(res.user.role);
      if (res.user.supplierId) {
        this.activeSupplierId.set(res.user.supplierId);
      }
      this.switchRole(res.user.role);
    } catch {
      this.saveAuthToken(null);
    }
  }

  private applyBootstrap(data: BootstrapResponse) {
    this.products.set(data.products ?? []);
    this.suppliers.set(data.suppliers ?? []);
    this.orders.set(data.orders ?? []);
    this.stockMovements.set(data.stockMovements ?? []);
    this.admins.set(data.admins ?? []);
    this.messages.set(data.messages ?? []);
    if (data.supplierPayouts) {
      this.supplierPayouts.set(data.supplierPayouts);
    }
    this.dbConnected.set(true);
    this.lastSyncError.set(null);

    // Keep cart product stocks/prices synced with fresh database data
    const prodMap = new Map(data.products.map(p => [p.id, p]));
    const isSup = this.currentRole() === 'supplier';
    const syncedCart = this.cart()
      .map(item => {
        const fresh = prodMap.get(item.product.id);
        if (!fresh || fresh.stock <= 0) return null;
        return {
          product: fresh,
          quantity: Math.min(item.quantity, fresh.stock),
          unitPrice: isSup ? fresh.supplierPrice : fresh.price,
          isSupplierRate: isSup
        };
      })
      .filter((x): x is CartItem => x !== null);
    this.cart.set(syncedCart);
    this.saveCartToStorage(syncedCart);
  }

  async refreshFromDatabase(): Promise<void> {
    this.isLoading.set(true);
    try {
      const data = await firstValueFrom(this.http.get<BootstrapResponse>(`${this.apiBase}/bootstrap`));
      this.applyBootstrap(data);
    } catch (err: any) {
      this.dbConnected.set(false);
      this.lastSyncError.set(err?.message || 'Serveur hors ligne');
    } finally {
      this.isLoading.set(false);
    }
  }

  // Toast helper
  showToast(message: string, type: 'success' | 'error' | 'info' = 'success') {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    this.toasts.update(list => [...list, { id, message, type }]);
    setTimeout(() => {
      this.toasts.update(list => list.filter(t => t.id !== id));
    }, 3500);
  }

  dismissToast(id: number) {
    this.toasts.update(list => list.filter(t => t.id !== id));
  }

  // Switch Role
  switchRole(role: UserRole) {
    this.currentRole.set(role);
    if (role === 'supplier') {
      this.activeView.set('supplier');
    } else if (role === 'secondary_admin' || role === 'super_admin') {
      this.activeView.set('erp');
    } else {
      this.activeView.set('shop');
    }
    this.recalculateCartPrices(role);
  }

  setView(view: 'shop' | 'supplier' | 'erp' | 'orders' | 'contact') {
    this.activeView.set(view);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  navigateToCategory(category: string) {
    this.selectedCategory.set(category);
    this.activeView.set('shop');
    setTimeout(() => {
      if (typeof document !== 'undefined') {
        document.getElementById('products-catalog')?.scrollIntoView({ behavior: 'smooth' });
      }
    }, 50);
  }

  scrollToCatalog() {
    this.activeView.set('shop');
    setTimeout(() => {
      if (typeof document !== 'undefined') {
        document.getElementById('products-catalog')?.scrollIntoView({ behavior: 'smooth' });
      }
    }, 50);
  }

  // Auth backed by SQLite
  async login(email: string, password: string): Promise<AppUser> {
    const res = await firstValueFrom(
      this.http.post<{ user: AppUser; token?: string }>(`${this.apiBase}/auth/login`, { email, password })
    );
    if (res.token) this.saveAuthToken(res.token);
    this.currentUser.set(res.user);
    this.currentRole.set(res.user.role);
    if (res.user.supplierId) {
      this.activeSupplierId.set(res.user.supplierId);
    }
    this.switchRole(res.user.role);
    this.isAuthModalOpen.set(false);
    this.showToast(`Bienvenue ${res.user.name} !`);
    return res.user;
  }

  async register(payload: {
    name: string;
    email: string;
    phone: string;
    password: string;
    role: 'client' | 'supplier';
    companyName?: string;
    city?: string;
    specialty?: string;
  }): Promise<AppUser> {
    const res = await firstValueFrom(
      this.http.post<{ user: AppUser; token?: string; suppliers: Supplier[] }>(`${this.apiBase}/auth/register`, payload)
    );
    if (res.token) this.saveAuthToken(res.token);
    this.suppliers.set(res.suppliers);
    this.currentUser.set(res.user);
    this.currentRole.set(res.user.role);
    if (res.user.supplierId) {
      this.activeSupplierId.set(res.user.supplierId);
    }
    this.switchRole(res.user.role);
    this.isAuthModalOpen.set(false);
    this.showToast(`Compte ${res.user.role === 'supplier' ? 'Fournisseur' : 'Client'} créé avec succès !`);
    return res.user;
  }

  async logout() {
    const token = this.getStoredAuthToken();
    if (token) {
      try {
        await firstValueFrom(
          this.http.post(`${this.apiBase}/auth/logout`, {}, { headers: { Authorization: `Bearer ${token}` } })
        );
      } catch {}
    }
    this.saveAuthToken(null);
    this.currentUser.set(null);
    this.switchRole('client');
    this.showToast('Déconnecté avec succès.', 'info');
  }

  // Cart operations
  addToCart(product: Product, quantity = 1, asSupplier = false): boolean {
    if (product.stock <= 0) {
      this.showToast(`"${product.name}" est en rupture de stock.`, 'error');
      return false;
    }

    const isSupplier = asSupplier || this.currentRole() === 'supplier';
    const unitPrice = isSupplier ? product.supplierPrice : product.price;
    const currentItems = [...this.cart()];
    const existingIndex = currentItems.findIndex(item => item.product.id === product.id);

    if (existingIndex > -1) {
      const nextQty = currentItems[existingIndex].quantity + quantity;
      if (nextQty > product.stock) {
        currentItems[existingIndex].quantity = product.stock;
        this.showToast(`Stock maximum atteint (${product.stock} unités) pour ${product.name}.`, 'info');
      } else {
        currentItems[existingIndex].quantity = nextQty;
        this.showToast(`Quantité mise à jour dans le panier (${nextQty}x ${product.name}).`);
      }
      currentItems[existingIndex].unitPrice = unitPrice;
      currentItems[existingIndex].isSupplierRate = isSupplier;
    } else {
      const clampedQty = Math.min(quantity, product.stock);
      currentItems.push({
        product,
        quantity: clampedQty,
        unitPrice,
        isSupplierRate: isSupplier
      });
      this.showToast(`✓ "${product.name}" ajouté au panier !`);
    }

    this.cart.set(currentItems);
    this.saveCartToStorage(currentItems);
    return true;
  }

  updateCartQuantity(productId: string, quantity: number) {
    if (quantity <= 0) {
      this.removeFromCart(productId);
      return;
    }
    const updated = this.cart().map(item => {
      if (item.product.id === productId) {
        const clamped = Math.min(quantity, item.product.stock);
        return { ...item, quantity: clamped };
      }
      return item;
    });
    this.cart.set(updated);
    this.saveCartToStorage(updated);
  }

  removeFromCart(productId: string) {
    const updated = this.cart().filter(item => item.product.id !== productId);
    this.cart.set(updated);
    this.saveCartToStorage(updated);
  }

  clearCart() {
    this.cart.set([]);
    this.saveCartToStorage([]);
  }

  private recalculateCartPrices(role: UserRole) {
    const isSupplier = role === 'supplier';
    const updated = this.cart().map(item => ({
      ...item,
      unitPrice: isSupplier ? item.product.supplierPrice : item.product.price,
      isSupplierRate: isSupplier
    }));
    this.cart.set(updated);
    this.saveCartToStorage(updated);
  }

  private loadCartFromStorage(): CartItem[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem('darna_cart_v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  private saveCartToStorage(items: CartItem[]) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('darna_cart_v1', JSON.stringify(items));
      }
    } catch {}
    void this.syncCartToDb(items);
  }

  private async loadCartFromDb(): Promise<void> {
    try {
      const res = await firstValueFrom(
        this.http.get<{ items: { product: Product; quantity: number }[] }>(
          `${this.apiBase}/cart?sessionKey=${encodeURIComponent(this.sessionKey)}`
        )
      );
      if (res.items && res.items.length > 0) {
        const isSup = this.currentRole() === 'supplier';
        const mapped: CartItem[] = res.items.map(it => ({
          product: it.product,
          quantity: it.quantity,
          unitPrice: isSup ? it.product.supplierPrice : it.product.price,
          isSupplierRate: isSup
        }));
        this.cart.set(mapped);
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('darna_cart_v1', JSON.stringify(mapped));
        }
      } else if (this.cart().length > 0) {
        await this.syncCartToDb(this.cart());
      }
    } catch {}
  }

  private async syncCartToDb(items: CartItem[]): Promise<void> {
    try {
      await firstValueFrom(
        this.http.post(`${this.apiBase}/cart/sync`, {
          sessionKey: this.sessionKey,
          items: items.map(i => ({ productId: i.product.id, quantity: i.quantity }))
        })
      );
    } catch {}
  }

  // Modals & Drawers
  openCartDrawer() {
    this.isCartDrawerOpen.set(true);
  }

  closeCartDrawer() {
    this.isCartDrawerOpen.set(false);
  }

  openCheckout() {
    if (this.cart().length === 0) {
      this.openCartDrawer();
      return;
    }
    this.isCartDrawerOpen.set(false);
    this.isCheckoutOpen.set(true);
  }

  closeCheckout() {
    this.isCheckoutOpen.set(false);
  }

  openProductDetail(product: Product) {
    this.selectedProductDetail.set(product);
  }

  closeProductDetail() {
    this.selectedProductDetail.set(null);
  }

  // CREATE AND PROCESS ORDER IN SQLITE
  async processOrder(data: {
    customerName: string;
    customerPhone: string;
    customerAddress: string;
    customerCity: string;
    paymentMethod: PaymentMethodType;
    paymentDetails: PaymentDetails;
  }): Promise<Order> {
    if (!data.paymentMethod) {
      throw new Error('Moyen de paiement obligatoire avant validation.');
    }
    if (this.cart().length === 0) {
      throw new Error('Votre panier est vide.');
    }

    const currentRole = this.currentRole();
    const isSupplier = currentRole === 'supplier';

    const payload = {
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      customerAddress: data.customerAddress,
      customerCity: data.customerCity,
      customerRole: currentRole,
      supplierId: isSupplier ? this.activeSupplierId() : undefined,
      paymentMethod: data.paymentMethod,
      paymentDetails: data.paymentDetails,
      items: this.cart().map(c => ({
        productId: c.product.id,
        quantity: c.quantity
      }))
    };

    const res = await firstValueFrom(
      this.http.post<{ order: Order } & BootstrapResponse>(`${this.apiBase}/orders`, payload)
    );

    this.clearCart();
    this.applyBootstrap(res);
    this.confirmedOrder.set(res.order);
    this.showToast(`Commande ${res.order.orderNumber} confirmée avec succès !`);
    return res.order;
  }

  // Admin Secondaire / Super Admin actions (persisted in SQLite)
  async validateOrderPayment(orderId: string, validatorName?: string) {
    const actor = validatorName || this.currentUser()?.name || (this.currentRole() === 'secondary_admin' ? 'Admin Secondaire' : 'Admin Principal');
    const data = await firstValueFrom(
      this.http.patch<BootstrapResponse>(`${this.apiBase}/orders/${orderId}/validate-payment`, { validatorName: actor })
    );
    this.applyBootstrap(data);
    this.showToast('Paiement validé avec succès ✓');
  }

  async updateOrderStatus(orderId: string, status: OrderStatus, actorName?: string) {
    const actor = actorName || this.currentUser()?.name || (this.currentRole() === 'secondary_admin' ? 'Admin Secondaire' : 'Admin Principal');
    const data = await firstValueFrom(
      this.http.patch<BootstrapResponse>(`${this.apiBase}/orders/${orderId}/status`, { status, actorName: actor })
    );
    this.applyBootstrap(data);
    this.showToast(`Statut de commande mis à jour (${status}).`);
  }

  // ERP Stock adjustment (persisted in SQLite)
  async adjustStock(productId: string, quantityToAdd: number, reason: string, actor?: string) {
    const actorName = actor || this.currentUser()?.name || (this.currentRole() === 'secondary_admin' ? 'Admin Secondaire' : 'Admin Principal');
    const data = await firstValueFrom(
      this.http.post<BootstrapResponse>(`${this.apiBase}/products/${productId}/stock`, {
        quantityToAdd,
        reason,
        actor: actorName
      })
    );
    this.applyBootstrap(data);
    this.showToast('Stock mis à jour et mouvement archivé dans l’audit ERP.');
  }

  // Product CRUD (persisted in SQLite)
  async addProduct(newProd: Omit<Product, 'id' | 'sku'>) {
    const data = await firstValueFrom(
      this.http.post<BootstrapResponse>(`${this.apiBase}/products`, newProd)
    );
    this.applyBootstrap(data);
    this.showToast(`Produit "${newProd.name}" publié dans le catalogue !`);
  }

  async updateProduct(productId: string, updates: Partial<Product>) {
    const data = await firstValueFrom(
      this.http.put<BootstrapResponse>(`${this.apiBase}/products/${productId}`, updates)
    );
    this.applyBootstrap(data);
    this.showToast('Produit mis à jour avec succès.');
  }

  async deleteProduct(productId: string) {
    const data = await firstValueFrom(
      this.http.delete<BootstrapResponse>(`${this.apiBase}/products/${productId}`)
    );
    this.applyBootstrap(data);
    this.showToast('Produit retiré du catalogue.', 'info');
  }

  // Suppliers management
  async addSupplier(supplier: {
    name: string;
    contactPerson: string;
    specialty: string;
    city: string;
    phone: string;
    email: string;
  }) {
    const data = await firstValueFrom(
      this.http.post<BootstrapResponse>(`${this.apiBase}/suppliers`, supplier)
    );
    this.applyBootstrap(data);
    this.showToast(`Fournisseur "${supplier.name}" ajouté au réseau !`);
  }

  async payoutSupplier(supplierId: string, amount: number, method: string = 'D17') {
    const actor = this.currentUser()?.name || (this.currentRole() === 'super_admin' ? 'Admin Principal' : 'Admin Secondaire');
    const data = await firstValueFrom(
      this.http.post<BootstrapResponse>(`${this.apiBase}/suppliers/${supplierId}/payout`, {
        amount,
        method,
        actor
      })
    );
    this.applyBootstrap(data);
    this.showToast(`Virement de ${amount} DT vers le fournisseur enregistré !`);
  }

  // Secondary Admin management (Super Admin)
  async createSecondaryAdmin(admin: {
    name: string;
    email: string;
    phone: string;
    password: string;
    permissions: string[];
  }) {
    const res = await firstValueFrom(
      this.http.post<{ admins: AppUser[] }>(`${this.apiBase}/admins`, admin)
    );
    this.admins.set(res.admins);
    this.showToast(`Admin Secondaire "${admin.name}" créé avec succès !`);
  }

  async toggleSecondaryAdmin(adminId: string, active: boolean) {
    const res = await firstValueFrom(
      this.http.patch<{ admins: AppUser[] }>(`${this.apiBase}/admins/${adminId}`, { active })
    );
    this.admins.set(res.admins);
    this.showToast(active ? 'Compte Admin Secondaire activé.' : 'Compte Admin Secondaire suspendu.', 'info');
  }

  async deleteSecondaryAdmin(adminId: string) {
    const res = await firstValueFrom(
      this.http.delete<{ admins: AppUser[] }>(`${this.apiBase}/admins/${adminId}`)
    );
    this.admins.set(res.admins);
    this.showToast('Admin Secondaire supprimé.', 'info');
  }

  // Contact Messages
  async submitContactMessage(msg: {
    name: string;
    phone: string;
    email: string;
    subject: string;
    message: string;
  }) {
    const data = await firstValueFrom(
      this.http.post<BootstrapResponse>(`${this.apiBase}/messages`, msg)
    );
    this.applyBootstrap(data);
    this.showToast('Votre message a bien été envoyé à l’équipe Darna Market !');
  }

  async resolveContactMessage(msgId: string) {
    const data = await firstValueFrom(
      this.http.patch<BootstrapResponse>(`${this.apiBase}/messages/${msgId}`, { status: 'resolved' })
    );
    this.applyBootstrap(data);
    this.showToast('Demande marquée comme traitée.');
  }
}
