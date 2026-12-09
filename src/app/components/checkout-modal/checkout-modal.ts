import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MarketplaceService } from '../../services/marketplace.service';
import { PaymentMethodType, Order } from '../../models/marketplace.model';

@Component({
  selector: 'app-checkout-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './checkout-modal.html',
  styleUrl: './checkout-modal.css'
})
export class CheckoutModal implements OnInit {
  readonly marketService = inject(MarketplaceService);

  // Form fields
  customerName = signal<string>('');
  customerPhone = signal<string>('');
  customerAddress = signal<string>('');
  customerCity = signal<string>('Tunis');

  // SELECTED PAYMENT METHOD (strictly required BEFORE validation!)
  selectedPaymentMethod = signal<PaymentMethodType | null>(null);

  // D17 details
  d17Phone = signal<string>('');
  d17TransactionCode = signal<string>('');

  // Carte Bancaire details
  cardHolder = signal<string>('');
  cardNumber = signal<string>('');
  cardExpiry = signal<string>('');
  cardCvv = signal<string>('');

  // UI state
  validationError = signal<string | null>(null);
  isProcessing = signal<boolean>(false);
  showSuccessModal = signal<boolean>(false);
  confirmedOrder = signal<Order | null>(null);

  readonly tunisianCities = [
    'Tunis', 'Ariana', 'Ben Arous', 'Manouba', 'Nabeul', 'Sousse', 'Monastir',
    'Mahdia', 'Sfax', 'Bizerte', 'Béja', 'Jendouba', 'Kairouan', 'Kasserine',
    'Sidi Bouzid', 'Gabès', 'Médenine', 'Tataouine', 'Gafsa', 'Tozeur', 'Kébili', 'Siliana', 'Le Kef', 'Zaghouan'
  ];

  ngOnInit() {
    const user = this.marketService.currentUser();
    if (this.marketService.currentRole() === 'supplier') {
      const sup = this.marketService.suppliers().find(s => s.id === this.marketService.activeSupplierId());
      if (sup) {
        this.customerName.set(sup.name);
        this.customerPhone.set(sup.phone);
        this.customerAddress.set(`Zone artisanale ${sup.city}`);
        this.customerCity.set(sup.city);
      }
    } else if (user) {
      this.customerName.set(user.name);
      this.customerPhone.set(user.phone);
    }
  }

  selectPaymentMethod(method: PaymentMethodType) {
    this.selectedPaymentMethod.set(method);
    this.validationError.set(null);
  }

  onCardNumberInput(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 16);
    const formatted = digits.replace(/(.{4})/g, '$1 ').trim();
    this.cardNumber.set(formatted);
  }

  onExpiryInput(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    if (digits.length >= 3) {
      this.cardExpiry.set(`${digits.slice(0, 2)}/${digits.slice(2)}`);
    } else {
      this.cardExpiry.set(digits);
    }
  }

  get canValidate(): boolean {
    if (this.marketService.cart().length === 0) {
      return false;
    }
    const phoneDigits = this.customerPhone().replace(/\D/g, '');
    if (!this.customerName().trim() || phoneDigits.length < 8 || !this.customerAddress().trim()) {
      return false;
    }
    const method = this.selectedPaymentMethod();
    if (!method) {
      return false;
    }
    if (method === 'd17') {
      return this.d17Phone().replace(/\D/g, '').length >= 8;
    }
    if (method === 'credit_card') {
      const cardDigits = this.cardNumber().replace(/\D/g, '');
      const expiryOk = /^(0[1-9]|1[0-2])\/\d{2}$/.test(this.cardExpiry().trim());
      const cvvDigits = this.cardCvv().replace(/\D/g, '');
      return (
        this.cardHolder().trim().length >= 3 &&
        cardDigits.length >= 16 &&
        expiryOk &&
        cvvDigits.length >= 3
      );
    }
    return true;
  }

  async validateAndPay() {
    if (this.marketService.cart().length === 0) {
      this.validationError.set('⚠️ Votre panier est vide.');
      return;
    }

    if (!this.selectedPaymentMethod()) {
      this.validationError.set('⚠️ Erreur : Vous devez OBLIGATOIREMENT choisir un moyen de paiement (D17 ou Carte Bancaire) avant de valider votre commande !');
      return;
    }

    if (!this.canValidate) {
      if (this.selectedPaymentMethod() === 'd17') {
        this.validationError.set('⚠️ Veuillez saisir votre numéro de téléphone D17 valide (8 chiffres minimum) ainsi que vos coordonnées de livraison.');
      } else if (this.selectedPaymentMethod() === 'credit_card') {
        this.validationError.set('⚠️ Veuillez vérifier les informations de votre carte bancaire (16 chiffres, expiration MM/AA, CVV 3 chiffres) et vos coordonnées.');
      } else {
        this.validationError.set('⚠️ Veuillez remplir correctement votre nom, téléphone (8 chiffres) et adresse complète.');
      }
      return;
    }

    this.validationError.set(null);
    this.isProcessing.set(true);

    try {
      const maskedCard = this.cardNumber().replace(/\D/g, '');
      const formattedMasked = maskedCard.length >= 4
        ? `**** **** **** ${maskedCard.slice(-4)}`
        : this.cardNumber();

      const order = await this.marketService.processOrder({
        customerName: this.customerName().trim(),
        customerPhone: this.customerPhone().trim(),
        customerAddress: this.customerAddress().trim(),
        customerCity: this.customerCity(),
        paymentMethod: this.selectedPaymentMethod()!,
        paymentDetails: {
          method: this.selectedPaymentMethod()!,
          d17Phone: this.d17Phone().trim(),
          d17TransactionCode: this.d17TransactionCode().trim() || undefined,
          cardHolder: this.cardHolder().trim().toUpperCase(),
          cardNumber: formattedMasked,
          cardExpiry: this.cardExpiry().trim()
        }
      });

      this.confirmedOrder.set(order);
      this.isProcessing.set(false);
      this.showSuccessModal.set(true);
    } catch (err: any) {
      this.isProcessing.set(false);
      this.validationError.set(err?.error?.error || err?.message || 'Erreur lors de la validation de la commande.');
    }
  }

  closeModal() {
    this.marketService.closeCheckout();
    this.showSuccessModal.set(false);
  }

  printInvoice() {
    window.print();
  }

  goToErp() {
    this.closeModal();
    this.marketService.setView('erp');
  }

  goToOrders() {
    this.closeModal();
    this.marketService.setView('orders');
  }

  goToSupplier() {
    this.closeModal();
    this.marketService.setView('supplier');
  }

  onImgError(event: Event) {
    (event.target as HTMLImageElement).src = '/images/fallback-artisan.svg';
  }
}
