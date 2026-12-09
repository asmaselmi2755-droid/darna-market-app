import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MarketplaceService } from '../../services/marketplace.service';

@Component({
  selector: 'app-auth-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './auth-modal.html',
  styleUrl: './auth-modal.css'
})
export class AuthModal {
  readonly marketService = inject(MarketplaceService);

  mode = signal<'login' | 'register'>('login');
  loading = signal(false);
  errorMsg = signal<string | null>(null);

  // Login fields
  loginEmail = signal('');
  loginPassword = signal('');

  // Register fields
  regName = signal('');
  regEmail = signal('');
  regPhone = signal('');
  regPassword = signal('');
  regRole = signal<'client' | 'supplier'>('client');
  regCompanyName = signal('');
  regCity = signal('Tunis');
  regSpecialty = signal('');

  close() {
    this.marketService.isAuthModalOpen.set(false);
    this.errorMsg.set(null);
  }

  async submitLogin() {
    if (!this.loginEmail().trim() || !this.loginPassword().trim()) {
      this.errorMsg.set('Veuillez saisir votre email et mot de passe.');
      return;
    }
    this.loading.set(true);
    this.errorMsg.set(null);
    try {
      await this.marketService.login(this.loginEmail().trim(), this.loginPassword());
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Échec de connexion.');
    } finally {
      this.loading.set(false);
    }
  }

  async submitRegister() {
    if (!this.regName().trim() || !this.regEmail().trim() || !this.regPhone().trim() || this.regPassword().length < 4) {
      this.errorMsg.set('Veuillez remplir tous les champs (mot de passe min. 4 caractères).');
      return;
    }
    this.loading.set(true);
    this.errorMsg.set(null);
    try {
      await this.marketService.register({
        name: this.regName().trim(),
        email: this.regEmail().trim(),
        phone: this.regPhone().trim(),
        password: this.regPassword(),
        role: this.regRole(),
        companyName: this.regCompanyName().trim() || undefined,
        city: this.regCity(),
        specialty: this.regSpecialty().trim() || undefined
      });
    } catch (err: any) {
      this.errorMsg.set(err?.error?.error || 'Impossible de créer le compte.');
    } finally {
      this.loading.set(false);
    }
  }

  async quickLogin(email: string) {
    this.loginEmail.set(email);
    this.loginPassword.set('darna2026');
    await this.submitLogin();
  }
}
