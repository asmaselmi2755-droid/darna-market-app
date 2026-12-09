'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'darna-market.sqlite');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, key] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      contact_person TEXT NOT NULL,
      specialty TEXT NOT NULL,
      city TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      balance_dt REAL NOT NULL DEFAULT 0,
      total_b2b_purchases_dt REAL NOT NULL DEFAULT 0,
      rating REAL NOT NULL DEFAULT 5.0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('client', 'supplier', 'secondary_admin', 'super_admin')),
      supplier_id TEXT,
      permissions_json TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      sku TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      price REAL NOT NULL,
      supplier_price REAL NOT NULL,
      image TEXT NOT NULL,
      stock INTEGER NOT NULL DEFAULT 0,
      min_stock_alert INTEGER NOT NULL DEFAULT 5,
      supplier_id TEXT NOT NULL,
      supplier_name TEXT NOT NULL,
      description TEXT NOT NULL,
      is_raw_material INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_number TEXT UNIQUE NOT NULL,
      invoice_number TEXT UNIQUE NOT NULL,
      date TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_address TEXT NOT NULL,
      customer_city TEXT NOT NULL,
      customer_role TEXT NOT NULL,
      supplier_id TEXT,
      subtotal REAL NOT NULL,
      shipping_fee REAL NOT NULL,
      total_amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      payment_details_json TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      order_status TEXT NOT NULL,
      validated_by TEXT,
      validated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      category TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      total_price REAL NOT NULL,
      image TEXT NOT NULL,
      is_supplier_purchase INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('in', 'out', 'adjustment')),
      quantity INTEGER NOT NULL,
      remaining_stock INTEGER NOT NULL,
      reason TEXT NOT NULL,
      actor TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contact_messages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      session_key TEXT NOT NULL,
      product_id TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (session_key, product_id),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS supplier_payouts (
      id TEXT PRIMARY KEY,
      supplier_id TEXT NOT NULL,
      supplier_name TEXT NOT NULL,
      amount_dt REAL NOT NULL,
      method TEXT NOT NULL,
      reference TEXT NOT NULL,
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE CASCADE
    );
  `);
}

function seedIfEmpty() {
  const { cnt } = db.prepare('SELECT COUNT(*) AS cnt FROM suppliers').get();
  if (cnt > 0) return;

  const now = new Date().toISOString();

  const insertSupplier = db.prepare(`
    INSERT INTO suppliers (id, name, contact_person, specialty, city, phone, email, balance_dt, total_b2b_purchases_dt, rating, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const suppliers = [
    ['sup-1', 'Atelier Céramique Nabeul', 'Moncef Ben Salem', 'Poterie & Céramique émaillée', 'Nabeul', '+216 72 285 100', 'ceramique.nabeul@darna.tn', 1850.5, 820.0, 4.9],
    ['sup-2', 'Vannerie du Sud Gabès', 'Habiba Marzouki', 'Alfa, Jonc & Feuilles de palmier', 'Gabès', '+216 75 271 430', 'vannerie.gabes@darna.tn', 940.0, 460.0, 4.8],
    ['sup-3', 'Domaine Oléicole Sahel', 'Karim Jaziri', 'Huiles d’olive & Dérivés bio', 'Monastir', '+216 73 461 890', 'sahel.terroir@darna.tn', 3410.0, 1150.0, 5.0],
    ['sup-4', 'Tissage Ancestral Kairouan', 'Fatma Cherif', 'Klim, Margoum & Tapis noués', 'Kairouan', '+216 77 232 550', 'kairouan.tapis@darna.tn', 2750.0, 980.0, 4.9],
    ['sup-5', 'Comptoir National des Métiers', 'Sami Trabelsi', 'Matières premières & Fournitures B2B', 'Tunis', '+216 71 840 220', 'comptoir.b2b@darna.tn', 5200.0, 2300.0, 4.7]
  ];
  for (const s of suppliers) {
    insertSupplier.run(...s, now);
  }

  const insertProduct = db.prepare(`
    INSERT INTO products (id, sku, name, category, price, supplier_price, image, stock, min_stock_alert, supplier_id, supplier_name, description, is_raw_material, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  const products = [
    ['prod-1', 'POT-NAB-001', 'Assiette artisanale peinte à la main', 'Poterie', 35, 22, '/images/assiette-poterie.jpg', 45, 10, 'sup-1', 'Atelier Céramique Nabeul', 'Céramique traditionnelle émaillée selon les techniques séculaires de Nabeul.', 0],
    ['prod-2', 'ART-GAB-002', 'Panier tressé en Alfa traditionnel', 'Artisanat', 25, 15, '/images/panier-alfa.jpg', 28, 8, 'sup-2', 'Vannerie du Sud Gabès', 'Panier écologique tressé à la main avec des fibres végétales naturelles de Gabès.', 0],
    ['prod-3', 'POT-SIDI-003', 'Vase en céramique bleue de Sidi Bou Saïd', 'Poterie', 45, 28, '/images/vase-sidi-bou.jpg', 12, 5, 'sup-1', 'Atelier Céramique Nabeul', 'Vase d’art aux motifs andalous bleu et blanc emblématiques de la Tunisie.', 0],
    ['prod-4', 'TER-CHM-004', 'Huile d’olive Extra Vierge Biologique (1L)', 'Produits du terroir', 32, 21, 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?w=600&auto=format&fit=crop&q=80', 60, 15, 'sup-3', 'Domaine Oléicole Sahel', 'Huile d’olive première pression à froid, terroir de Chemlali médaillé.', 0],
    ['prod-5', 'TEX-KAI-005', 'Klim traditionnel tissé en pure laine', 'Textiles', 180, 120, '/images/klim-kairouan.jpg', 7, 3, 'sup-4', 'Tissage Ancestral Kairouan', 'Tapis géométrique berbère tissé main par les artisanes de Kairouan.', 0],
    ['prod-6', 'TER-ZAG-006', 'Miel de Thym pur des montagnes de Zaghouan (500g)', 'Produits du terroir', 42, 29, '/images/miel-zaghouan.jpg', 4, 6, 'sup-3', 'Domaine Oléicole Sahel', 'Miel naturel sauvage récolté dans les collines aromatiques du Djebel Zaghouan.', 0],
    ['b2b-1', 'RAW-CLAY-001', 'Argile rouge naturelle préparée (Sac 25 kg)', 'Matières premières (B2B)', 55, 38, '/images/argile-b2b.jpg', 120, 20, 'sup-5', 'Comptoir National des Métiers', 'Terre glaise sélectionnée et filtrée prête au modelage et tournage.', 1],
    ['b2b-2', 'RAW-WOOL-002', 'Laine naturelle filée main pour tissage (Lot 10 kg)', 'Matières premières (B2B)', 110, 75, 'https://images.unsplash.com/photo-1584992236310-6edddc08acff?w=600&auto=format&fit=crop&q=80', 35, 10, 'sup-5', 'Comptoir National des Métiers', 'Laine de mouton locale nettoyée et teinte aux pigments minéraux naturels.', 1],
    ['b2b-3', 'RAW-GLAS-003', 'Lot de 50 Flacons en verre artisanaux pour huiles', 'Matières premières (B2B)', 70, 48, 'https://images.unsplash.com/photo-1608571423902-eed4a5ad8108?w=600&auto=format&fit=crop&q=80', 50, 15, 'sup-5', 'Comptoir National des Métiers', 'Bouteilles teintées anti-UV avec bouchon liège pour producteurs du terroir.', 1]
  ];
  for (const p of products) {
    insertProduct.run(...p, now);
  }

  const insertUser = db.prepare(`
    INSERT INTO users (id, name, email, phone, password_hash, role, supplier_id, permissions_json, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  const defaultPass = hashPassword('darna2026');
  const secPerms = JSON.stringify(['validate_payments', 'manage_orders', 'adjust_stock', 'reply_messages']);
  const superPerms = JSON.stringify(['validate_payments', 'manage_orders', 'adjust_stock', 'reply_messages', 'manage_admins', 'manage_suppliers', 'delete_products', 'financial_export']);

  insertUser.run('usr-client-1', 'Yassine Mbarek', 'client@darna.tn', '98450120', defaultPass, 'client', null, '[]', now);
  insertUser.run('usr-sup-1', 'Moncef Ben Salem', 'fournisseur@darna.tn', '72285100', defaultPass, 'supplier', 'sup-1', '[]', now);
  insertUser.run('usr-sec-1', 'Amira Ben Ali (Admin Secondaire)', 'amira.admin@darna.tn', '55102300', defaultPass, 'secondary_admin', null, secPerms, now);
  insertUser.run('usr-sec-2', 'Mehdi Khelifi (Admin Secondaire Stock)', 'mehdi.admin@darna.tn', '52904110', defaultPass, 'secondary_admin', null, secPerms, now);
  insertUser.run('usr-super-1', 'Direction Darna Market (Super Admin)', 'admin@darna.tn', '71500600', defaultPass, 'super_admin', null, superPerms, now);

  const insertOrder = db.prepare(`
    INSERT INTO orders (id, order_number, invoice_number, date, customer_name, customer_phone, customer_address, customer_city, customer_role, supplier_id, subtotal, shipping_fee, total_amount, payment_method, payment_details_json, payment_status, order_status, validated_by, validated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertItem = db.prepare(`
    INSERT INTO order_items (order_id, product_id, product_name, category, quantity, unit_price, total_price, image, is_supplier_purchase)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertOrder.run(
    'ord-101', 'CMD-TN-2026-9041', 'FACT-2026-0091', '25/11/2026 18:20',
    'Yassine Mbarek', '+216 98 450 120', '14 Rue Ibn Khaldoun, Menzah 6', 'Tunis', 'client', null,
    102, 7, 109, 'd17',
    JSON.stringify({ method: 'd17', d17Phone: '98450120', d17TransactionCode: 'D17-TX-88319' }),
    'paid', 'validated', 'Amira Ben Ali (Admin Secondaire)', '25/11/2026 18:25'
  );
  insertItem.run('ord-101', 'prod-1', 'Assiette artisanale peinte à la main', 'Poterie', 2, 35, 70, '/images/assiette-poterie.png', 0);
  insertItem.run('ord-101', 'prod-4', 'Huile d’olive Extra Vierge Biologique (1L)', 'Produits du terroir', 1, 32, 32, '/images/huile-olive.png', 0);

  insertOrder.run(
    'ord-102', 'CMD-TN-2026-9042', 'FACT-2026-0092', '25/11/2026 19:10',
    'Sarra Ben Mahmoud', '+216 22 301 770', 'Avenue Habib Bourguiba, Sahloul', 'Sousse', 'client', null,
    45, 7, 52, 'credit_card',
    JSON.stringify({ method: 'credit_card', cardHolder: 'SARRA BEN MAHMOUD', cardNumber: '**** **** **** 4281', cardExpiry: '08/28' }),
    'paid', 'processing', 'Système Monétique CIB / Visa', '25/11/2026 19:12'
  );
  insertItem.run('ord-102', 'prod-3', 'Vase en céramique bleue de Sidi Bou Saïd', 'Poterie', 1, 45, 45, '/images/vase-sidi-bou.png', 0);

  insertOrder.run(
    'ord-103', 'CMD-B2B-2026-0038', 'FACT-B2B-2026-0012', '25/11/2026 19:45',
    'Atelier Céramique Nabeul (Fournisseur)', '+216 72 285 100', 'Zone Artisanale Jarzouna', 'Nabeul', 'supplier', 'sup-1',
    114, 0, 114, 'd17',
    JSON.stringify({ method: 'd17', d17Phone: '72285100', d17TransactionCode: 'D17-TX-91402' }),
    'pending', 'pending_payment', null, null
  );
  insertItem.run('ord-103', 'b2b-1', 'Argile rouge naturelle préparée (Sac 25 kg)', 'Matières premières (B2B)', 3, 38, 114, '/images/argile-b2b.png', 1);

  const insertMov = db.prepare(`
    INSERT INTO stock_movements (id, timestamp, product_id, product_name, type, quantity, remaining_stock, reason, actor)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertMov.run('mov-1', '25/11/2026 17:30', 'prod-1', 'Assiette artisanale peinte à la main', 'in', 20, 47, 'Livraison atelier artisan', 'Admin Secondaire');
  insertMov.run('mov-2', '25/11/2026 18:20', 'prod-1', 'Assiette artisanale peinte à la main', 'out', 2, 45, 'Commande CMD-TN-2026-9041', 'Vente Client');
  insertMov.run('mov-3', '25/11/2026 19:45', 'b2b-1', 'Argile rouge naturelle préparée (Sac 25 kg)', 'out', 3, 120, 'Achat Fournisseur B2B CMD-B2B-2026-0038', 'Atelier Céramique Nabeul');

  const insertMsg = db.prepare(`
    INSERT INTO contact_messages (id, name, phone, email, subject, message, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertMsg.run('msg-1', 'Nourhene Trabelsi', '21554890', 'nourhene@gmail.com', 'Livraison vers Sfax', 'Bonjour, est-ce que la livraison des poteries de Nabeul arrive sous 48h à Sfax ?', 'new', '25/11/2026 16:40');
}

initSchema();
seedIfEmpty();

module.exports = {
  db,
  DB_PATH,
  hashPassword,
  verifyPassword
};
