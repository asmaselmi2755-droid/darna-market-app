export type UserRole = 'client' | 'supplier' | 'secondary_admin' | 'super_admin';

export type PaymentMethodType = 'd17' | 'credit_card' | 'cash_on_delivery';

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';

export type OrderStatus = 'pending_payment' | 'validated' | 'processing' | 'shipped' | 'delivered' | 'cancelled';

export interface Product {
  id: string;
  name: string;
  category: string;
  price: number;              // Prix public (Client) en DT
  supplierPrice: number;      // Prix B2B / Fournisseur en DT (tarif grossiste pour artisans)
  image: string;
  stock: number;
  minStockAlert: number;
  supplierId: string;
  supplierName: string;
  description: string;
  isRawMaterial?: boolean;    // Matière première pour artisans/fournisseurs
  sku: string;
}

export interface CartItem {
  product: Product;
  quantity: number;
  unitPrice: number;          // Prix appliqué (public ou fournisseur)
  isSupplierRate: boolean;
}

export interface PaymentDetails {
  method: PaymentMethodType;
  d17Phone?: string;
  d17TransactionCode?: string;
  cardHolder?: string;
  cardNumber?: string;
  cardExpiry?: string;
  cardCvv?: string;
  notes?: string;
}

export interface OrderItem {
  productId: string;
  productName: string;
  category: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  image: string;
  isSupplierPurchase: boolean;
}

export interface Order {
  id: string;
  orderNumber: string;
  invoiceNumber: string;
  date: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerCity: string;
  customerRole: UserRole;
  supplierId?: string;
  items: OrderItem[];
  subtotal: number;
  shippingFee: number;
  totalAmount: number;
  paymentMethod: PaymentMethodType;
  paymentDetails: PaymentDetails;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  validatedBy?: string;
  validatedAt?: string;
}

export interface Supplier {
  id: string;
  name: string;
  contactPerson: string;
  specialty: string;
  city: string;
  phone: string;
  email: string;
  balanceDT: number;
  productsCount: number;
  totalB2BPurchasesDT: number;
  rating: number;
}

export interface StockMovement {
  id: string;
  timestamp: string;
  productId: string;
  productName: string;
  type: 'in' | 'out' | 'adjustment';
  quantity: number;
  remainingStock: number;
  reason: string;
  actor: string;
}

export interface AppUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  supplierId?: string;
  permissions: string[];
  active: boolean;
  createdAt?: string;
}

export interface ContactMessage {
  id: string;
  name: string;
  phone: string;
  email: string;
  subject: string;
  message: string;
  status: 'new' | 'resolved';
  created_at: string;
}

export interface SupplierPayout {
  id: string;
  supplier_id: string;
  supplier_name: string;
  amount_dt: number;
  method: string;
  reference: string;
  actor: string;
  created_at: string;
}

export interface ToastNotice {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}
